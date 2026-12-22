// The behavior predictor. It reads a creature's rule and forecasts what a long
// run would show, in a fraction of a millisecond instead of a second or two of
// simulation. It has no opinions. The judge has those.
//
// Trained by tools/creatures/trainPredictor.py on children bred the way
// genes.js breeds them, each grown and measured by tools/creatures/grow.c.
import { coreBorn } from './coreBorn.js';
import net from './predictorWeights.js';
import { fingerprint } from './fingerprint.js';
import { member, twist } from '../evolve/cohort26.js';

/**
 * What a long run is described by. Shares of particles at rest: on average, at
 * the stillest second, and the largest sudden stop. How fast and how straight
 * they go, whether they all go one way (herd) or the same way locally (flow).
 * How bunched they are at 2, 4 and 12 pixels (grain, clump, mass) and whether
 * the bunches are strands. How quickly the fine picture changes (churn), the
 * big one over three seconds (roam) and over thirteen (wander). Bursts
 * (pulse), burning out (fade below zero), a change of phase (shift). Spread of
 * hue, how fast hue turns over, and how strong the trails read.
 */
export const TRAITS = ['still', 'stillest', 'stop', 'speed', 'straight', 'herd', 'flow', 'grain', 'clump', 'mass',
  'strand', 'churn', 'roam', 'wander', 'pulse', 'fade', 'shift', 'color', 'shimmer', 'signal'];

const bytes = s => typeof Buffer === 'undefined' ? Uint8Array.from(atob(s), c => c.charCodeAt(0)) : new Uint8Array(Buffer.from(s, 'base64'));
// Weights are one signed byte each, with a scale for every output unit.
const layers = nets => nets.map(layers => layers.map(({ w, scale, bias }) => {
  const q = new Int8Array(bytes(w).buffer), n = q.length / scale.length, out = new Float32Array(q.length);
  for (let i = 0; i < scale.length; i++) for (let j = 0; j < n; j++) out[i * n + j] = q[i * n + j] * scale[i];
  return { w: out, bias, n };
}));
const ensemble = layers(net.nets);

function run(layer, x, last) {
  const { w, bias, n } = layer, out = new Float32Array(bias.length);
  for (let i = 0; i < out.length; i++) {
    let s = bias[i];
    for (let j = 0, k = i * n; j < n; j++, k++) s += w[k] * x[j];
    out[i] = last || s > 0 ? s : 0;
  }
  return out;
}

const clip = (v, most) => v < -most ? -most : v > most ? most : v;

/** The fingerprint in the units the net was trained in. */
function normal(c) {
  const f = fingerprint(c), x = new Float32Array(f.length);
  for (let i = 0; i < x.length; i++) x[i] = clip((f[i] - net.center[i]) / net.width[i], 5);
  return x;
}

/** The twelve directions in which fingerprints differ most: how the creature is driven, whatever it goes on to do. */
const gait = x => net.gait.map(({ axis, scale }) => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += axis[i] * x[i];
  return clip(s / scale, 3);
});

/**
 * A creature as the judge sees it: 20 traits, in standard deviations from the
 * library's average, then 12 numbers for its gait. Everything stays within 3.
 */
export const LENGTH = TRAITS.length + net.gait.length;

/** One trait's raw value in a portrait's units. */
export const inUnits = (trait, value) => { const k = TRAITS.indexOf(trait); return clip((value - net.mean[k]) / net.spread[k], 3); };

/** The portrait of a creature that has been grown and measured. `c` has the world's trail settings merged in. */
export const portrait = (traits, c) => [...Array.from(traits, (v, k) => clip((v - net.mean[k]) / net.spread[k], 3)), ...gait(normal(c))];

/** The portrait of a creature nobody has watched. */
export function forecast(c) {
  const x = normal(c), sum = new Array(TRAITS.length).fill(0);
  for (const one of ensemble) {
    let h = x;
    one.forEach((l, i) => { h = run(l, h, i === one.length - 1); });
    for (let k = 0; k < sum.length; k++) sum[k] += h[k] / ensemble.length;
  }
  return [...sum.map(v => clip(v, 3)), ...gait(x)];
}

const MEMBERS = 4;
/** The same for any saved creature. One of many cohorts is the average of a few of its rules. */
export function forecastProject(project) {
  const c = { ...project.configs[0], ...project.world }, born = coreBorn(project);
  // The net only knows scattered starts, where this one would lie still.
  if (born) return portrait(born.traits, c);
  if (!(c.cohorts > 1) || !c.mutationScale) return forecast(c);
  const n = Math.min(MEMBERS, c.cohorts), all = Array.from({ length: n }, (_, g) =>
    forecast(member(c, twist(c.mutationSeed, Math.floor(g * Math.min(64, c.cohorts) / n)), c.mutationScale)));
  return all[0].map((_, k) => all.reduce((s, z) => s + z[k], 0) / n);
}
