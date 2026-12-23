/**
 * What the creature is thinking, read off the GPU for the ears.
 *
 * Twenty-odd times a second this copies out three small things: the rule eight
 * cohorts are ACTUALLY running (after mutation, as baked into the config
 * buffer), what 192 particles are sensing and doing, and the trail field along
 * two lines. About 12 KB. The simulation is only ever read.
 *
 * The sensor arithmetic repeats entityUpdate.wgsl's for the flat world, minus
 * jitter, painted fields and gravity: a listener wants the feeling, and those
 * would cost bindings the physics needs. Same shape as `motionTrace.ts` -- its
 * own encoder after the frame's submit, one readback in flight, and a slow one
 * drops a reading, never a frame.
 */

import type { ParticleSystem } from '../particleSystem/particleSystem.ts';
import { BODY, LINE, PER_VOICE, READING, VOICES } from './scene.ts';
import { RULE_FLOATS } from './brain.ts';

const INTERVAL_MS = 42;
const BODIES = VOICES * PER_VOICE;
const RULE_ROWS = (VOICES * RULE_FLOATS) / 4;
const BYTES = READING * 4;

const source = `
// ConfigData is 27 vec4s and Entity is 2: see common.wgsl. The layout tests pin
// both, and sound.test.ts pins the numbers used here against them.
const MIND = 27u;
const VOICES = ${VOICES}u;
const PER = ${PER_VOICE}u;
const BODIES = ${BODIES}u;
const LINE = ${LINE}u;
const RULES = ${RULE_ROWS}u;
@group(0) @binding(0) var<storage, read> bodies: array<vec4f>;
@group(0) @binding(1) var<storage, read> minds: array<vec4f>;
@group(0) @binding(2) var trails: texture_2d<f32>;
// x: sqrt world size   y: 1 when the world wraps   zw: where the two lines lie
@group(0) @binding(3) var<uniform> q: vec4f;
@group(0) @binding(4) var<storage, read_write> heard: array<f32>;

fn slot_of(voice: u32) -> u32 {
  let slots = arrayLength(&minds) / MIND;
  if (slots >= VOICES) { return ((2u * voice + 1u) * slots) / (2u * VOICES); }
  // Fewer cohorts than voices: in cohort order, as evenly as they go.
  return (voice * slots) / VOICES;
}

fn trail_at(uv: vec2f) -> vec2f {
  let dim = vec2f(textureDimensions(trails));
  let at = select(clamp(uv, vec2f(0.0), vec2f(1.0)), fract(uv), q.y > 0.5);
  let t = textureLoad(trails, vec2i(min(at * dim, dim - 1.0)), 0).xy;
  return clamp(t, vec2f(-60000.0), vec2f(60000.0)) / 512.0;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  var k = id.x;
  let dim = vec2f(textureDimensions(trails));
  let extent = vec2f(sqrt(dim.x / dim.y), sqrt(dim.y / dim.x));
  if (k < RULES) {
    let row = k % 20u;
    let rule = minds[slot_of(k / 20u) * MIND + row];
    for (var c = 0u; c < 4u; c++) { heard[k * 4u + c] = rule[c]; }
    return;
  }
  k -= RULES;
  if (k < BODIES) {
    let slots = max(1u, arrayLength(&minds) / MIND);
    let voice = k / PER;
    let slot = slot_of(voice);
    // Voices sharing a cohort take different members of it.
    var twin = 0u;
    if (slots < VOICES) { twin = voice - (slot * VOICES + slots - 1u) / slots; }
    let step = (f32(k % PER) + fract(0.5 + 0.618 * f32(twin))) / f32(PER);
    let n = arrayLength(&bodies) / 2u;
    let i = min(n - 1u, u32((f32(slot) + step) / f32(slots) * f32(n)));
    let body = bodies[2u * i];
    let more = bodies[2u * i + 1u];
    let mind = minds[slot * MIND + 20u];
    let ahead = select(vec2f(0.0), normalize(body.zw), dot(body.zw, body.zw) > 0.0);
    let left = vec2f(ahead.y, -ahead.x);
    let turn = mind.y * 3.1415926;
    let reach = 0.005 * mind.z / q.x;
    let gain = q.x * 38.855 * mind.x;
    let there = cos(turn) * ahead;
    let aside = sin(turn) * vec2f(ahead.y, -ahead.x);
    let l = gain * trail_at((body.xy + reach * (there + aside)) / (2.0 * extent) + 0.5);
    let r = gain * trail_at((body.xy + reach * (there - aside)) / (2.0 * extent) + 0.5);
    let uv = body.xy / (2.0 * extent) + 0.5;
    let at = RULES * 4u + k * ${BODY}u;
    heard[at] = uv.x;
    heard[at + 1u] = uv.y;
    heard[at + 2u] = body.z * q.x;
    heard[at + 3u] = body.w * q.x;
    heard[at + 4u] = dot(l, ahead);
    heard[at + 5u] = dot(l, left);
    heard[at + 6u] = dot(r, ahead);
    heard[at + 7u] = dot(r, left);
    heard[at + 8u] = more.z;
    heard[at + 9u] = more.w;
    return;
  }
  k -= BODIES;
  if (k < 2u * LINE) {
    // Averaged over a patch, so a one-pixel thread between two samples counts.
    let across = k >= LINE;
    let along = f32(k % LINE);
    var sum = 0.0;
    for (var i = 0u; i < 4u; i++) {
      for (var j = 0u; j < 4u; j++) {
        let a = (along + (f32(i) + 0.5) / 4.0) / f32(LINE);
        let b = select(q.z, q.w, across) + (f32(j) - 1.5) * 2.0 / dim.y;
        sum += length(trail_at(select(vec2f(a, b), vec2f(b, a), across)));
      }
    }
    heard[RULES * 4u + BODIES * ${BODY}u + k] = sum * q.x;
  }
}`;

export class SoundProbe {
  private readonly device: GPUDevice;
  private readonly output: GPUBuffer;
  private readonly staging: GPUBuffer;
  private readonly uniform: GPUBuffer;
  private pipeline: GPUComputePipeline | null = null;
  private readonly recipe: GPUComputePipelineDescriptor;
  private readonly born = performance.now();
  private pending = false;
  private takenAt = -Infinity;
  private disposed = false;
  failed = false;

  constructor(device: GPUDevice) {
    this.device = device;
    this.output = device.createBuffer({
      label: 'sound probe', size: BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.staging = device.createBuffer({
      label: 'sound probe readback', size: BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    this.uniform = device.createBuffer({
      label: 'sound probe uniform', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.recipe = {
      label: 'sound probe',
      layout: 'auto',
      compute: { module: device.createShaderModule({ code: source, label: 'sound probe' }), entryPoint: 'main' },
    };
    void device.createComputePipelineAsync(this.recipe)
      .then((p) => { if (!this.disposed) this.pipeline ??= p; })
      .catch(() => { if (!this.pipeline && !this.disposed) this.failed = true; });
  }

  stalled(now: number): boolean {
    return this.pending && now - this.takenAt > 4000;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.staging.destroy();
    this.output.destroy();
    this.uniform.destroy();
  }

  /** After the frame's submit. `heard` gets the reading whenever it lands. */
  observe(system: ParticleSystem, wraps: boolean, now: number, heard: (reading: Float32Array) => void): void {
    if (this.disposed || this.failed || this.pending) return;
    if (this.pipeline === null) {
      // A busy GPU can put off a background compile for as long as it stays
      // busy, and this app keeps it busy. Past a moment, build it on the spot.
      if (now - this.born < 1500) return;
      try { this.pipeline = this.device.createComputePipeline(this.recipe); }
      catch { this.failed = true; return; }
    }
    if (now - this.takenAt < INTERVAL_MS || system.frameCount <= 0) return;
    try {
      // The lines drift, so a band of stillness is never listened to for long.
      const t = now / 1000;
      this.device.queue.writeBuffer(this.uniform, 0, Float32Array.of(
        system.sqrtWorldSize, wraps ? 1 : 0, 0.5 + 0.22 * Math.sin(t * 0.11), 0.5 + 0.22 * Math.sin(t * 0.083 + 1),
      ));
      const group = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: system.entityBufferForSand() } },
          { binding: 1, resource: system.configBufferForSound() },
          { binding: 2, resource: system.currentCanvasTexture() },
          { binding: 3, resource: { buffer: this.uniform } },
          { binding: 4, resource: { buffer: this.output } },
        ],
      });
      const encoder = this.device.createCommandEncoder({ label: 'sound probe' });
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil((RULE_ROWS + BODIES + 2 * LINE) / 64));
      pass.end();
      encoder.copyBufferToBuffer(this.output, 0, this.staging, 0, BYTES);
      this.device.queue.submit([encoder.finish()]);
      this.pending = true;
      this.takenAt = now;
      void this.staging.mapAsync(GPUMapMode.READ).then(() => {
        this.pending = false;
        if (this.disposed) return;
        let reading: Float32Array;
        try {
          reading = new Float32Array(this.staging.getMappedRange().slice(0));
          this.staging.unmap();
        } catch { this.failed = true; return; }
        heard(reading);
      }, () => {
        this.pending = false;
        if (!this.disposed) this.failed = true;
      });
    } catch {
      this.failed = true;
    }
  }
}
