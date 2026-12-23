import type { BirthField } from '../particleSystem/birthField.ts';
import { onGlobe } from '../particleSystem/globe.ts';

/**
 * Critical mass: what share of the particles is in the core (evolve/core.ts).
 * A thousand particles, spread evenly through the buffer, copied off the GPU during
 * a fall, more often as the threshold approaches. If the copy fails, the core
 * estimates travel from its own applied pull.
 */
export const RADIUS = 0.03;
const BYTES = 32, RUN = 32, RUNS = 32;
// Shorten the distance travelled between crossing the threshold and release.
const INTERVAL_MS = 40, NEAR = 3 * RADIUS;

/** The share of `f`'s particles (8 floats each, position first) within `RADIUS` of this frame’s source. */
export function gatheredIn(f: Float32Array, field?: BirthField): number | null {
  return sampleCore(f, field)?.inside ?? null;
}

/** The wider ring slows the approach. Only the inner one can trigger release. */
export function sampleCore(f: Float32Array, field?: BirthField, distances?: Float32Array) {
  const [cx, cy, cz] = field?.center ?? [0, 0, 0];
  const half = field?.halfWidth ?? 1;
  const normal = field?.spherical ? new Float32Array(3) : null;
  const cosine = Math.cos(RADIUS * Math.sqrt(Math.PI)); // sphere radius = 1 / sqrt(pi)
  const outer = Math.cos(NEAR * Math.sqrt(Math.PI));
  let n = 0, inside = 0, nearby = 0;
  for (let i = 0; i + 1 < f.length; i += 8) {
    const x = f[i]!, y = f[i + 1]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    n += 1;
    if (normal) {
      onGlobe(.5 + .5 * x / half, .5 + .5 * y * half, normal);
      const dot = cx * normal[0]! + cy * normal[1]! + cz * normal[2]!;
      if (distances) distances[n - 1] = 2 - 2 * dot; // squared chord
      if (dot > cosine) inside++;
      if (dot > outer) nearby++;
    } else {
      let dx = x - cx, dy = y - cy;
      if (field?.wrap) {
        dx -= 2 * half * Math.round(dx / (2 * half));
        dy -= 2 / half * Math.round(dy * half / 2);
      }
      const d2 = dx * dx + dy * dy;
      if (distances) distances[n - 1] = d2;
      if (d2 < RADIUS * RADIUS) inside++;
      if (d2 < NEAR * NEAR) nearby++;
    }
  }
  return n > 0 ? { inside: inside / n, nearby: nearby / n } : null;
}

/** A clump split by a seam is still one clump. Use the mean unit direction
 * on the sphere, or the combined circular means of the two flat coordinates. */
export function concentration(f: Float32Array, field: BirthField): number | null {
  const half = field.halfWidth, normal = new Float32Array(3);
  let a = 0, b = 0, c = 0, d = 0, count = 0;
  for (let i = 0; i + 1 < f.length; i += 8) {
    const x = f[i]! / half, y = f[i + 1]! * half;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (field.spherical) {
      onGlobe((x + 1) / 2, (y + 1) / 2, normal);
      a += normal[0]!; b += normal[1]!; c += normal[2]!;
    } else {
      a += Math.cos(Math.PI * x); b += Math.sin(Math.PI * x);
      c += Math.cos(Math.PI * y); d += Math.sin(Math.PI * y);
    }
    count++;
  }
  return count ? Math.hypot(a, b, c, d) / count / (field.spherical ? 1 : Math.SQRT2) : null;
}

/** How much farther the closest sufficient group still needs to travel.
 * The sample is small and sorting squared distances needs just one trig call. */
export function remaining(distances: Float32Array, target: number, spherical: boolean): number {
  const k = Math.max(0, Math.min(distances.length - 1, Math.ceil(target * distances.length) - 1));
  const d = Math.sqrt(Math.max(0, distances.sort()[k]!));
  return Math.max(0, (spherical ? 2 * Math.asin(Math.min(1, d * .5)) / Math.sqrt(Math.PI) : d) - RADIUS);
}

export class GatheredProbe {
  private readonly device: GPUDevice;
  private buffer: GPUBuffer | null = null;
  private state: 'idle' | 'copied' | 'reading' | 'failed' = 'idle';
  private last = -Infinity;
  private field?: BirthField;
  private bytes = 0;
  /** Which fall a reading belongs to. One that comes back late is not about this one. */
  private fall = 0;
  private readonly distances = new Float32Array(RUNS * RUN);
  private target = 1;
  gap: number | null = null;
  initial: number | null = null;
  private sample: ReturnType<typeof sampleCore> = null;
  get value() { return this.sample?.inside ?? null; }
  get nearby() { return this.sample?.nearby ?? null; }

  constructor(device: GPUDevice) {
    this.device = device;
  }

  /** A new fall: forget the last one. */
  reset(): void {
    this.fall += 1;
    this.initial = null;
    this.gap = null;
    this.sample = null;
    this.last = -Infinity;
  }

  /** While the frame's encoder is open. */
  record(encoder: GPUCommandEncoder, entities: GPUBuffer, count: number, now: number, field: BirthField, critical: number, birthRate = 1): void {
    if (this.state !== 'idle') return;
    if ((this.nearby ?? 0) < critical * .5 && now - this.last < INTERVAL_MS / birthRate) return;
    const runs = Math.min(RUNS, Math.floor(count / RUN));
    if (runs < 1) return;
    try {
      this.buffer ??= this.device.createBuffer({
        label: 'gathered-probe', size: RUNS * RUN * BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const every = Math.floor((count - RUN) / Math.max(1, runs - 1));
      for (let k = 0; k < runs; k++) encoder.copyBufferToBuffer(entities, k * every * BYTES, this.buffer, k * RUN * BYTES, RUN * BYTES);
      this.field = field;
      this.target = critical;
      this.bytes = runs * RUN * BYTES;
      this.last = now;
      this.state = 'copied';
    } catch {
      this.sample = null;
      this.state = 'failed';
    }
  }

  /** After the submit. */
  afterSubmit(): void {
    if (this.state !== 'copied' || this.buffer === null) return;
    this.state = 'reading';
    const { buffer, fall, field, bytes } = this;
    buffer.mapAsync(GPUMapMode.READ).then(() => {
      const particles = new Float32Array(buffer.getMappedRange(0, bytes));
      const ds = this.distances.subarray(0, bytes / BYTES);
      ds.fill(Infinity);
      const value = sampleCore(particles, field, ds);
      if (fall === this.fall && field && this.initial === null) this.initial = concentration(particles, field);
      buffer.unmap();
      if (fall === this.fall) {
        this.sample = value;
        this.gap = value && field ? remaining(ds, this.target, field.spherical) : null;
      }
      this.state = 'idle';
    }).catch(() => { this.sample = null; this.state = 'failed'; });
  }
}
