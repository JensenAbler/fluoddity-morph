/**
 * Assembler: the finished camera frame, turned into what the screen shows.
 * A port of `assembler/assembler.py`.
 *
 * The Camera hands over a linear HDR frame -- possibly the average of several
 * temporal samples -- and this module takes it the rest of the way:
 *
 *     radiance     traced light from every particle (radiance cascades), linear
 *     bloom        wide glow around bright regions, added in linear space
 *     brightness   exposure, still linear
 *     tone curve   asinh, linear -> display
 *     overlays     strafe field, brush reticle
 *
 * THE ORDER IS THE POINT. Light is added and exposed while the values still
 * mean energy, and the curve runs once at the end; the original Fluoddity
 * tonemaps before blooming and pays for it by inverse-tonemapping in two
 * separate shaders to get back to a space where addition is meaningful.
 *
 * Everything but bloom happens in one pass (`shaders/frameAssembly.wgsl`),
 * because each stage is a handful of instructions on a value already in a
 * register -- splitting them into separate passes would cost a full-screen read
 * and write each to save nothing.
 *
 * Holds no simulation state and no preferences: the caller passes what this
 * needs per frame, including the already-resolved decisions about whether the
 * overlays should be visible at all.
 *
 * ## The dummy textures
 *
 * `assembler.py:102-109` relies on "intensity 0 means the sampler is never
 * fetched, so a stale binding is harmless." WebGPU validates a bind group
 * whether or not the shader reads it, so both optional slots carry a real 1x1
 * texture when their feature is off. The zero in the uniform is still what
 * guarantees they are never sampled for real -- the dummy is a validation
 * formality, not a fallback anyone should see.
 */

import { compileModule } from '../gpu/shaderModule.ts';
import { timestampWrites } from '../gpu/passTimer.ts';
import { HDR_FORMAT, type RenderTargets } from '../app/renderTargets.ts';
import { FIELD_FORMAT } from '../strafeField/fieldSize.ts';
import type { CameraView } from '../camera/cameraUniforms.ts';
import type { DisplayPreferences } from '../prefs/preferences.ts';
import {
  FRAME_ASSEMBLY_UNIFORM_SIZE,
  TapRipples,
  packFrameAssemblyUniforms,
  type OverlayState,
} from './assemblerUniforms.ts';

import { Bloom } from './bloom.ts';
import { RadianceCascades } from './radiance.ts';

import frameAssemblySource from './shaders/frameAssembly.wgsl';

export class Assembler {
  private readonly device: GPUDevice;
  private readonly targets: RenderTargets;
  private readonly outputFormat: GPUTextureFormat;
  readonly bloom: Bloom;
  readonly radiance: RadianceCascades;
  readonly ripples = new TapRipples();

  private pipeline: GPURenderPipeline | null = null;
  private uniformLayout: GPUBindGroupLayout | null = null;
  private textureLayout: GPUBindGroupLayout | null = null;
  private uniformGroup: GPUBindGroup | null = null;
  /**
   * Texture groups, built on demand and kept, keyed by the views they bind.
   * The bloom and radiance slots each flip between their real texture and the
   * dummy as their preference is toggled, and the camera presents one of TWO
   * source textures -- its HDR target when a frame has one sample, the
   * accumulator when motion blur averages several (`Camera.direct`). Every
   * view is stable for the life of the render targets, so this holds at most a
   * handful of groups, and rebuilding per frame would allocate on every frame.
   */
  private textureGroups = new Map<string, GPUBindGroup>();
  private readonly viewIds = new WeakMap<GPUTextureView, number>();
  private nextViewId = 1;

  private readonly uniforms: GPUBuffer;
  /** 1x1 stand-ins. See the class header. */
  private readonly dummyHdrView: GPUTextureView;
  private readonly dummyFieldView: GPUTextureView;
  /** The painted field the overlay samples, or the 1x1 dummy. */
  private strafeFieldView: GPUTextureView;

  private constructor(
    device: GPUDevice,
    targets: RenderTargets,
    outputFormat: GPUTextureFormat,
  ) {
    this.device = device;
    this.targets = targets;
    this.outputFormat = outputFormat;
    // Shares the HDR chain's linear-clamp sampler: the tent filter reaches past
    // the edge, and repeat would wrap a bright edge's glow to the far side.
    this.bloom = new Bloom(device, targets.sampler);
    this.radiance = new RadianceCascades(device);

    this.uniforms = device.createBuffer({
      label: 'FrameAssemblyUniforms',
      size: FRAME_ASSEMBLY_UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    // The formats must match what will really be bound there, or the bind group
    // is rejected when the real texture arrives: bloom is rgba16float like the
    // rest of the HDR chain, the user-drawn field is rgba16float (two vectors per
    // texel -- walls and trails; see `FIELD_FORMAT`).
    const dummy = (label: string, format: GPUTextureFormat): GPUTextureView =>
      device
        .createTexture({
          label,
          size: { width: 1, height: 1 },
          format,
          usage: GPUTextureUsage.TEXTURE_BINDING,
        })
        .createView();
    this.dummyHdrView = dummy('bloom-placeholder', HDR_FORMAT);
    this.dummyFieldView = dummy('strafe-field-placeholder', FIELD_FORMAT);
    this.strafeFieldView = this.dummyFieldView;
  }

  /**
   * Bind the real Strafe Field for the overlay, replacing the 1x1 placeholder.
   *
   * MUST invalidate the cached texture groups: the field sits in BOTH bloom
   * variants, so a swap that skipped this would keep the overlay sampling the
   * old texture -- and after a rebuild that texture is destroyed, which is a
   * validation error rather than a wrong picture. Loud, at least.
   */
  setStrafeField(view: GPUTextureView): void {
    this.strafeFieldView = view;
    this.invalidateTargets();
  }

  static async create(
    device: GPUDevice,
    targets: RenderTargets,
    outputFormat: GPUTextureFormat,
  ): Promise<Assembler> {
    const assembler = new Assembler(device, targets, outputFormat);
    await assembler.reload();
    return assembler;
  }

  /**
   * Reload the assembly shader and the bloom chain. Safe mid-execution;
   * invariant 5's shape -- a failed compile leaves the old pipeline rather than
   * dropping the screen to black.
   */
  async reload(): Promise<void> {
    const device = this.device;
    const [module] = await Promise.all([
      compileModule(device, 'frameAssembly.wgsl', frameAssemblySource),
      this.bloom.reload(),
      this.radiance.reload(),
    ]);
    if (module === null) {
      this.pipeline = null;
      return;
    }

    this.uniformLayout = device.createBindGroupLayout({
      label: 'frame-assembly-uniforms',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    this.textureLayout = device.createBindGroupLayout({
      label: 'frame-assembly-textures',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      ],
    });

    this.pipeline = device.createRenderPipeline({
      label: 'frame-assembly',
      layout: device.createPipelineLayout({
        bindGroupLayouts: [this.uniformLayout, this.textureLayout],
      }),
      vertex: { module, entryPoint: 'fullscreen_vs' },
      fragment: {
        module,
        entryPoint: 'fs_main',
        targets: [{ format: this.outputFormat }],
      },
      primitive: { topology: 'triangle-strip' },
    });

    this.uniformGroup = device.createBindGroup({
      label: 'frame-assembly-uniforms',
      layout: this.uniformLayout,
      entries: [{ binding: 0, resource: { buffer: this.uniforms } }],
    });
    this.invalidateTargets();
  }

  /** True when every pipeline compiled. Surfaced for the startup summary. */
  pipelineStatus(): Readonly<Record<string, boolean>> {
    return {
      frameAssembly: this.pipeline !== null,
      ...this.bloom.pipelineStatus(),
      ...this.radiance.pipelineStatus(),
    };
  }

  /** Drop bind groups that reference the render targets. Call after a resize. */
  invalidateTargets(): void {
    this.textureGroups.clear();
    this.bloom.invalidate();
    this.radiance.invalidate();
  }

  /**
   * Assemble `source` onto `target`.
   *
   * `overlays` arrives already decided: whether an overlay belongs on screen,
   * and which tool it is describing, depends on the active tool -- and that is
   * the Orchestrator's to know, not this module's (`assembler.py:80-86`).
   */
  present(
    encoder: GPUCommandEncoder,
    source: GPUTextureView | null,
    target: GPUTextureView,
    view: CameraView,
    prefs: DisplayPreferences,
    overlays: OverlayState,
  ): void {
    if (this.pipeline === null || this.textureLayout === null) return;
    if (this.uniformGroup === null || source === null) return;

    // Radiance and bloom run FIRST and into their own targets, so they must be
    // recorded before the output pass -- and, being lazy, neither allocates
    // anything until the first frame its preference is actually on. Both read
    // the same untouched source: radiance traces the particles' own light, not
    // their glow.
    let radianceView: GPUTextureView | null = null;
    if (prefs.radianceEnabled && prefs.radianceIntensity > 0.0) {
      const size = this.targets.size;
      if (size !== null) {
        radianceView = this.radiance.process(encoder, source, size, {
          reach: prefs.radianceReach,
          shadows: prefs.radianceShadows,
          quality: prefs.radianceQuality,
        });
      }
    }

    let bloomView: GPUTextureView | null = null;
    if (prefs.bloomEnabled && prefs.bloomIntensity > 0.0) {
      const size = this.targets.size;
      if (size !== null) {
        bloomView = this.bloom.process(
          encoder,
          source,
          size,
          prefs.bloomThreshold,
          prefs.bloomRadius,
        );
      }
    }

    this.device.queue.writeBuffer(
      this.uniforms,
      0,
      packFrameAssemblyUniforms(
        view,
        prefs,
        bloomView !== null,
        overlays,
        // The HDR target is one fullscreen pass short of the accumulator, so it
        // is stored upside down relative to it -- see frameAssembly.wgsl. Decided
        // here by identity, so no caller has to know which one it handed over.
        source === this.targets.hdr,
        this.ripples,
        radianceView !== null,
      ),
    );

    const textures = this.ensureTextureGroup(source, bloomView, radianceView);

    const pass = encoder.beginRenderPass({
      label: 'frame-assembly',
      timestampWrites: timestampWrites('frame-assembly'),
      colorAttachments: [
        {
          view: target,
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.uniformGroup);
    pass.setBindGroup(1, textures);
    pass.draw(4);
    pass.end();
  }

  /**
   * The texture group for this frame's source, bloom and radiance.
   *
   * A null `bloomView` or `radianceView` means that chain did not run -- its
   * preference is off or its shaders failed to compile -- and the uniform's
   * intensity is zero to match, so the dummy bound in its place is never
   * sampled.
   */
  private ensureTextureGroup(
    source: GPUTextureView,
    bloomView: GPUTextureView | null,
    radianceView: GPUTextureView | null,
  ): GPUBindGroup {
    const bloom = bloomView ?? this.dummyHdrView;
    const light = radianceView ?? this.dummyHdrView;
    const key = [source, bloom, light, this.strafeFieldView].map((v) => this.idOf(v)).join(':');
    let group = this.textureGroups.get(key);
    if (group === undefined) {
      // A resize or a quality change retires old views for good; dropping
      // everything then keeps the map from collecting groups that point at
      // destroyed textures.
      if (this.textureGroups.size >= 8) this.textureGroups.clear();
      group = this.device.createBindGroup({
        label: 'frame-assembly-textures',
        layout: this.textureLayout!,
        entries: [
          { binding: 0, resource: source },
          { binding: 1, resource: bloom },
          { binding: 2, resource: this.strafeFieldView },
          { binding: 3, resource: this.targets.sampler },
          { binding: 4, resource: light },
        ],
      });
      this.textureGroups.set(key, group);
    }
    return group;
  }

  /** A stable small id per view, for the group cache's key. */
  private idOf(view: GPUTextureView): number {
    let id = this.viewIds.get(view);
    if (id === undefined) {
      id = this.nextViewId++;
      this.viewIds.set(view, id);
    }
    return id;
  }

  destroy(): void {
    this.uniforms.destroy();
    this.bloom.destroy();
    this.radiance.destroy();
  }
}
