const PEAK = 12;
const RISE = 2.4;
export const HOLD_MS = 240;
export const DRAG_SLOP = 10;
type ReleaseReason = 'up' | 'drag' | 'multitouch' | 'cancel' | 'blur' | 'pagehide' | 'hidden' | 'disabled';
const RETURN = 2.8;
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Compare short runs of frames with this screen's resting cadence.
 * Never learn a slowdown as the new target during a hold. */
class HoldBudget {
  private resting = 0;
  private elapsed = 0;
  private frames = 0;
  limit = 1;
  tier = 0;
  strained = false;
  private slow = 0;

  reset(): void {
    this.frames = this.elapsed = 0;
    this.limit = 1;
    this.tier = 0;
    this.strained = false;
    this.slow = 0;
  }

  observe(dt: number, idle: boolean, load: number, density: number): void {
    if (!(dt > 0)) return;
    if (idle) {
      if (dt < .15) this.resting += (dt - this.resting) * (this.resting ? .08 : 1);
      this.reset();
      return;
    }
    // One delayed animation frame is not evidence of sustained overload.
    const normal = Math.min(1 / 24, this.resting || 1 / 60);
    this.elapsed += Math.min(dt, 2 * normal);
    // A steady 30 fps on a 60 Hz display can keep the boost. Reserve
    // a speed fallback for severe stalls that outlast the final fade.
    this.slow = density >= 3 && dt > Math.max(1 / 23, normal * 1.35)
      ? Math.min(.6, this.slow + Math.min(.1, dt)) : 0;
    if (++this.frames < 7 || this.elapsed < .22) return;
    const ratio = this.elapsed / (this.frames * normal);
    this.strained = ratio > 1.16;
    if (this.strained) {
      // Wait for each fade to finish before assessing that population.
      // Lock in density savings for the gesture to avoid oscillating.
      if (density >= this.tier) {
        if (this.tier < 3) this.tier++;
        else if (this.slow >= .5) {
          // A heavily overloaded renderer can still miss its budget with
          // one eighth of the population. Keep forward motion at all times.
          this.limit = Math.max(.45, Math.min(this.limit, load) - .075);
        }
      }
    }
    if (this.slow === 0) this.limit = Math.min(1, this.limit + .035);
    this.frames = this.elapsed = 0;
  }
}

/** The held pitch keeps rising even while a slower display sheds work.
 * Advance once per frame so every reader of the blur schedule agrees. */
export class PlaybackHold {
  private pointer: number | null = null;
  private x = 0;
  private y = 0;
  private delay = 0;
  private position = 0;
  private carry = 0;
  private extra = 0;
  private peakTime = 0;
  private pathTime = 0;
  private load = 0;
  private budget = new HoldBudget();
  density = 0;
  amount = 0;
  ascent = 0;

  private readonly changed: ((reason: 'start' | ReleaseReason) => void) | undefined;

  constructor(changed?: (reason: 'start' | ReleaseReason) => void) {
    this.changed = changed;
  }

  // The initiating pointer owns this hold, independent of physics load
  // and the return glide of a previous gesture.
  get engaged(): boolean { return this.pointer !== null && this.delay === 0; }

  press(id: number, x: number, y: number): void {
    this.pointer = id;
    this.x = x;
    this.y = y;
    this.delay = HOLD_MS / 1000;
  }

  move(id: number, x: number, y: number): void {
    if (!this.engaged && id === this.pointer && Math.hypot(x - this.x, y - this.y) > DRAG_SLOP) {
      this.release(id, 'drag');
    }
  }

  release(id?: number, reason: ReleaseReason = 'up'): void {
    if (this.pointer === null || (id !== undefined && id !== this.pointer)) return;
    const active = this.engaged;
    this.pointer = null;
    if (active) this.changed?.(reason);
  }

  advance(dt: number, base: number, enabled: boolean, frameSeconds = dt): void {
    if (!enabled) {
      this.release(undefined, 'disabled');
      this.position = this.amount = this.extra = this.carry = 0;
      this.load = this.ascent = this.pathTime = this.peakTime = 0;
      this.density = 0;
      this.budget.reset();
      return;
    }
    if (this.position === 0 || this.pointer !== null)
      this.budget.observe(frameSeconds, this.position === 0, this.load, this.density);
    const active = this.pointer !== null ? Math.max(0, dt - this.delay) : 0;
    const pending = this.delay > 0;
    this.delay = Math.max(0, this.delay - dt);
    if (pending && this.engaged) this.changed?.('start');
    const atPeak = Math.max(0, active - (1 - this.position) * RISE);
    const delta = active / RISE - (dt - active) / RETURN;
    const t = this.position = Math.min(1, Math.max(0, this.position + delta));
    const previous = this.amount;
    this.amount = smooth(t);
    if (active > 0) this.density = Math.min(this.budget.tier, this.density + dt * 5);
    else this.density = previous > 0 ? this.density * this.amount / previous : 0;
    // The release envelope also scales the second stage, even after a long hold.
    this.peakTime = t ? Math.min(2, this.peakTime + atPeak) : 0;
    this.ascent = smooth(this.peakTime / 2) * this.amount;
    // Release from the rate we actually reached, even on a throttled display.
    const requested = !active && previous > 0 ? this.load * this.amount / previous : this.amount;
    this.load = Math.min(requested, this.load + dt * .7, Math.max(this.budget.limit, this.load - dt * .85));
    // Pause additional path acceleration while frame time is elevated.
    if (!t) this.pathTime = 0;
    else if (this.load === 1 && !this.budget.strained) this.pathTime += atPeak;
    // Carry fractional ticks between frames so the average speed is continuous.
    const target = Math.max(0, PEAK - base) * this.load;
    this.extra = Math.round(target + this.carry);
    this.carry = this.load === 0 || this.load === 1 ? 0 : target + this.carry - this.extra;
  }

  steps(base: number): number { return Math.max(base, Math.min(PEAK, base + this.extra)); }

  // Gravity follows the held boost even on short paths. Extra tour
  // acceleration after 12× never shortens a birth beyond the physics rate.
  get birthRate(): number { return 1 + (PEAK - 1) * this.load; }

  // Asymptotically approach a 1.5-second leg. Short user-selected legs
  // should never skip an entire creature in one or two frames.
  pathRateFor(strideSeconds: number): number {
    const ceiling = Math.max(1, strideSeconds / 1.5);
    const first = Math.min(PEAK, ceiling);
    const headroom = ceiling - first;
    const more = headroom * this.pathTime / (this.pathTime + 12);
    return 1 + this.load * (first - 1 + more);
  }

  get pathRate(): number { return this.pathRateFor(75); }
}

/** The flat immersive canvas passes events through to the document.
 * Leave panel buttons, multi-touch, drags and painting alone. */
export function bindPlaybackHold(canvas: HTMLCanvasElement, hold: PlaybackHold, editing: () => boolean,
  ripple: (x: number, y: number) => void): void {
  const opts = { capture: true, passive: true };
  let tap: { id: number; x: number; y: number; at: number } | null = null;
  const cancel = (reason: ReleaseReason) => { tap = null; hold.release(undefined, reason); };
  window.addEventListener('pointerdown', e => {
    // An early second contact can still start a pinch.
    if (hold.engaged) return;
    cancel('multitouch');
    if (!e.isPrimary || e.button !== 0 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const immersive = document.body.classList.contains('fm-immersive');
    if (!immersive && editing()) return;
    const backdrop = immersive && (e.target === document.body || e.target === document.documentElement);
    if (e.target === canvas || backdrop) {
      hold.press(e.pointerId, e.clientX, e.clientY);
      tap = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
    }
  }, opts);
  window.addEventListener('pointermove', e => {
    hold.move(e.pointerId, e.clientX, e.clientY);
    if (tap?.id === e.pointerId && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > DRAG_SLOP) tap = null;
  }, opts);
  window.addEventListener('pointerup', e => {
    const active = hold.engaged;
    hold.release(e.pointerId);
    if (tap?.id !== e.pointerId) return;
    const start = tap;
    tap = null;
    if (active || e.timeStamp - start.at >= HOLD_MS ||
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > DRAG_SLOP) return;
    const box = canvas.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
    if (x >= 0 && y >= 0 && x <= 1 && y <= 1) ripple(x, y);
  }, opts);
  // Losing capture can just mean a handoff between elements. Up and
  // cancel are observed at the window even after the target changes.
  window.addEventListener('pointercancel', e => {
    if (tap?.id === e.pointerId) tap = null;
    hold.release(e.pointerId, 'cancel');
  }, opts);
  window.addEventListener('blur', () => cancel('blur'));
  window.addEventListener('pagehide', () => cancel('pagehide'), opts);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel('hidden');
  }, opts);
}
