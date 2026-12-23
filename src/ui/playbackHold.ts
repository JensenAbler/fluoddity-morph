/** One envelope shared by the live simulation, the tour clock and the synth.
 * Advance once per frame so every reader of the blur schedule agrees. */
export class PlaybackHold {
  private pointer: number | null = null;
  private x = 0;
  private y = 0;
  private delay = 0;
  private position = 0;
  private carry = 0;
  private extra = 0;
  amount = 0;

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

  advance(dt: number, base: number, enabled: boolean): void {
    if (!enabled) {
      this.release();
      this.position = this.amount = this.extra = this.carry = 0;
      return;
    }
    const active = this.pointer !== null ? Math.max(0, dt - this.delay) : 0;
    this.delay = Math.max(0, this.delay - dt);
    const delta = active / 1.45 - (dt - active) / 2.8;
    const t = this.position = Math.min(1, Math.max(0, this.position + delta));
    this.amount = t * t * (3 - 2 * t);
    // Carry fractional ticks between frames so the average speed is continuous.
    const target = Math.max(0, 5 - base) * this.amount;
    this.extra = Math.round(target + this.carry);
    this.carry = t === 0 || t === 1 ? 0 : target + this.carry - this.extra;
  }

  steps(base: number): number { return Math.max(base, Math.min(5, base + this.extra)); }
  get pathRate(): number { return 1 + 4 * this.amount; }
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
