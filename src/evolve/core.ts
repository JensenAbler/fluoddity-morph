import { BirthPath, type BirthField, type BirthView } from '../particleSystem/birthField.ts';

import type { Trail } from '../telemetry/birthTrail.ts';

/**
 * The core: how a creature that only lives when it starts from a dense clump
 * gets on screen unchanged.
 *
 *   fall     Gather at the selected playback rate. The pull has its own ramp.
 *   emerge   Critical mass cuts the pull immediately. Hold the selected rate
 *            for a beat, then smoothly accelerate the saved creature.
 *   stay     Keep playing fast until the next crossing actually begins.
 *   done     The following leg carries the slowdown, without the birth field.
 *
 * Time here is counted twice: `clock` in seconds, which is what he sees, and
 * `ticks` of physics, which is what the creature lives by.
 */

/** Physics steps a frame in fast forward. A studio already running faster keeps its own rate. */
export const FAST = 8;
/** Slow phones get fewer. Under this the emergence would outlast a leg. */
const LEAST = 3;
const PULL_IN = 4, HOLD = 1, RISE = 4, RETURN = 4;
const FALL = 8, FALL_MOST = 14, UNFOLD = 1.25;
/** Conservative limit for a creature without reliable release trials. */
const FULL = 0.97;
/** How much of the old creature's own push is left at the bottom of the fall. */
const QUIET = 0.02;

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (10 + x * (6 * x - 15)));

/** What the studio knows that the core needs: its own steps a frame, the world's scale, and how many particles are in. */
export interface CoreView {
  steps: number;
  /** Continuous speed of the hold, independent of manual steps and tour length. */
  birthRate?: number;
  sqrtWorldSize: number;
  /** Null means no measurement. Estimate how far the particles have travelled. */
  gathered: number | null;
  /** A wider ring, used only to approach the threshold gently. */
  nearby?: number | null;
  /** Distance to the last particle we need, beyond the counting radius. */
  gap?: number | null;
  /** Concentration before the pull changed the field. */
  concentration?: number | null;
}

/** `gravityStrafe` is a logarithmic slider (`gravity_expand` in entityUpdate.wgsl). This is the setting for a pull in world units a tick. */
export function pullSetting(perTick: number, sqrtWorldSize: number): number {
  const v = (perTick * sqrtWorldSize) / 0.01 / 0.5;
  return v <= 0 ? 0 : Math.max(0, Math.min(1, 1 + Math.log10(v) / 4));
}

export type CorePhase = 'fall' | 'emerge' | 'stay' | 'done';

export class Core {
  phase: CorePhase = 'fall';
  /** Seconds and ticks since this phase began. */
  clock = 0;
  ticks = 0;
  private path?: BirthPath;
  private trail: Trail | null = null;
  private waiting = 0;
  private requested = false;
  private lastField: BirthField | null = null;

  /** Only one picture per birth, taken before the first gravity step. */
  requestTrail(): boolean {
    if (this.requested || this.phase !== 'fall') return false;
    this.requested = true;
    this.waiting = .75;
    return true;
  }

  follow(trail: Trail | null): void {
    if (this.waiting <= 0) return;
    this.trail = trail;
    this.waiting = 0;
  }

  /** Leave the incoming controller intact on the release frame. */
  get unfold(): number { return smooth(this.released / UNFOLD); }

  /** No gravitational displacement after release. Only the local reduction
   * of the particles' own drive fades out, at the last measured position. */
  recovery(spherical: boolean): BirthField | null {
    if (this.phase === 'fall' || this.unfold >= 1 || this.lastField?.spherical !== spherical) return null;
    return { ...this.lastField, quiet: 1 + (this.lastField.quiet - 1) * (1 - this.unfold), pullScale: 0 };
  }
  private readonly bearing: number;
  private released = 0;
  private pullScale = 1;
  private boost = 0;
  private fraction = 0;
  private peak = 0;
  private setting = 0;
  private travel = 0;
  private readonly forming: number;
  private readonly staying: number;
  private readonly targets: readonly [number, number];
  private chosen: number | null = null;
  get critical(): number { return this.chosen ?? this.targets[1]; }

  /** Forming is in ticks, staying in seconds and critical is the measured share in the core. */
  constructor(forming: number, staying: number, critical: number | readonly [number, number] = FULL, arrival = 0) {
    this.bearing = arrival * Math.PI * (3 - Math.sqrt(5));
    this.forming = Math.max(1, forming);
    this.staying = Math.max(HOLD + RISE + 1, staying);
    this.targets = typeof critical === 'number' ? [critical, critical] : critical;
  }

  /** One frame. Only the first frame with the new creature returns true. */
  step(dt: number, ran: number, view: CoreView, fast = FAST, departing?: Core | null, pathRate = 1): boolean {
    const rate = view.birthRate ?? Math.min(12, pathRate);
    if (this.waiting > 0) {
      // Give the frozen trail at least 150 ms to arrive even at peak speed.
      this.waiting = Math.max(0, this.waiting - dt * Math.min(rate, 5));
      return false;
    }
    // Advance the ramp, widening radius, travel and timeout together. Bound
    // the distance between GPU readings and keep at least five blend frames
    // on slow displays. Formation already counts actual physics ticks.
    const birthDt = Math.max(dt, Math.min(dt * rate, .4));
    if (this.phase !== 'fall') this.released += Math.max(dt, Math.min(birthDt, UNFOLD / 5));
    this.clock += this.phase === 'stay' ? dt * pathRate : birthDt;
    this.ticks += ran;
    const falling = this.phase === 'fall';
    if (falling) {
      // Choose once from the initial distribution. Never lower the target
      // just because our own pull has made the field look compact.
      if (this.chosen === null && view.concentration != null)
        this.chosen = this.targets[view.concentration < .25 ? 1 : 0];
      // If the GPU can't report, approximate the travel to enclose this
      // share of a scattered 1:2 world, with a little room for counterflow.
      const p = this.critical;
      const packed = view.gathered === null
        ? this.travel >= 0.15 + Math.sqrt(4 * p / Math.PI) + 0.45 * p * p
        : view.gathered >= p;
      if (packed || this.clock >= FALL_MOST) this.enter('emerge');
    } else if (this.phase === 'emerge' && this.ticks >= this.forming) this.enter('stay');
    else if (this.phase === 'stay' && this.clock >= this.staying) this.enter('done');

    this.setBoost(smooth((this.released - HOLD) / RISE), view.steps, fast);
    this.setting = 0;
    if (this.phase === 'fall') {
      this.peak = smooth(this.clock / PULL_IN);
      // Ease the physical displacement, then invert the shader's logarithmic
      // slider. Slow near the measured threshold to limit readback overshoot.
      const left = this.critical - (view.nearby ?? view.gathered ?? 0);
      const room = view.gap == null ? smooth(left / Math.min(.16, this.critical)) : smooth(view.gap / .23);
      const brake = view.gathered === null ? 1 : .38 + .62 * room;
      const speed = (.112 + .156 * Math.sqrt(this.critical)) * this.peak * brake;
      const steps = (departing ?? this).steps(view.steps, fast);
      // At 1x a single tick can exceed the slider's range. Preserve the
      // distance per second locally, capped inside the probe's .03 radius.
      const travel = Math.min(speed * birthDt, 0.021 * steps);
      this.pullScale = Math.max(1, travel * view.sqrtWorldSize / (0.005 * steps));
      this.travel += travel;
      this.setting = pullSetting(travel / steps, view.sqrtWorldSize);
    }
    return falling && this.phase === 'emerge';
  }

  /** Fractional ticks give the requested average speed between whole rates.
   * Spend them once per frame, even if the scheduler reads steps twice. */
  private setBoost(amount: number, own: number, fast: number): void {
    const extra = Math.max(0, fast - own) * amount;
    this.boost = extra > 0 ? Math.round(extra + this.fraction) : 0;
    this.fraction = extra > 0 ? extra + this.fraction - this.boost : 0;
  }

  /** An unusually short or accelerated crossing must finish the fade too. */
  depart(seconds: number, progress: number, own: number, fast: number): boolean {
    const t = Math.max(seconds / RETURN, progress / 0.36);
    this.setBoost(1 - smooth(t), own, fast);
    return t >= 1;
  }

  private enter(phase: CorePhase): void {
    this.phase = phase;
    this.clock = 0;
    this.ticks = 0;
  }

  /** The reach starts local and widens only while the measured seed is insufficient.
   * Advance along the curve mostly by travel, so even a gentle pull can keep up. */
  field(view: BirthView, size: readonly [number, number], wrap: boolean): BirthField | null {
    if (this.phase !== 'fall' || this.waiting > 0) return null;
    if (this.path?.spherical !== view.sphere.spherical) this.path = new BirthPath(view);
    const halfWidth = Math.sqrt(size[0] / size[1]);
    // Travel along the frozen ridge slowly enough for the seed to follow.
    // The fallback orbit also slows as the remaining gap closes.
    const center = this.trail?.spherical === view.sphere.spherical
      ? this.trail.point(.21 * this.travel)
      : this.path.point(this.bearing + 1.42 * this.travel, halfWidth);
    const demand = Math.sqrt(this.critical);
    const radius = .28 + (.16 + 1.48 * demand) * this.peak + 1.05 * demand * smooth((this.clock - PULL_IN) / 3.5);
    return this.lastField = { center, radius, quiet: this.quiet, pullScale: this.pullScale,
      spherical: this.path.spherical, halfWidth, wrap };
  }

  get pull(): number {
    return this.setting;
  }

  /** The old creature gives up its push on the same curve as the pull. */
  get quiet(): number {
    return this.phase === 'fall' ? 1 + (QUIET - 1) * this.peak : 1;
  }

  steps(own: number, fast: number): number {
    return own + Math.min(this.boost, Math.max(0, fast - own));
  }

  /**
   * Where on a leg this is. A thumb during the fall is about the creature being
   * pulled in, and any other is about the one that comes out.
   */
  get u(): number {
    if (this.phase === 'fall') return Math.min(0.27, (0.27 * this.clock) / FALL);
    if (this.phase === 'emerge') return 0.77 + 0.08 * Math.min(1, this.ticks / this.forming);
    return this.phase === 'stay' ? 0.85 + 0.149 * Math.min(1, this.clock / this.staying) : 1;
  }
}

/** Finds the fast forward a device can keep up with: `next` gets each fast frame's length in seconds. */
export class Pace {
  fast = FAST;
  private slow = 0;
  next(dt: number): void {
    this.slow += (Math.min(dt, 0.1) - this.slow) * 0.1;
    if (this.slow > 1 / 28 && this.fast > LEAST) {
      this.fast -= 1;
      this.slow = 1 / 50;
    }
  }
}
