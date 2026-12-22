/**
 * Critical mass: what share of the particles is in the core (evolve/core.ts).
 * A thousand particles, spread evenly through the buffer, copied off the GPU a
 * few times a second and only while something is falling. If a device will not
 * map the copy this stays null and the fall goes by the clock.
 */
export const RADIUS = 0.03;
const BYTES = 32, RUN = 32, RUNS = 32;
const INTERVAL_MS = 120;

/** The share of `f`'s particles (8 floats each, position first) within `RADIUS` of the middle of the world. */
export function gatheredIn(f: Float32Array): number | null {
  let n = 0, inside = 0;
  for (let i = 0; i + 1 < f.length; i += 8) {
    const r = Math.hypot(f[i]!, f[i + 1]!);
    if (!Number.isFinite(r)) continue;
    n += 1;
    if (r < RADIUS) inside += 1;
  }
  return n > 0 ? inside / n : null;
}

export class GatheredProbe {
  private readonly device: GPUDevice;
  private buffer: GPUBuffer | null = null;
  private state: 'idle' | 'copied' | 'reading' | 'failed' = 'idle';
  private last = -Infinity;
  /** Which fall a reading belongs to. One that comes back late is not about this one. */
  private fall = 0;
  value: number | null = null;

  constructor(device: GPUDevice) {
    this.device = device;
  }

  /** A new fall: forget the last one. */
  reset(): void {
    this.fall += 1;
    this.value = null;
    this.last = -Infinity;
  }

  /** While the frame's encoder is open. */
  record(encoder: GPUCommandEncoder, entities: GPUBuffer, count: number, now: number): void {
    if (this.state !== 'idle' || now - this.last < INTERVAL_MS) return;
    const runs = Math.min(RUNS, Math.floor(count / RUN));
    if (runs < 1) return;
    try {
      this.buffer ??= this.device.createBuffer({
        label: 'gathered-probe', size: RUNS * RUN * BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const every = Math.floor((count - RUN) / Math.max(1, runs - 1));
      for (let k = 0; k < runs; k++) encoder.copyBufferToBuffer(entities, k * every * BYTES, this.buffer, k * RUN * BYTES, RUN * BYTES);
      this.last = now;
      this.state = 'copied';
    } catch {
      this.state = 'failed';
    }
  }

  /** After the submit. */
  afterSubmit(): void {
    if (this.state !== 'copied' || this.buffer === null) return;
    this.state = 'reading';
    const { buffer, fall } = this;
    buffer.mapAsync(GPUMapMode.READ).then(() => {
      const value = gatheredIn(new Float32Array(buffer.getMappedRange()));
      buffer.unmap();
      if (fall === this.fall) this.value = value;
      this.state = 'idle';
    }).catch(() => { this.state = 'failed'; });
  }
}
