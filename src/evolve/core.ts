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
 *   fall     The creature on screen is pulled into the middle of the world by
 *            Radial Gravity (Strafe), while its own push fades away.
 *   emerge   Critical mass. The pull is gone in one tick, and the particles are
 *            the new creature, exactly as saved. In a dot nobody sees the swap.
 *            Still in fast forward, for as long as this creature takes to form.
 *   stay     Normal speed, for most of a leg.
 *
 * Time here is counted twice: `clock` in seconds, which is what he sees, and
 * `ticks` of physics, which is what the creature lives by.
 */

/** Physics steps a frame in fast forward. A studio already running faster keeps its own rate. */
export const FAST = 8;
/** Slow phones get fewer. Under this the emergence would outlast a leg. */
const LEAST = 3;
/** Seconds the fall is aimed to take, and the most it may. */
const FALL = 2.5, FALL_MOST = 5;
/** Seconds for the pull to build up, and for time to slow back down. */
const EASE_IN = 0.8, EASE_OUT = 1;
/** World units from the middle to the farthest corner of a 1:2 world, with room for a creature that swims against it. */
const REACH = 2.5;
/** Critical mass: this share of the particles inside `RADIUS` (telemetry/gathered.ts). */
const CRITICAL = 0.97;
/** How much of the old creature's own push is left at the bottom of the fall. */
const QUIET = 0.02;

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** What the studio knows that the core needs: its own steps a frame, the world's scale, and how many particles are in. */
export interface CoreView {
  steps: number;
  sqrtWorldSize: number;
  /** Null: not measured. The fall then goes by the clock. */
  gathered: number | null;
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
  private perTick = 0;
  private readonly forming: number;
  private readonly staying: number;
  /** `forming`: ticks this creature takes to emerge. `staying`: seconds to look at it. */
  constructor(forming: number, staying: number) {
    this.forming = Math.max(1, forming);
    this.staying = Math.max(1, staying);
  }

  /** One frame of `dt` seconds, in which the physics ran `ran` ticks. True on the frame that reaches critical mass. */
  step(dt: number, ran: number, view: CoreView): boolean {
    this.clock += dt;
    this.ticks += ran;
    if (this.phase === 'fall') {
      this.perTick = pullSetting((REACH / FALL) * (dt / Math.max(1, ran)), view.sqrtWorldSize);
      const packed = view.gathered === null ? this.clock > FALL * 1.4 : view.gathered >= CRITICAL && this.clock > EASE_IN;
      if (!packed && this.clock < FALL_MOST) return false;
      this.enter('emerge');
      return true;
    }
    if (this.phase === 'emerge' && this.ticks >= this.forming) this.enter('stay');
    else if (this.phase === 'stay' && this.clock >= this.staying) this.enter('done');
    return false;
  }

  private enter(phase: CorePhase): void {
    this.phase = phase;
    this.clock = 0;
    this.ticks = 0;
  }

  /** Gravity (Strafe) right now. The slider is a logarithm, so a straight ramp of it builds up like a real pull. */
  get pull(): number {
    return this.phase === 'fall' ? this.perTick * Math.min(1, 0.4 + (0.6 * this.clock) / EASE_IN) : 0;
  }

  /** What is left of the old creature's own push. */
  get quiet(): number {
    return this.phase === 'fall' ? 1 + (QUIET - 1) * smooth(this.clock / EASE_IN) : 1;
  }

  /** Steps a frame, given the studio's own rate and the fastest this device keeps up with. */
  steps(own: number, fast: number): number {
    if (own >= fast) return own;
    if (this.phase === 'fall') return Math.round(own + (fast - own) * smooth(this.clock / EASE_IN));
    if (this.phase === 'emerge') return fast;
    return Math.round(own + (fast - own) * (1 - smooth(this.clock / EASE_OUT)));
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
