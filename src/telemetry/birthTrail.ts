import type { BirthView } from '../particleSystem/birthField.ts';
import { onGlobe } from '../particleSystem/globe.ts';

type Point = readonly [number, number, number];
export type Trail = { spherical: boolean; point(distance: number): Point };

const SIDE = 96;
const BYTES = SIDE * SIDE * 16;
const R = 1 / Math.sqrt(Math.PI);

// The particle canvas is rg16float. Its two signed lanes are trail velocity.
// Average *lengths* before reducing resolution so crossing streams still count.
// Keep mean velocity too, to break ties at the start of a ridge.
const source = `
@group(0) @binding(0) var trails: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> cells: array<vec4f>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dim = textureDimensions(trails);
  let lo = id.xy * dim / ${SIDE}u;
  let hi = max(lo + 1u, (id.xy + 1u) * dim / ${SIDE}u);
  let spacing = (hi - lo + 15u) / 16u;
  var sum = vec4f(0.0);
  for (var y = lo.y; y < hi.y; y += spacing.y) {
    for (var x = lo.x; x < hi.x; x += spacing.x) {
      let v = textureLoad(trails, vec2i(i32(x), i32(y)), 0).xy;
      sum += vec4f(v, length(v), 1.0);
    }
  }
  cells[id.y * ${SIDE}u + id.x] = sum / sum.w;
}`;

const wrapDelta = (x: number, half: number) => x - 2 * half * Math.round(x / (2 * half));
const midpoint = (a: Point, b: Point, t: number): Point =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Work in physical space, including across the cuts of the sphere's chart.
// The unwrapped polyline is rounded before measuring its length. The
// resulting path keeps only a few knots, no reference to the GPU or its map.
function path(knots: Point[], spherical: boolean, half: number, wrap: boolean): Trail {
  for (let round = 0; round < 2; round++) {
    const smooth = [knots[0]!];
    for (let i = 1; i < knots.length; i++) {
      smooth.push(midpoint(knots[i - 1]!, knots[i]!, .25), midpoint(knots[i - 1]!, knots[i]!, .75));
    }
    smooth.push(knots.at(-1)!);
    knots = smooth;
  }
  const lengths = [0];
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1]!, b = knots[i]!;
    lengths.push(lengths[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  return { spherical, point(distance) {
    let i = 1;
    while (i < knots.length - 1 && lengths[i]! < distance) i++;
    const f = (distance - lengths[i - 1]!) / Math.max(1e-9, lengths[i]! - lengths[i - 1]!);
    const [x, y, z] = midpoint(knots[i - 1]!, knots[i]!, Math.max(0, Math.min(1, f)));
    if (spherical) {
      const norm = Math.hypot(x, y, z);
      return [x / norm, y / norm, z / norm];
    }
    return wrap ? [wrapDelta(x, half), wrapDelta(y, 1 / half), 0] : [x, y, 0];
  } };
}

/** Choose the strongest supported peak visible at capture and trace its ridge.
 * Each packed cell holds mean vx, vy, speed and a reserved lane. */
export function traceTrail(cells: Float32Array, half: number, view: BirthView, wrap: boolean): Trail | null {
  const size = Math.sqrt(cells.length / 4), count = size * size;
  const { spherical, yaw, pitch, zoom } = view.sphere;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const n = new Float32Array(3);
  const px = new Float32Array(count), py = new Float32Array(count), pz = new Float32Array(count);
  const weight = new Float32Array(count);
  let best = 0, first = -1;
  for (let i = 0; i < count; i++) {
    const strength = cells[4 * i + 2]!;
    if (!(strength > 0) || !Number.isFinite(strength)) continue;
    const col = i % size, row = Math.floor(i / size);
    const u = (col + .5) / size, v = (row + .5) / size;
    let visibility = 1;
    if (spherical) {
      onGlobe(u, v, n);
      const x = n[0]!, y = n[1]!, z = n[2]!;
      const depth = cp * (cy * z - sy * x) - sp * y;
      if (depth < 0 || (1 - depth * depth) * (.89 * zoom) ** 2 > 1) continue;
      visibility = .35 + .65 * depth;
      px[i] = x * R; py[i] = y * R; pz[i] = z * R;
    } else {
      px[i] = (2 * u - 1) * half; py[i] = (2 * v - 1) / half;
      if (Math.abs(px[i]! - view.pan[0]) * view.zoom > half ||
          Math.abs(py[i]! - view.pan[1]) * view.zoom > 1 / half) continue;
    }

    // A hot pixel on its own is a spark. Require neighbouring evidence.
    let neighbour = 0;
    for (let y = Math.max(0, row - 1); y <= Math.min(size - 1, row + 1); y++) {
      for (let x = Math.max(0, col - 1); x <= Math.min(size - 1, col + 1); x++) {
        const j = y * size + x;
        if (j !== i) neighbour = Math.max(neighbour, cells[j * 4 + 2]!);
      }
    }
    const w = Math.min(strength, 1.25 * neighbour) * visibility;
    if (w > best) { first = i; best = w; }
    weight[i] = w;
  }
  if (first < 0) return null;

  let x = px[first]!, y = py[first]!, z = pz[first]!;
  const knots: Point[] = [[x, y, z]];
  let vx = cells[4 * first]!, vy = cells[4 * first + 1]!, vz = 0;
  if (spherical) {
    // sphere_basis in surface.wgsl, from local velocity to physical tangent.
    const dot = (vx * x + vy * y) / R;
    vx -= dot * x / (R + z); vy -= dot * y / (R + z); vz = -dot;
  }
  const magnitude = Math.hypot(vx, vy, vz) || 1;
  vx /= magnitude; vy /= magnitude; vz /= magnitude;
  const step = 2 / size;
  weight[first] = 0;
  let distance = 0;
  while (distance < .55) {
    let choice = -1, score = 0, dx = 0, dy = 0, dz = 0, length = 0;
    for (let j = 0; j < count; j++) {
      const w = weight[j]!;
      if (!(w > .045 * best)) continue;
      const flatWrap = wrap && !spherical;
      const a = flatWrap ? wrapDelta(px[j]! - x, half) : px[j]! - x;
      const b = flatWrap ? wrapDelta(py[j]! - y, 1 / half) : py[j]! - y;
      const c = pz[j]! - z;
      const d2 = a * a + b * b + c * c;
      if (d2 < (.7 * step) ** 2 || d2 > (2.6 * step) ** 2) continue;
      const d = Math.sqrt(d2);
      const forward = (vx * a + vy * b + vz * c) / d;
      if (knots.length > 1 && forward < .35) continue;
      const direction = knots.length === 1 ? 1 + .4 * forward : .25 + .75 * forward;
      const merit = w * direction / (1 + .23 * (d / step - 1.65) ** 2);
      if (merit > score) { choice = j; score = merit; dx = a; dy = b; dz = c; length = d; }
    }
    if (choice < 0) break;
    weight[choice] = 0;
    x += dx; y += dy; z += dz;
    vx = dx / length; vy = dy / length; vz = dz / length;
    distance += length;
    knots.push([x, y, z]);
  }
  return knots.length > 1 ? path(knots, spherical, half, wrap) : null;
}

/** One read of the front trail canvas, encoded before the first affected tick. */
export class TrailProbe {
  private readonly device: GPUDevice;
  private pipeline?: GPUComputePipeline;
  private readonly recipe: GPUComputePipelineDescriptor;
  private read: (() => void) | null = null;

  constructor(device: GPUDevice) {
    this.device = device;
    this.recipe = {
      label: 'pre-birth trail', layout: 'auto',
      compute: { module: device.createShaderModule({ label: 'trail reduction', code: source }), entryPoint: 'main' },
    };
    void device.createComputePipelineAsync(this.recipe).then(p => { this.pipeline ??= p; }).catch(() => {});
  }

  capture(encoder: GPUCommandEncoder, canvas: GPUTexture, view: BirthView, wrap: boolean,
    ready: (trail: Trail | null) => void): void {
    if (this.read) { ready(null); return; }
    const { device } = this;
    const { spherical, yaw, pitch, zoom } = view.sphere;
    const frozen: BirthView = { pan: [...view.pan], zoom: view.zoom, sphere: { spherical, yaw, pitch, zoom } };
    const half = Math.sqrt(canvas.width / canvas.height);
    try {
      const pipeline = this.pipeline ??= device.createComputePipeline(this.recipe);
      const out = device.createBuffer({
        label: 'trail cells', size: BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      const staging = device.createBuffer({
        label: 'trail readback', size: BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: canvas.createView() }, { binding: 1, resource: { buffer: out } }],
      });
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(SIDE / 8, SIDE / 8);
      pass.end();
      encoder.copyBufferToBuffer(out, 0, staging, 0, BYTES);
      this.read = () => {
        void staging.mapAsync(GPUMapMode.READ).then(() => {
          const trail = traceTrail(new Float32Array(staging.getMappedRange()), half, frozen, wrap);
          staging.unmap();
          return trail;
        }).catch(() => null).finally(() => { staging.destroy(); out.destroy(); }).then(ready);
      };
    } catch { ready(null); }
  }

  afterSubmit(): void {
    const read = this.read;
    this.read = null;
    read?.();
  }
}
