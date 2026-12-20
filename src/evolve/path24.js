// Shape a planned rule curve, never particle velocities. The heading is
// recomputed from velocity *before* the forward strafe is added. Crossing
// zero axial drive can therefore stop a group in one tick, even when the
// parameter changes slowly and the instantaneous strafe is still large.
import { makeProject } from '../project/project.ts';
import { response } from './motionWindow.js';
import { planPath23, project } from './path23.js';

const N = 108; // three samples per original interval
const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const mix = (a, b, w) => a + (b - a) * w;

function read(c, tap = 0) {
  const [a, z] = response(c, tap);
  return { a, v: z + a / Math.max(0.12, 1 - c.drag) };
}

function sample(c) {
  const { a, v } = read(c);
  const near = [-0.1, 0.1].map(t => read(c, t * c.sensorGain));
  // A turn in a blank trail does not imply a synchronized turn if nearby
  // sensor readings disagree. Leave those phase changes alone.
  const direction = a > 0 && near.every(p => p.a > 0 && p.v * v > 0) ? Math.sign(v) : 0;
  return { a, v, direction, brake: a < 0 && near.every(p => p.a < 0 && Math.abs(p.a - a) < 0.45) };
}

// Locate common changes of direction. Smooth signed travel only near
// the crossing. Average in asinh space to keep a fast neighbor from
// pulling a slow group sharply into reverse.
function turns(samples) {
  const weights = new Float64Array(N + 1);
  for (let i = 1; i <= N; ++i) {
    if (samples[i - 1].v * samples[i].v > 0) continue;
    const l = samples[Math.max(0, i - 5)], r = samples[Math.min(N, i + 5)];
    if (l.direction * r.direction !== -1) continue;
    for (let j = 1; j < N; ++j) {
      const w = ease((22 - Math.abs(j - i)) / 12) * ease(Math.min(j, N - j) / 9);
      weights[j] = Math.max(weights[j], w);
    }
  }
  return samples.map(({ v }, j) => {
    if (!weights[j]) return 0;
    let sum = 0, norm = 0;
    for (let k = Math.max(0, j - 20); k <= Math.min(N, j + 20); ++k) {
      const w = 1 + Math.cos(Math.PI * (j - k) / 21);
      norm += w;
      sum += w * Math.asinh(4 * samples[k].v);
    }
    return weights[j] * (Math.sinh(sum / norm) / 4 - v);
  });
}

export function planPath24(from, to, starts) {
  const path = planPath23(from, to, starts);
  if (!path || path.code === 'hold') return path;
  const samples = Array.from({ length: N + 1 }, (_, i) => sample(path.at(i / N).configs[0]));
  const enter = samples[0].brake, leave = samples[N].brake;
  // A negative interval away from either endpoint can stop a whole
  // field and restart it again even if both favorites are mobile.
  const pocket = samples.some((p, i) => i >= 14 && i <= N - 14 && p.brake);
  const delta = turns(samples);
  if (!enter && !leave && !pocket && !delta.some(Boolean)) return path;
  return {
    code: 'ease-' + path.code,
    via: path.via,
    at(t) {
      const frame = path.at(t);
      if (t <= 0 || t >= 1) return frame;
      const c = frame.configs[0];
      const { a, v } = read(c);
      // At high mutation, independent cohorts can slow at different
      // times. Keep more of that spread and shorten the shared fade.
      const endpoint = (t < 0.5 ? from : to).configs[0];
      const spread = endpoint.cohorts > 1 ? ease((endpoint.mutationScale - 0.12) / 0.13) : 0;
      const distance = Math.min(enter ? t : 1, leave ? 1 - t : 1);
      const edge = distance * (1 + 0.25 * spread);
      const activation = pocket ? ease(Math.min(t, 1 - t, edge) / 0.09)
        : ease(edge / 0.09) * ease((0.24 - distance) / 0.09);
      const scale = 512 * c.globalForceMult * c.axialForce;
      const lifted = project(c, scale / 400, Math.max(0, 0.12 - a), 4, activation, 2.3);
      // Keep signed travel independent of a drive correction. If the
      // endpoint brakes, reduce force before the heading starts
      // alternating, then restore the exact saved rule at the join.
      const j = Math.min(N - 1, Math.floor(t * N));
      const base = v + mix(delta[j], delta[j + 1], t * N - j);
      // Travel inferred from a negative steady speed is fictitious once
      // the heading flips. Continue the approach bearing through the fade.
      const anchor = samples[t < 0.5 ? 18 : N - 18];
      const hold = ease((0.17 - edge) / 0.065) * ease(edge / 0.05);
      const target = mix(base, Math.max(-1.25, Math.min(1.25, anchor.v)), hold);
      const slow = ease(edge / 0.043) * (1 - ease((edge - 0.065) / 0.10)) * (1 - 0.52 * spread);
      const corrected = project(lifted, scale * c.strafePower / 20, target - read(lifted).v, 6, 1, 1.5);
      if (corrected === c && !slow) return frame;
      const hue = c.colorOffset + c.colorSensitivity * (response(c)[2] - response(corrected)[2]);
      const config = {
        ...corrected,
        globalForceMult: c.globalForceMult * (1 - 0.94 * slow),
        colorOffset: hue - Math.round(hue - c.colorOffset),
      };
      return makeProject({ ...frame, configs: [config] });
    },
  };
}
