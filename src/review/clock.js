// Physics Rate 1 on the original 59.9 Hz phone session.
// Draw at display cadence while sampling the policy every 14 physics steps.
export const HZ = 60;
export const STRIDE = 14;
export class ReviewClock {
  // Center the opt-in tour between the 60 and 120 Hz rounding boundaries.
  constructor(phase=0) { this.phase=phase; this.reset(); }
  reset() {
    this.last = null;
    this.credit = 0;
    this.rate = 1;
  }

  take(now, untilSample=Infinity, rate=1) {
    const delta = this.last === null ? 0 : Math.max(0, now - this.last);
    // No playback debt after leaving the tab or a long interruption.
    if (this.last === null || delta >= 200 || this.rate !== rate) this.credit = rate + this.phase;
    else this.credit = Math.min(8 * rate, this.credit + delta * HZ * rate / 1000);
    this.rate = rate;
    this.last = now;
    // Bound catch-up work. High settings still yield to the UI every display tick.
    const steps = Math.min(4 * rate, 60, untilSample, Math.floor(this.credit + 1e-7));
    this.credit = Math.max(0, this.credit - steps);
    return steps;
  }
}

// An accelerated draw may cross several controller updates. Finish each
// observation before starting the next group so live reroutes take effect.
export function* splitSteps(budget,remaining) {
  while(budget>0) {
    const first=remaining===0;
    if(first) remaining=STRIDE;
    const steps=Math.min(remaining,budget);
    remaining-=steps;
    budget-=steps;
    yield {steps,first,remaining,present:budget===0};
  }
}
