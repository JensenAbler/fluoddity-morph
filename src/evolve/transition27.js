// A positive vote is about a stretch of the crossing, in order. The same
// motion encoder runs on logged controllers and on Path 27 proposals.
// Use its standard starting speeds on both sides (live probe speeds vary).
import { encode, interval, forward } from './motion25.js';
import { model } from './path26.js';
import { planPath27 } from './path27.js';

// Five samples 2% of a leg apart span six seconds at the default stride.
// Preserve direction and curvature. The smaller temporal differences need
// more scale than the mean or an identical trip in reverse can look good.
export function windowFeatures(samples) {
  const [a, b, c, d] = samples.slice(1).map((x, i) => forward(model, interval(samples[i], x)).h);
  const v = [
    ...a.map((x, i) => (x + b[i] + c[i] + d[i]) / 4),
    ...a.map((x, i) => 3 * (c[i] + d[i] - x - b[i])),
    ...a.map((x, i) => 2 * (d[i] + x - c[i] - b[i])),
  ];
  const length = Math.hypot(...v) || 1;
  return v.map(x => x / length);
}

// Zero is neutral. Keep the influence of a single label local to very
// similar windows. This is a ranking bonus, not a calibrated probability.
export function affinity(weights, features) {
  const z = weights.reduce((sum, w, i) => sum + w * features[i], 0);
  return Number.isFinite(z) ? Math.min(1, Math.max(0, z)) ** 8 : 0;
}

// Score the proposed ride before rehearsal. Only the worker does this.
// The candidate must still pass the usual whole-trip checks.
export function transitionScore(trip, weights) {
  const { from, shown, to, saved, starts, departure } = trip;
  const path = planPath27(from, shown, to, saved, starts, departure);
  if (!path || path.code === 'hold') return 0;
  const samples = [];
  let best = 0;
  // Slide through the part of a leg where a tap rates the crossing.
  for (let i = 20; i <= 76; ++i) {
    const p = path.at(i / 100);
    samples.push(encode({ ...p.configs[0], ...p.world }));
    if (i < 28) continue;
    const clip = [-9, -7, -5, -3, -1].map(k => samples.at(k));
    best = Math.max(best, affinity(weights, windowFeatures(clip)));
  }
  return best;
}
