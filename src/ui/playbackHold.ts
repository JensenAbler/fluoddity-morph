const PEAK = 12;
const RISE = 2.4;
const RETURN = 2.8;
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Compare short runs of frames with this screen's resting cadence.
 * Never learn a slowdown as the new target during a hold. */
class HoldBudget {
  private resting = 0;
  private elapsed = 0;
  private frames = 0;
  private recovery = 0;
  limit = 1;

  reset(): void {
    this.frames = this.elapsed = this.recovery = 0;
    this.limit = 1;
  }

  observe(dt: number, idle: boolean, load: number): void {
    if (!(dt > 0)) return;
    if (idle) {
      if (dt < .15) this.resting += (dt - this.resting) * (this.resting ? .08 : 1);
      this.reset();
      return;
    }
    // One delayed animation frame is not evidence of sustained overload.
    const normal = Math.min(1 / 24, this.resting || 1 / 60);
    this.elapsed += Math.min(dt, 2 * normal);
    if (++this.frames < 7 || this.elapsed < .22) return;
    const ratio = this.elapsed / (this.frames * normal);
    if (ratio > 1.16) {
      this.limit = Math.max(0, Math.min(this.limit, load) - .18);
      this.recovery = 1;
    } else {
      this.recovery = Math.max(0, this.recovery - this.elapsed);
      if (!this.recovery && ratio < 1.09) this.limit = Math.min(1, this.limit + .035);
    }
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
  amount = 0;
  ascent = 0;

  press(id: number, x: number, y: number): void {
    this.pointer = id;
    this.x = x;
    this.y = y;
    this.delay = .24;
  }

  move(id: number, x: number, y: number): void {
    if (id === this.pointer && Math.hypot(x - this.x, y - this.y) > 10) this.release();
  }

  release(id?: number): void {
    if (id === undefined || id === this.pointer) this.pointer = null;
  }

  advance(dt: number, base: number, enabled: boolean, frameSeconds = dt): void {
    if (!enabled) {
      this.release();
      this.position = this.amount = this.extra = this.carry = 0;
      this.load = this.ascent = this.pathTime = this.peakTime = 0;
      this.budget.reset();
      return;
    }
    this.budget.observe(frameSeconds, this.position === 0, this.load);
    const active = this.pointer !== null ? Math.max(0, dt - this.delay) : 0;
    this.delay = Math.max(0, this.delay - dt);
    const atPeak = Math.max(0, active - (1 - this.position) * RISE);
    const delta = active / RISE - (dt - active) / RETURN;
    const t = this.position = Math.min(1, Math.max(0, this.position + delta));
    const previous = this.amount;
    this.amount = smooth(t);
    // The release envelope also scales the second stage, even after a long hold.
    this.peakTime = t ? Math.min(2, this.peakTime + atPeak) : 0;
    this.ascent = smooth(this.peakTime / 2) * this.amount;
    // Release from the rate we actually reached, even on a throttled display.
    const requested = !active && previous > 0 ? this.load * this.amount / previous : this.amount;
    this.load = Math.min(requested, this.load + dt * .7, Math.max(this.budget.limit, this.load - dt * .85));
    if (!t) this.pathTime = 0;
    else if (this.load === 1) this.pathTime += atPeak;
    else if (active > 0 && this.budget.limit < 1) this.pathTime = Math.max(0, this.pathTime - dt * 2);
    // Carry fractional ticks between frames so the average speed is continuous.
    const target = Math.max(0, PEAK - base) * this.load;
    this.extra = Math.round(target + this.carry);
    this.carry = this.load === 0 || this.load === 1 ? 0 : target + this.carry - this.extra;
  }

  steps(base: number): number { return Math.max(base, Math.min(PEAK, base + this.extra)); }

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
  const cancel = () => { tap = null; hold.release(); };
  window.addEventListener('pointerdown', e => {
    cancel();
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
    if (tap?.id === e.pointerId && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) tap = null;
  }, opts);
  window.addEventListener('pointerup', e => {
    hold.release(e.pointerId);
    const start = tap;
    tap = null;
    if (!start || start.id !== e.pointerId || e.timeStamp - start.at > 240 ||
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) return;
    const box = canvas.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
    if (x >= 0 && y >= 0 && x <= 1 && y <= 1) ripple(x, y);
  }, opts);
  for (const type of ['pointercancel', 'lostpointercapture'] as const)
    window.addEventListener(type, cancel, opts);
  window.addEventListener('blur', cancel);
  window.addEventListener('pagehide', cancel);
  document.addEventListener('visibilitychange', cancel);
}
