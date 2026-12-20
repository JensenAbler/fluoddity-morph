// Physics Rate 1 on the original 59.9 Hz phone session.
// Draw at display cadence while sampling the policy every 14 physics steps.
export const HZ = 60;
export const STRIDE = 14;
export class ReviewClock {
  constructor() { this.reset(); }
  reset() {
    this.last = null;
    this.credit = 0;
  }

  take(now, untilSample) {
    const delta = this.last === null ? 0 : Math.max(0, now - this.last);
    // No playback debt after leaving the tab or a long interruption.
    if (this.last === null || delta >= 200) this.credit = 1;
    else this.credit = Math.min(8, this.credit + delta * HZ / 1000);
    this.last = now;
    // Never cross a controller update boundary within a single GPU submission.
    const steps = Math.min(4, untilSample, Math.floor(this.credit + 1e-7));
    this.credit = Math.max(0, this.credit - steps);
    return steps;
  }
}
