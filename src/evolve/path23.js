// Path 23. Reuse Tour 22 as a proposal, then compare short motion windows
// on alternative rule curves. A path only supplies configurations. It has
// no access to the GPU, particles, trails, or the favorite pool.
import { makeProject } from '../project/project.ts';
import { planTour22 } from './tour22.js';
import { motionWindow, predict, response } from './motionWindow.js';
import weights from './motionWeights.js';

const BLOCKS = 36;
const arc = x => x - Math.round(x);
const ease = x => x * x * (3 - 2 * x);
const blend = (a, b, t) => a + (b - a) * t;
const signals = ['sensorGain', 'sensorAngle', 'sensorDistance', 'globalForceMult',
  'drag', 'strafePower', 'axialForce', 'lateralForce', 'sensorAngleJitter',
  'sensorDistanceJitter', 'gravityForce', 'gravityStrafe', 'gravityTrails',
  'hazardRate', 'colorSensitivity', 'trailWeight', 'mutationScale'];

function mix(a, b, t) {
  const c = { ...a, rule: a.rule.map((v, i) => blend(v, b.rule[i], t)) };
  for (const key of signals) c[key] = blend(a[key], b[key], t);
  return c;
}

function neutral(c) {
  return c.colorOffset + c.colorSensitivity * response(c)[2];
}

// A minimum-norm change in the ten Fourier amplitudes, confined to the inside
// of a leg. Use the local gradient of the axial response in still trails.
// Both the unchanged proposal and a direct blend also compete.
export function project(c, scale, need, lane, envelope, limit = lane === 4 ? 1.65 : 0.9) {
  if (!need || !envelope || Math.abs(scale) < 1e-6) return c;
  const rule = c.rule.slice(), grad = [];
  let norm = 0;
  for (let i = 0; i < 10; i++) {
    const g = 2 * Math.sin((lane === 4 ? 1 : 1.3) * (1.2566 * i + 3.14159 * rule[8 * i + 7]));
    norm += g * g;
    grad.push(g);
  }
  const gain = Math.sign(scale * need) * envelope * Math.min(
    limit / Math.sqrt(norm + 1e-6),
    Math.abs(need) / (Math.abs(scale) * norm + 0.0001));
  for (let i = 0; i < 10; i++) rule[8 * i + lane] += gain * grad[i];
  return { ...c, rule };
}

function bend(c, goal, envelope) {
  const scale = 512 * c.globalForceMult * c.axialForce / 400;
  return project(c, scale, Math.max(0, goal - response(c)[0]), 4, envelope);
}

// A particle can keep a forward heading while its strafe carries it
// backwards. Test routes on both sides of the zero-displacement surface.
function corridor(c, sign, envelope) {
  const [a, z] = response(c);
  const travel = z + a / Math.max(0.12, 1 - c.drag);
  const scale = 512 * c.globalForceMult * c.axialForce * c.strafePower / 20;
  return project(c, scale, sign * Math.max(0, 0.36 - sign * travel), 6, envelope);
}

// Each branch starts from the same velocity samples. The model was fit
// on controller snapshots, not videos. A single slow window is cheaper
// than remaining trapped for several consecutive windows.
function cost(curve, starts) {
  let sum = 0, last = 0, slide = 0;
  for (const c of curve) {
    const risk = predict(weights, motionWindow(c, starts));
    const [a, z] = response(c);
    const travel = z + a / Math.max(0.12, 1 - c.drag);
    const turn = Math.max(0, -Math.tanh(slide * 8) * Math.tanh(travel * 8));
    const hesitation = Math.max(0, 1 - Math.abs(travel) / 0.25);
    sum += risk + 1.4 * risk * last + 3 * turn + 0.45 * hesitation;
    last = risk;
    slide = travel;
  }
  return sum / curve.length;
}

export function planPath23(from, to, starts) {
  const tour = planTour22(from, to);
  if (!tour || tour.code === 'hold') return tour;
  const a = from.configs[0], b = to.configs[0];
  const start = neutral(a), change = arc(neutral(b) - start);
  const direct = [], proposal = [], worlds = [], envelopes = [];
  for (let j = 0; j <= BLOCKS; j++) {
    const t = j / BLOCKS, s = ease(t);
    const ref = tour.at(t);
    // Taper corrections learned on specific tour arrivals. The shortest
    // hue arc is solved again below after the final rule is known.
    const edge = ease(Math.min(1, 7 * Math.min(t, 1 - t)));
    const clean = mix(a, b, s);
    direct.push(clean);
    proposal.push(mix(clean, ref.configs[0], edge));
    worlds.push(ref.world);
    envelopes.push(edge);
  }
  const wide = proposal.map((c, j) => bend(c, 0.16, envelopes[j]));
  const candidates = [
    ['tour', proposal, 0],
    ['direct', direct, 0.075],
    ['soft', proposal.map((c, j) => bend(c, 0.065, envelopes[j])), 0.015],
    ['wide', wide, 0.045],
    ['plus', wide.map((c, j) => corridor(c, 1, envelopes[j])), 0.065],
    ['minus', wide.map((c, j) => corridor(c, -1, envelopes[j])), 0.065],
    ['arc', direct.map((c, j) => bend(c, 0.1, envelopes[j])), 0.095],
  ];
  let best = Infinity, chosen, curve;
  for (const [key, path, penalty] of candidates) {
    const value = cost(path, starts) + penalty;
    if (value < best) { best = value; chosen = key; curve = path; }
  }
  if (!curve) return null;
  const straight = chosen === 'direct' || chosen === 'arc';
  return {
    code: straight ? chosen : chosen + '-' + tour.code,
    via: straight ? null : tour.via,
    at(t) {
      if (t <= 0) return from;
      if (t >= 1) return to;
      const tick = t * BLOCKS, j = Math.min(BLOCKS - 1, Math.floor(tick)), f = tick - j;
      // Match slopes across arrivals. Ease the first and last interval
      // only, without stopping at the other 35 joins.
      const u = j === 0 ? f * f * (2 - f) : j === BLOCKS - 1 ? f + f * f * (1 - f) : f;
      const c = mix(curve[j], curve[j + 1], u);
      // Hue is periodic. Solve it from the actual rule at every fractional
      // step, including the exact handoff between two unrelated detours.
      const raw = start + ease(t) * change - c.colorSensitivity * response(c)[2];
      c.colorOffset = raw - Math.round(raw - blend(a.colorOffset, b.colorOffset, ease(t)));
      const world = { ...from.world };
      for (const key of ['trailPersistence', 'trailDiffusion']) {
        world[key] = straight ? blend(from.world[key], to.world[key], ease(t))
          : blend(worlds[j][key], worlds[j + 1][key], u);
      }
      return makeProject({ configs: [c], world });
    },
  };
}
