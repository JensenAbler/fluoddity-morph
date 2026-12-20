import type { Project } from '../project/project.ts';
import type { ParticleSystem } from '../particleSystem/particleSystem.ts';

// Separate from the playback probes. No feedback into the planner, no
// camera or framebuffer, and no network activity until a mark is made.
const HISTORY_MS = 6000;
const INTERVAL_MS = 200;
const COUNT = 64;
const BYTES = 12 * COUNT;

// One workgroup. get_cohort assigns contiguous ranges. The midpoint
// of every 1/64 of the entity array keeps the same identity across taps.
// Use the *current* post-step trail texture, which alternates each tick.
const source = `
@group(0) @binding(0) var<storage, read> bodies: array<vec4f>;
@group(0) @binding(1) var trails: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> result: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(local_invocation_index) k: u32) {
  let n = arrayLength(&bodies) / 2u;
  let i = ((2u * k + 1u) * n) / 128u;
  let body = bodies[2u * i];
  let dim = vec2f(textureDimensions(trails));
  let scale = 0.5 * sqrt(dim.x * dim.y);
  let p = body.xy * scale / dim * 2.0;
  let valid = bitcast<i32>(bodies[2u * i + 1u].y) >= 0 && all(abs(p) <= vec2f(1.0));
  let at = vec2i(clamp((0.5 + 0.5 * p) * dim, vec2f(0), dim - 1.0));
  let local = clamp(textureLoad(trails, at, 0).xy, vec2f(-60000), vec2f(60000));
  result[3u * k] = select(0x80008000u, pack2x16snorm(p), valid);
  result[3u * k + 1u] = pack2x16float(body.zw * scale);
  result[3u * k + 2u] = pack2x16float(local);
}`;

// v1 controller: little-endian float32 values. No preset names, display
// content, unrelated saves or device data in the trace.
function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

export function controller(p: Project): string {
  const c = p.configs[0]!;
  const values = [...c.rule, c.sensorGain, c.sensorAngle, c.sensorDistance,
    c.globalForceMult, c.drag, c.strafePower, c.axialForce, c.lateralForce,
    c.sensorAngleJitter, c.sensorDistanceJitter, p.world.trailPersistence,
    p.world.trailDiffusion, c.mutationScale, c.mutationSeed, c.cohorts,
    c.colorSensitivity, c.colorOffset, c.hazardRate, c.trailWeight, p.world.boundaryConditions];
  const data = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((v, i) => data.setFloat32(i * 4, v, true));
  return encode(new Uint8Array(data.buffer));
}

interface Sample {
  ms: number;
  tick: number;
  leg: number;
  phase: number;
  route: string | null;
  planner: string | null;
  coast: number;
  current: string;
  goal: string;
  bodies: string;
}

export class MotionHistory {
  private frames: Sample[] = [];
  clear(): void { this.frames = []; }

  append(sample: Sample): void {
    const last = this.frames.at(-1);
    if (last && (sample.tick <= last.tick || sample.ms - last.ms > 1000)) this.clear();
    this.frames.push(sample);
    if (this.frames.length > HISTORY_MS / INTERVAL_MS) this.frames.shift();
  }

  at(ms: number) {
    const goals: string[] = [];
    const frames = this.frames.filter(f => f.ms <= ms && ms - f.ms <= HISTORY_MS)
      .map(({ ms: time, goal, ...f }) => {
        let id = goals.indexOf(goal);
        if (id < 0) id = goals.push(goal) - 1;
        return { ...f, ago: Math.round(ms - time), goal: id };
      });
    return { version: 1, tappedAt: Math.round(performance.timeOrigin + ms), goals, frames };
  }
}

interface Context {
  project: Project;
  goal: Project;
  leg: number;
  phase: number;
  planner: string | null;
  route: string | null;
}

export class MotionTrace {
  private history = new MotionHistory();
  private pipeline?: GPUComputePipeline;
  private output: GPUBuffer;
  private staging: GPUBuffer;
  private system?: ParticleSystem;
  private generation = 0;
  private pending = false;
  private previousTick = -1;
  private recordedAt = -Infinity;
  private failed = false;
  private device: GPUDevice;

  constructor(device: GPUDevice) {
    this.device = device;
    this.output = device.createBuffer({ size: BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.staging = device.createBuffer({ size: BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    void device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code: source, label: 'motion feedback' }), entryPoint: 'main' },
    }).then(p => { this.pipeline = p; }).catch(() => { this.failed = true; });
  }

  clear(): void {
    this.generation++;
    this.history.clear();
    this.previousTick = -1;
    this.recordedAt = -Infinity;
    this.system = undefined;
  }

  // Own encoder after submit. A slow readback drops a sample, never a draw.
  observe(system: ParticleSystem, current: () => Context | null): void {
    if (this.failed || !this.pipeline) return;
    const tick = system.frameCount, ms = performance.now();
    if (system !== this.system || tick < this.previousTick) this.clear();
    this.system = system;
    this.previousTick = tick;
    if (this.pending || ms - this.recordedAt < INTERVAL_MS || tick <= 0) return;
    try {
      const snapshot = current();
      if (!snapshot) { this.clear(); return; }
      const { project, goal, ...context } = snapshot;
      const sample = { ms, tick, ...context, coast: system.coast,
        current: controller(project), goal: controller(goal) };
      const group = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: system.entityBufferForSand() } },
          { binding: 1, resource: system.currentCanvasTexture() },
          { binding: 2, resource: { buffer: this.output } },
        ],
      });
      const encoder = this.device.createCommandEncoder({ label: 'motion feedback' });
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(this.output, 0, this.staging, 0, BYTES);
      this.device.queue.submit([encoder.finish()]);
      this.pending = true;
      this.recordedAt = ms;
      const generation = this.generation;
      void this.staging.mapAsync(GPUMapMode.READ).then(() => {
        try {
          if (generation !== this.generation) return;
          const bodies = encode(new Uint8Array(this.staging.getMappedRange()));
          this.history.append({ ...sample, bodies });
        } finally { this.staging.unmap(); }
      }).catch(() => { this.failed = true; }).finally(() => { this.pending = false; });
    } catch {
      this.failed = true;
    }
  }

  at(ms: number) {
    const data = this.history.at(ms);
    const system = this.system;
    return {
      ...data, count: system?.entityCount, canvas: system?.canvasSize,
      state: this.failed ? 'unavailable' : data.frames.length ? 'sampled' : 'warming',
    };
  }
}
