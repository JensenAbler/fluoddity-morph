// The creature judge. It answers two questions about a creature: would Jensen
// like it, and is it a change from what has been on screen lately?
//
// Taste is a Bayesian linear model over a creature's portrait (predictor.js).
// It ships knowing his ratings (tools/creatures/trainJudge.py) and
// updates with every thumb on this device. It keeps track of how unsure it is,
// and `mood` draws one plausible version of his taste, so guesses it is unsure
// about still get tried.
//
// Novelty is distance, in the same portrait, from the creatures seen lately. The
// memory fades with every arrival.
import prior from './judgeWeights.js';

const N = prior.mean.length;
const features = z => [1, ...z];

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
/** How far apart two creatures behave. Around 1 for two picked at random. */
export const distance = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += (a[k] - b[k]) ** 2; return Math.sqrt(s / (2 * a.length)); };

/** How different two creatures look, leaving out how they are driven. */
export const contrast = (a, b) => { let s = 0; for (let k = 0; k < 20; k++) s += (a[k] - b[k]) ** 2; return Math.sqrt(s / 40); };

const MEMORY = 40, FADE = 0.93, NEAR = 0.45;
/** 1 for a creature just seen, down to 0 for one unlike anything lately. `seen` is oldest first. */
export function familiarity(z, seen) {
  let most = 0;
  for (let i = seen.length - 1, age = 0; i >= 0; i--, age++) {
    const d = distance(z, seen[i]) / NEAR;
    most = Math.max(most, Math.pow(FADE, age) * Math.exp(-0.5 * d * d));
  }
  return most;
}

/**
 * How much more often than usual to visit a creature right now. Taste and
 * novelty lean on the choice. Neither ever rules a creature out.
 */
export const pull = (judge, z) => Math.exp(0.8 * Math.max(-1, Math.min(1, judge.taste(z))) + 1.5 * (0.5 - judge.familiarity(z)));

export class Judge {
  /** `votes` are [portrait, 1 or -1] and `seen` are portraits, both oldest first. */
  constructor({ votes = [], seen = [] } = {}) {
    this.mean = prior.mean.slice();
    this.cov = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => prior.cov[i < j ? j * (j + 1) / 2 + i : i * (i + 1) / 2 + j]));
    this.votes = [];
    this.seen = seen.filter(z => z.length === N - 1).slice(-MEMORY);
    for (const [z, y] of votes) this.learn(z, y);
  }

  /** One thumb: 1 for up, -1 for down. */
  learn(z, y) {
    if (z.length !== N - 1 || !z.every(Number.isFinite)) return;
    const x = features(z), g = this.cov.map(row => dot(row, x)), s = dot(x, g) + prior.noise;
    const miss = y - dot(this.mean, x);
    for (let i = 0; i < N; i++) {
      this.mean[i] += g[i] * miss / s;
      for (let j = 0; j < N; j++) this.cov[i][j] -= g[i] * g[j] / s;
    }
    this.votes.push([z.map(v => Math.round(v * 100) / 100), y]);
  }

  saw(z) {
    this.seen.push(z.map(v => Math.round(v * 100) / 100));
    if (this.seen.length > MEMORY) this.seen.shift();
  }

  /** The best guess at his vote, from about -1 to 1, or under one `mood`. */
  taste(z, mood = this.mean) { return dot(mood, features(z)); }

  doubt(z) { const x = features(z); return Math.sqrt(Math.max(0, dot(x, this.cov.map(row => dot(row, x))))); }

  familiarity(z) { return familiarity(z, this.seen); }

  /** One draw of what his taste might be, given everything he has said so far. */
  mood(rng) {
    const l = [], out = this.mean.slice();
    for (let i = 0; i < N; i++) {
      l.push(new Array(N).fill(0));
      for (let j = 0; j <= i; j++) {
        let s = this.cov[i][j];
        for (let k = 0; k < j; k++) s -= l[i][k] * l[j][k];
        l[i][j] = i === j ? Math.sqrt(Math.max(1e-12, s)) : s / l[j][j];
      }
      let e = 0;
      for (let j = 0; j <= i; j++) { this.draw ??= []; e += l[i][j] * (this.draw[j] ??= Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng())); }
      out[i] += e;
    }
    this.draw = undefined;
    return out;
  }
}
