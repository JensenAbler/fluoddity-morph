import { BirthPath, type BirthField, type BirthView } from '../particleSystem/birthField.ts';

/**
 * The core: how a creature that only lives when it starts from a dense clump
 * gets on screen unchanged.
 *
 * Jensen, Dec 22, 2026: "introduce a gravity field that forces particles
 * together, and as soon as the critical mass is reached it disappears. This
 * should all be in fast forward and time resumes as normal once the creatures
 * emerge from the core, so we have time to actually appreciate the critters
 * that emerge."
 *
 *   fall     The creature on screen is gathered around a moving source by
 *            Radial Gravity (Strafe), while nearby particles ease off their own push.
 *   emerge   Critical mass. The pull is gone in one tick, and the particles are
 *            the new creature, exactly as saved. The remaining particles are free to join in.
 *            Still in fast forward, for as long as this creature takes to form.
 *   stay     Coast to normal speed, then stay for most of a leg.
 *
 * Time here is counted twice: `clock` in seconds, which is what he sees, and
 * `ticks` of physics, which is what the creature lives by.
 */

/** Physics steps a frame in fast forward. A studio already running faster keeps its own rate. */
export const FAST = 8;
/** Slow phones get fewer. Under this the emergence would outlast a leg. */
const LEAST = 3;
/** Seconds to ease in the pull and playback, then ease playback back out. */
const EASE_IN = 4, EASE_OUT = 4;
const FALL = 5.5, FALL_MOST = 10;
/** Conservative limit for a creature without reliable release trials. */
const FULL = 0.97;
/** How much of the old creature's own push is left at the bottom of the fall. */
const QUIET = 0.02;

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (10 + x * (6 * x - 15)));

/** What the studio knows that the core needs: its own steps a frame, the world's scale, and how many particles are in. */
export interface CoreView {
  steps: number;
  sqrtWorldSize: number;
  /** Null means no measurement. Estimate how far the particles have travelled. */
  gathered: number | null;
  /** A wider ring, used only to approach the threshold gently. */
  nearby?: number | null;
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
  private readonly bearing: number;
  private age = 0;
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
    this.staying = EASE_OUT + Math.max(1, staying);
    this.targets = typeof critical === 'number' ? [critical, critical] : critical;
  }

  /** One frame. Only the first frame with the new creature returns true. */
  step(dt: number, ran: number, view: CoreView, fast = FAST): boolean {
    this.age += dt;
    this.clock += dt;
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

    // The run-up spans the handoff. Even an already gathered field starts
    // at the user's speed. Keep fractional ticks so the last 2 -> 1 step
    // is spread over many frames. Reading steps twice must spend them once.
    if (this.phase === 'fall' || this.phase === 'emerge') this.peak = smooth(this.age / EASE_IN);
    const envelope = this.phase === 'done' ? 0 :
      this.phase === 'stay' ? this.peak * (1 - smooth(this.clock / EASE_OUT)) : this.peak;
    const extra = Math.max(0, fast - view.steps) * envelope;
    this.boost = extra > 0 ? Math.round(extra + this.fraction) : 0;
    this.fraction = extra > 0 ? extra + this.fraction - this.boost : 0;

    this.setting = 0;
    if (this.phase === 'fall') {
      // Ease the physical displacement, then invert the shader's logarithmic
      // slider. Slow near the measured threshold to limit readback overshoot.
      const left = this.critical - (view.nearby ?? view.gathered ?? 0);
      const brake = view.gathered === null ? 1 : 0.45 + 0.55 * smooth(left / Math.min(0.16, this.critical));
      const speed = (0.25 + 0.25 * Math.sqrt(this.critical)) * this.peak * brake;
      const steps = this.steps(view.steps, fast);
      const travel = Math.min(speed * dt, 0.005 * steps / view.sqrtWorldSize);
      this.travel += travel;
      this.setting = pullSetting(travel / steps, view.sqrtWorldSize);
    }
    return falling && this.phase === 'emerge';
  }

  private enter(phase: CorePhase): void {
    this.phase = phase;
    this.clock = 0;
    this.ticks = 0;
  }

  /** The reach starts local and widens only while the measured seed is insufficient.
   * Advance along the curve mostly by travel, so even a gentle pull can keep up. */
  field(view: BirthView, size: readonly [number, number], wrap: boolean): BirthField | null {
    if (this.phase !== 'fall') return null;
    if (this.path?.spherical !== view.sphere.spherical) this.path = new BirthPath(view);
    const halfWidth = Math.sqrt(size[0] / size[1]);
    const angle = this.bearing + .18 * this.clock + 1.48 * this.travel;
    const demand = Math.sqrt(this.critical);
    const radius = .28 + (.16 + 1.48 * demand) * this.peak + 1.05 * demand * smooth((this.clock - EASE_IN) / 3.5);
    return { center: this.path.point(angle, halfWidth), radius, quiet: this.quiet,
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
