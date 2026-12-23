/**
 * Radiance cascades: 2D global illumination for the finished camera frame.
 *
 * Every particle is a light. This module works out how that light spreads
 * across the picture -- into the dark between swarms, and around (or, with
 * Shadows up, blocked by) the dense bright regions in its way -- and hands the
 * assembler a soft LIGHT texture to add before exposure, the way bloom is.
 * Unlike bloom, which only spreads what is over a threshold by a fixed blur,
 * this traces rays, so light reaches as far as Reach lets it and casts
 * shadows. The method and the texture layout are in `radianceLayout.ts`.
 *
 * Passes, all at the SCENE size the Quality setting picks (a few hundred
 * texels on the long side, whatever the window):
 *
 *     scene       camera frame -> scene (light given off, luminance)
 *     mips        scene -> its mip chain, for the far cascades' long steps
 *     cascades    top -> 0, each merged with the one above (two ping-pong
 *                 textures, so nothing is allocated per cascade)
 *     integrate   cascade 0 -> the light at each probe, half the scene size
 *
 * The cost does not depend on the window size, only on Quality, which is what
 * makes it affordable on a phone at full-screen resolution.
 *
 * RESOURCES ARE LAZY, like bloom's: nothing is allocated until the first
 * frame Radiance is on, so leaving it off costs no VRAM.
 */

import { compileModule } from '../gpu/shaderModule.ts';
import { timestampWrites } from '../gpu/passTimer.ts';
import { HDR_FORMAT } from '../app/renderTargets.ts';
import { alignTo } from '../particleSystem/uniforms.ts';
import {
  cascadeInterval,
  cascadeSteps,
  radianceLayout,
  type RadianceLayout,
} from './radianceLayout.ts';

import sceneSource from './shaders/radianceScene.wgsl';
import mipSource from './shaders/radianceMip.wgsl';
import cascadeSource from './shaders/radianceCascade.wgsl';
import integrateSource from './shaders/radianceIntegrate.wgsl';

/** What a frame of radiance needs from the preferences. */
export interface RadianceSettings {
  /** Fraction of the scene's long side over which light fades to 1/e. */
  readonly reach: number;
  /** How strongly bright, dense regions block the light behind them. 0 = not at all. */
  readonly shadows: number;
  /** Scene resolution step. See `RADIANCE_LONG_SIDE`. */
  readonly quality: number;
}

/**
 * Extinction per unit luminance, per scene long side, at Shadows 1.
 *
 * Tuned so that at Shadows 1 a typical bright filament about 1% of the screen
 * across stops most of the light passing through it, while faint trails stay
 * nearly clear. Shadows scales it linearly.
 */
export const RADIANCE_SHADOW_GAIN = 150;

/**
 * Light given off per unit length of a ray, per scene long side, at Intensity 1.
 *
 * Tuned on a model of a sparse particle field (dots covering a few percent of
 * the frame): at 8 the light filling the dark between them averages about
 * two thirds of the field's mean brightness -- a glow that reads clearly
 * without washing the particles out. Per LONG SIDE, so changing Quality
 * changes how sharp the light is, not how bright.
 */
export const RADIANCE_EMISSION_GAIN = 8;

/** The shortest Reach the packer allows, so extinction stays finite. */
const MIN_REACH = 0.01;

const SCENE_UNIFORM_SIZE = 16;
const MIP_UNIFORM_SIZE = 16;
const CASCADE_UNIFORM_SIZE = 48;
/** More than any layout makes (`radianceLayout` stops at 8). */
const MAX_CASCADES = 8;
/** More than any scene needs: 512 on the long side is 10 levels. */
const MAX_MIPS = 12;

/** The per-cascade uniform, packed. Exported for the tests. */
export function packCascadeUniforms(
  layout: RadianceLayout,
  n: number,
  settings: RadianceSettings,
): Float32Array {
  const f32 = new Float32Array(CASCADE_UNIFORM_SIZE / 4);
  const long = Math.max(layout.width, layout.height);
  const [start, end] = cascadeInterval(n);
  f32[0] = layout.width;
  f32[1] = layout.height;
  f32[2] = 1 / layout.width;
  f32[3] = 1 / layout.height;
  f32[4] = 2 ** (n + 1);
  f32[5] = start;
  f32[6] = end;
  f32[7] = cascadeSteps(n, layout.quality);
  f32[8] = 1 / (Math.max(MIN_REACH, settings.reach) * long);
  f32[9] = (Math.max(0, settings.shadows) * RADIANCE_SHADOW_GAIN) / long;
  f32[10] = RADIANCE_EMISSION_GAIN / long;
  f32[11] = n < layout.cascades - 1 ? 1 : 0;
  return f32;
}

interface Resources {
  readonly layout: RadianceLayout;
  readonly sourceSize: readonly [number, number];
  readonly scene: GPUTexture;
  readonly sceneView: GPUTextureView;
  /** One single-level view per mip, for rendering into and reading from. */
  readonly sceneLevels: readonly GPUTextureView[];
  readonly cascades: readonly [GPUTexture, GPUTexture];
  readonly cascadeViews: readonly [GPUTextureView, GPUTextureView];
  readonly light: GPUTexture;
  readonly lightView: GPUTextureView;
  readonly mipGroups: readonly GPUBindGroup[];
  readonly cascadeGroups: readonly GPUBindGroup[];
  readonly integrateGroup: GPUBindGroup;
}

export class RadianceCascades {
  private readonly device: GPUDevice;
  /** Linear, clamped, with linear mip filtering -- the far cascades need it. */
  private readonly sampler: GPUSampler;

  private scenePipeline: GPURenderPipeline | null = null;
  private mipPipeline: GPURenderPipeline | null = null;
  private cascadePipeline: GPURenderPipeline | null = null;
  private integratePipeline: GPURenderPipeline | null = null;
  private sceneLayout: GPUBindGroupLayout | null = null;
  private mipLayout: GPUBindGroupLayout | null = null;
  private cascadeLayout: GPUBindGroupLayout | null = null;
  private integrateLayout: GPUBindGroupLayout | null = null;

  private readonly sceneUniforms: GPUBuffer;
  private readonly mipUniforms: GPUBuffer;
  private readonly cascadeUniforms: GPUBuffer;
  private readonly mipStride: number;
  private readonly cascadeStride: number;

  private resources: Resources | null = null;
  private sceneGroup: GPUBindGroup | null = null;
  private sceneGroupSource: GPUTextureView | null = null;

  constructor(device: GPUDevice) {
    this.device = device;
    this.sampler = device.createSampler({
      label: 'radiance-sampler',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    const align = device.limits.minUniformBufferOffsetAlignment;
    this.mipStride = alignTo(MIP_UNIFORM_SIZE, align);
    this.cascadeStride = alignTo(CASCADE_UNIFORM_SIZE, align);
    this.sceneUniforms = device.createBuffer({
      label: 'radiance-scene-uniforms',
      size: SCENE_UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.mipUniforms = device.createBuffer({
      label: 'radiance-mip-uniforms',
      size: this.mipStride * MAX_MIPS,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.cascadeUniforms = device.createBuffer({
      label: 'radiance-cascade-uniforms',
      size: this.cascadeStride * MAX_CASCADES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  /** Reload the four shaders. A failed compile turns radiance off, nothing else. */
  async reload(): Promise<void> {
    const device = this.device;
    const [scene, mip, cascade, integrate] = await Promise.all([
      compileModule(device, 'radianceScene.wgsl', sceneSource),
      compileModule(device, 'radianceMip.wgsl', mipSource),
      compileModule(device, 'radianceCascade.wgsl', cascadeSource),
      compileModule(device, 'radianceIntegrate.wgsl', integrateSource),
    ]);

    const uniform = (dynamic: boolean): GPUBindGroupLayoutEntry => ({
      binding: 0,
      visibility: GPUShaderStage.FRAGMENT,
      buffer: { type: 'uniform', hasDynamicOffset: dynamic },
    });
    const tex = (binding: number): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.FRAGMENT,
      texture: {},
    });
    const samp = (binding: number): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.FRAGMENT,
      sampler: {},
    });
    const pipeline = (
      label: string,
      module: GPUShaderModule,
      layout: GPUBindGroupLayout,
    ): GPURenderPipeline =>
      device.createRenderPipeline({
        label,
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: 'fullscreen_vs' },
        fragment: { module, entryPoint: 'fs_main', targets: [{ format: HDR_FORMAT }] },
        primitive: { topology: 'triangle-strip' },
      });

    this.scenePipeline = null;
    this.mipPipeline = null;
    this.cascadePipeline = null;
    this.integratePipeline = null;
    if (scene !== null && mip !== null && cascade !== null && integrate !== null) {
      this.sceneLayout = device.createBindGroupLayout({
        label: 'radiance-scene',
        entries: [uniform(false), tex(1), samp(2)],
      });
      this.mipLayout = device.createBindGroupLayout({
        label: 'radiance-mip',
        entries: [uniform(true), tex(1), samp(2)],
      });
      this.cascadeLayout = device.createBindGroupLayout({
        label: 'radiance-cascade',
        entries: [uniform(true), tex(1), tex(2), samp(3)],
      });
      this.integrateLayout = device.createBindGroupLayout({
        label: 'radiance-integrate',
        entries: [tex(0)],
      });
      this.scenePipeline = pipeline('radiance-scene', scene, this.sceneLayout);
      this.mipPipeline = pipeline('radiance-mip', mip, this.mipLayout);
      this.cascadePipeline = pipeline('radiance-cascade', cascade, this.cascadeLayout);
      this.integratePipeline = pipeline('radiance-integrate', integrate, this.integrateLayout);
    }
    // New layouts make every group built against the old ones stale.
    this.release();
  }

  pipelineStatus(): Readonly<Record<string, boolean>> {
    return { radianceCascades: this.integratePipeline !== null };
  }

  /** Drop the groups that read the source. Call after a resize. */
  invalidate(): void {
    this.sceneGroup = null;
    this.sceneGroupSource = null;
  }

  /**
   * Light the frame in `source`. Returns the light texture, or null when there
   * is none this frame (shaders failed, or a window with no area).
   */
  process(
    encoder: GPUCommandEncoder,
    source: GPUTextureView,
    sourceSize: readonly [number, number],
    settings: RadianceSettings,
  ): GPUTextureView | null {
    if (
      this.scenePipeline === null || this.mipPipeline === null
      || this.cascadePipeline === null || this.integratePipeline === null
    ) {
      return null;
    }
    const layout = radianceLayout(sourceSize[0], sourceSize[1], settings.quality);
    if (layout === null) return null;
    const res = this.ensureResources(layout, sourceSize);
    if (this.sceneGroupSource !== source || this.sceneGroup === null) {
      this.sceneGroup = this.device.createBindGroup({
        label: 'radiance-scene',
        layout: this.sceneLayout!,
        entries: [
          { binding: 0, resource: { buffer: this.sceneUniforms } },
          { binding: 1, resource: source },
          { binding: 2, resource: this.sampler },
        ],
      });
      this.sceneGroupSource = source;
    }

    // Every uniform first: writeBuffer cannot interleave with recorded passes.
    const queue = this.device.queue;
    queue.writeBuffer(
      this.sceneUniforms,
      0,
      new Float32Array([
        1 / layout.width,
        1 / layout.height,
        sourceSize[0] / layout.width,
        sourceSize[1] / layout.height,
      ]),
    );
    const levels = res.sceneLevels.length;
    const mipBytes = new Uint8Array(this.mipStride * MAX_MIPS);
    for (let i = 1; i < levels; i++) {
      const w = Math.max(1, layout.width >> i);
      const h = Math.max(1, layout.height >> i);
      mipBytes.set(
        new Uint8Array(new Float32Array([1 / w, 1 / h, 0, 0]).buffer),
        i * this.mipStride,
      );
    }
    queue.writeBuffer(this.mipUniforms, 0, mipBytes);
    const cascadeBytes = new Uint8Array(this.cascadeStride * MAX_CASCADES);
    for (let n = 0; n < layout.cascades; n++) {
      cascadeBytes.set(
        new Uint8Array(packCascadeUniforms(layout, n, settings).buffer),
        n * this.cascadeStride,
      );
    }
    queue.writeBuffer(this.cascadeUniforms, 0, cascadeBytes);

    const run = (
      label: string,
      target: GPUTextureView,
      pipeline: GPURenderPipeline,
      group: GPUBindGroup,
      offset?: number,
    ): void => {
      const pass = encoder.beginRenderPass({
        label,
        timestampWrites: timestampWrites('radiance'),
        colorAttachments: [
          { view: target, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' },
        ],
      });
      pass.setPipeline(pipeline);
      if (offset === undefined) pass.setBindGroup(0, group);
      else pass.setBindGroup(0, group, [offset]);
      pass.draw(4);
      pass.end();
    };

    run('radiance-scene', res.sceneLevels[0]!, this.scenePipeline, this.sceneGroup);
    for (let i = 1; i < levels; i++) {
      run(`radiance-mip-${i}`, res.sceneLevels[i]!, this.mipPipeline, res.mipGroups[i]!, i * this.mipStride);
    }
    for (let n = layout.cascades - 1; n >= 0; n--) {
      run(
        `radiance-cascade-${n}`,
        res.cascadeViews[n % 2]!,
        this.cascadePipeline,
        res.cascadeGroups[n]!,
        n * this.cascadeStride,
      );
    }
    run('radiance-integrate', res.lightView, this.integratePipeline, res.integrateGroup);
    return res.lightView;
  }

  private ensureResources(
    layout: RadianceLayout,
    sourceSize: readonly [number, number],
  ): Resources {
    const old = this.resources;
    if (
      old !== null
      && old.layout.width === layout.width
      && old.layout.height === layout.height
      && old.layout.cascades === layout.cascades
      && old.layout.quality === layout.quality
    ) {
      // The source size moves the scene pass's tap count only, which is a
      // uniform; the textures still fit.
      return old;
    }
    this.release();

    const device = this.device;
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const mipLevelCount = Math.min(
      MAX_MIPS,
      Math.floor(Math.log2(Math.max(layout.width, layout.height))) + 1,
    );
    const scene = device.createTexture({
      label: 'radiance-scene',
      size: { width: layout.width, height: layout.height },
      format: HDR_FORMAT,
      mipLevelCount,
      usage,
    });
    const sceneLevels: GPUTextureView[] = [];
    for (let i = 0; i < mipLevelCount; i++) {
      sceneLevels.push(scene.createView({ baseMipLevel: i, mipLevelCount: 1 }));
    }
    const cascade = (i: number): GPUTexture =>
      device.createTexture({
        label: `radiance-cascade-${i}`,
        size: { width: layout.width, height: layout.height },
        format: HDR_FORMAT,
        usage,
      });
    const cascades: [GPUTexture, GPUTexture] = [cascade(0), cascade(1)];
    const cascadeViews: [GPUTextureView, GPUTextureView] = [
      cascades[0].createView(),
      cascades[1].createView(),
    ];
    const light = device.createTexture({
      label: 'radiance-light',
      size: { width: layout.width / 2, height: layout.height / 2 },
      format: HDR_FORMAT,
      usage,
    });
    const sceneView = scene.createView();

    const mipGroups: GPUBindGroup[] = [];
    for (let i = 0; i < mipLevelCount; i++) {
      mipGroups.push(
        device.createBindGroup({
          label: `radiance-mip-${i}`,
          layout: this.mipLayout!,
          entries: [
            { binding: 0, resource: { buffer: this.mipUniforms, size: MIP_UNIFORM_SIZE } },
            // Slot 0 is never drawn; it reads level 0 only to keep indices aligned.
            { binding: 1, resource: sceneLevels[Math.max(0, i - 1)]! },
            { binding: 2, resource: this.sampler },
          ],
        }),
      );
    }
    // Cascade n writes texture n % 2 and reads the other one, which holds
    // cascade n + 1. The top cascade reads it too, but its merge flag is off.
    const cascadeGroups: GPUBindGroup[] = [];
    for (let n = 0; n < layout.cascades; n++) {
      cascadeGroups.push(
        device.createBindGroup({
          label: `radiance-cascade-${n}`,
          layout: this.cascadeLayout!,
          entries: [
            { binding: 0, resource: { buffer: this.cascadeUniforms, size: CASCADE_UNIFORM_SIZE } },
            { binding: 1, resource: sceneView },
            { binding: 2, resource: cascadeViews[(n + 1) % 2]! },
            { binding: 3, resource: this.sampler },
          ],
        }),
      );
    }
    const integrateGroup = device.createBindGroup({
      label: 'radiance-integrate',
      layout: this.integrateLayout!,
      entries: [{ binding: 0, resource: cascadeViews[0] }],
    });

    this.resources = {
      layout,
      sourceSize,
      scene,
      sceneView,
      sceneLevels,
      cascades,
      cascadeViews,
      light,
      lightView: light.createView(),
      mipGroups,
      cascadeGroups,
      integrateGroup,
    };
    return this.resources;
  }

  /** Free the textures. Called on a layout change and at shutdown. */
  release(): void {
    const res = this.resources;
    if (res !== null) {
      res.scene.destroy();
      res.cascades[0].destroy();
      res.cascades[1].destroy();
      res.light.destroy();
    }
    this.resources = null;
    this.invalidate();
  }

  destroy(): void {
    this.release();
    this.sceneUniforms.destroy();
    this.mipUniforms.destroy();
    this.cascadeUniforms.destroy();
  }
}
