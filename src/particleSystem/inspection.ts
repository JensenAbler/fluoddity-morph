import { ENTITY_STRIDE } from './layout.ts';
import { ENTITY_UPDATE_UNIFORM_SIZE } from './uniforms.ts';

type Pair = [number, number];

export interface InspectCandidate {
  index: number;
  pos: Pair;
  vel: Pair;
  color: Pair;
  size: number;
}

/** Exactly one slot's decision at the visible particle position. On the
 * sphere, the two-component vectors use sphere_basis(normal). */
export interface InspectSnapshot extends InspectCandidate {
  frame: number;
  slot: number;
  cohort: number;
  normal: [number, number, number];
  angle: number;     // radians, including jitter
  distance: number;  // signed world units, including jitter
  leftOffset: Pair;
  rightOffset: Pair;
  inputs: Float32Array;  // L forward/lateral, R forward/lateral
  rule: Float32Array;    // 10 × (frequency.xyzw, amplitude.xyzw)
  terms: Float32Array;   // 10 × 4 contributions, including the mirror evaluation
  outputs: Float32Array; // local force.xy and strafe.xy, before physics gains
  tapStrength?: number;
  gain?: number;
  guided?: boolean;
}

// InspectionResult in entityUpdate.wgsl. Eight vec4s, ten Fourier centers
// and ten vec4 contributions. No particle-sized or per-cohort side buffer.
export const INSPECTION_BYTES = 16 * (8 + 20 + 10);

export function decodeInspection(bytes: ArrayBuffer): InspectSnapshot | null {
  const u = new Uint32Array(bytes);
  if (bytes.byteLength !== INSPECTION_BYTES || u[3] !== 1) return null;
  const a = new Float32Array(bytes);
  return {
    index: u[0]!, frame: u[1]!, slot: u[2]!,
    pos: [a[4]!, a[5]!], vel: [a[6]!, a[7]!],
    normal: [a[8]!, a[9]!, a[10]!], angle: a[11]!,
    leftOffset: [a[12]!, a[13]!], rightOffset: [a[14]!, a[15]!],
    distance: a[16]!, cohort: a[17]!, color: [a[18]!, a[19]!],
    inputs: a.subarray(20, 24), outputs: a.subarray(24, 28),
    size: a[28]!, tapStrength: a[29]!, gain: a[30]!,
    rule: a.subarray(32, 112), terms: a.subarray(112, 152),
  };
}

/** One small, stratified set across the live range, sampled on demand only.
 * Each cohort gets a chance, including when the camera sees only one side. */
export function candidateIndices(count: number, fraction: number): number[] {
  const n = Math.min(128, count);
  return Array.from({ length: n }, (_, i) => Math.floor((i + fraction) * count / n));
}

export async function inspectCandidates(
  device: GPUDevice, entities: GPUBuffer, count: number,
): Promise<InspectCandidate[]> {
  const indices = candidateIndices(count, Math.random());
  if (!indices.length) return [];
  const staging = device.createBuffer({
    label: 'inspect-candidates', size: indices.length * ENTITY_STRIDE,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    const encoder = device.createCommandEncoder({ label: 'inspect-candidates' });
    indices.forEach((index, i) => {
      encoder.copyBufferToBuffer(entities, index * ENTITY_STRIDE, staging, i * ENTITY_STRIDE, ENTITY_STRIDE);
    });
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const bytes = staging.getMappedRange();
    const f = new Float32Array(bytes), tags = new Int32Array(bytes);
    const candidates: InspectCandidate[] = [];
    indices.forEach((index, i) => {
      const j = i * ENTITY_STRIDE / 4;
      if (tags[j + 5]! < 0 || !(f[j + 4]! > 0)) return;
      candidates.push({
        index, pos: [f[j]!, f[j + 1]!], vel: [f[j + 2]!, f[j + 3]!],
        size: f[j + 4]!, color: [f[j + 6]!, f[j + 7]!],
      });
    });
    return candidates;
  } catch {
    return []; // The particle system may have been rebuilt during the copy.
  } finally {
    staging.unmap();
    staging.destroy();
  }
}

/** Created on the first inspection. The ordinary compute pipeline never
 * binds the probe and never executes a diagnostic branch. */
export class InspectionProbe {
  current: InspectSnapshot | null = null;
  private readonly device: GPUDevice;
  private readonly pipeline: GPUComputePipeline;
  private readonly uniforms: GPUBuffer;
  private readonly result: GPUBuffer;
  private readonly staging: GPUBuffer;
  private config: GPUBuffer | null = null;
  private group: GPUBindGroup | null = null;
  private phase: 'idle' | 'recorded' | 'mapping' = 'idle';
  private generation = 0;
  private recordedGeneration = 0;

  constructor(device: GPUDevice, module: GPUShaderModule, textures: GPUBindGroupLayout, perCohort: boolean) {
    this.device = device;
    const visibility = GPUShaderStage.COMPUTE;
    const state = device.createBindGroupLayout({
      label: 'inspect-state',
      entries: [
        { binding: 0, visibility, buffer: { type: 'storage' } },
        { binding: 1, visibility, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility, buffer: { type: 'uniform' } },
        { binding: 5, visibility, buffer: { type: 'storage' } },
      ],
    });
    this.pipeline = device.createComputePipeline({
      label: 'inspect-particle',
      layout: device.createPipelineLayout({ bindGroupLayouts: [state, textures] }),
      compute: { module, entryPoint: 'inspect_particle', constants: { CONFIG_PER_COHORT: perCohort ? 1 : 0 } },
    });
    this.uniforms = device.createBuffer({
      label: 'inspect-uniforms', size: ENTITY_UPDATE_UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.result = device.createBuffer({
      label: 'inspect-result', size: INSPECTION_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.staging = device.createBuffer({
      label: 'inspect-staging', size: INSPECTION_BYTES,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
  }

  get available(): boolean { return this.phase === 'idle'; }

  record(encoder: GPUCommandEncoder, entities: GPUBuffer, config: GPUBuffer,
         textures: GPUBindGroup, uniforms: ArrayBuffer): void {
    if (!this.available) return;
    if (this.config !== config || !this.group) {
      this.config = config;
      this.group = this.device.createBindGroup({
        label: 'inspect-state', layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: entities } },
          { binding: 1, resource: { buffer: config } },
          { binding: 2, resource: { buffer: this.uniforms } },
          { binding: 5, resource: { buffer: this.result } },
        ],
      });
    }
    this.device.queue.writeBuffer(this.uniforms, 0, uniforms);
    const pass = encoder.beginComputePass({ label: 'inspect-particle' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.group);
    pass.setBindGroup(1, textures);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(this.result, 0, this.staging, 0, INSPECTION_BYTES);
    this.recordedGeneration = this.generation;
    this.phase = 'recorded';
  }

  beginReadback(): void {
    if (this.phase !== 'recorded') return;
    this.phase = 'mapping';
    const generation = this.recordedGeneration;
    void this.staging.mapAsync(GPUMapMode.READ).then(() => {
      if (generation === this.generation) {
        // Copy before unmapping: the overlay holds its views across frames.
        this.current = decodeInspection(this.staging.getMappedRange().slice(0));
      }
      this.staging.unmap();
      this.phase = 'idle';
    }, () => {
      if (generation === this.generation) this.current = null;
      this.phase = 'idle';
    });
  }

  clear(): void {
    this.generation++;
    this.current = null;
  }

  destroy(): void {
    this.clear();
    this.staging.unmap();
    this.staging.destroy();
    this.result.destroy();
    this.uniforms.destroy();
  }
}
