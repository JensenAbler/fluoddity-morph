// How a new creature is made. One or two parents go in, one child comes out:
// a single cohort with a rule and physics of its own. Nothing here decides
// whether the child is any good. See docs/creatures.md.
import { makeProject } from '../project/project.ts';
import { blendCenter } from '../project/ruleBlend.ts';
import { member, twist } from '../evolve/cohort26.js';

export const CENTERS = 10;
const WRAP = 1;

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const gauss = rng => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
const some = (n, rng) => { // n different centers
  const all = Array.from({ length: CENTERS }, (_, i) => i);
  for (let i = 0; i < n; i++) { const j = i + Math.floor(rng() * (CENTERS - i)); [all[i], all[j]] = [all[j], all[i]]; }
  return all.slice(0, n);
};

/** A parent as one rule. A creature of many cohorts lends one of its twists. */
export function single(project, rng) {
  const c = project.configs[0];
  if (!(c.cohorts > 1) || !c.mutationScale) return c;
  const g = Math.floor(rng() * Math.min(64, c.cohorts));
  return member(c, twist(c.mutationSeed, g), c.mutationScale);
}

/** Frequencies stretch, amplitudes shift, in the centers named. */
export function mutate(rule, amount, centers, rng) {
  const out = rule.slice();
  for (const i of centers) for (let k = 0; k < 8; k++) {
    const j = 8 * i + k;
    out[j] = k < 4 ? out[j] * (1 + amount * gauss(rng)) + 0.25 * amount * gauss(rng) : out[j] + amount * gauss(rng);
  }
  return out;
}

const PHYSICS = ['sensorGain', 'sensorAngle', 'sensorAngleJitter', 'sensorDistance', 'sensorDistanceJitter',
  'globalForceMult', 'drag', 'strafePower', 'axialForce', 'lateralForce'];
const every = Array.from({ length: CENTERS }, (_, i) => i);

/** Small changes to the physics. Signs hold, so a child stays in its parent's physics family. */
function nudge(c, amount, rng) {
  const by = s => Math.exp(s * amount * gauss(rng));
  return { ...c,
    sensorGain: clamp(c.sensorGain * by(1), 0.05, 40),
    sensorAngle: Math.sign(c.sensorAngle || 1) * clamp(Math.abs(c.sensorAngle) + 0.15 * amount * gauss(rng), 0.01, 0.98),
    sensorDistance: clamp(c.sensorDistance * by(0.7), 0.2, 6),
    globalForceMult: clamp(c.globalForceMult * by(0.7), 0.03, 1),
    drag: clamp(c.drag + 0.2 * amount * gauss(rng), Math.min(c.drag, -0.9), Math.max(c.drag, 0.96)),
    strafePower: clamp(c.strafePower * by(0.7), 0, 0.75),
    axialForce: c.axialForce * by(0.5), lateralForce: c.lateralForce * by(0.5) };
}

/** Everything a newborn has in common: one cohort, no walls, no gravity, no respawning. */
function born(c, rule, world, colors, rng) {
  const lean = Math.log(world.trailPersistence / (1 - Math.min(0.9985, world.trailPersistence))) + 0.2 * gauss(rng);
  return makeProject({
    name: 'New', world: { ...world, trailPersistence: 1 / (1 + Math.exp(-lean)), boundaryConditions: WRAP },
    configs: [{ ...c, rule, cohorts: 1, mutationScale: 0, mutationScale2: 0, mutationSeed2: 0, hazardRate: 0, initialConditions: 0,
      cohortFences: false, colorByCohort: false, gravityForce: 0, gravityStrafe: 0, gravityTrails: 0, radialGravity: false, trailWeight: 1,
      ...colors }] });
}

/**
 * Rewire whole waves to compare the two sensors. Some respond to the
 * difference across the heading, others to what both sides have in common.
 * A second scale lets faint trails and dense channels drive different waves.
 * Keep the output phases intact so the empty-space drive can survive.
 */
function split(rule, ratio, rng) {
  const out = rule.slice(), fine = new Set(some(3 + Math.floor(5 * rng()), rng));
  const polarity = rng() < .5 ? 1 : -1;
  for (const i of every) {
    const detail = fine.has(i), scale = detail ? ratio : 1 / ratio;
    const sign = detail ? polarity : -polarity;
    for (let j = 8 * i; j < 8 * i + 2; j++) {
      // Rotate the two inputs toward matched or opposed weights without
      // discarding the parent's sensitivity to this direction.
      const strength = scale * Math.hypot(rule[j], rule[j + 2]);
      const angle = Math.PI / 4 + .22 * gauss(rng);
      out[j] = strength * Math.sign(rule[j] || 1) * Math.cos(angle);
      out[j + 2] = strength * sign * Math.sign(rule[j] || 1) * Math.sin(angle);
    }
  }
  return out;
}

/**
 * A wild child. Nothing about it is a small step: a leap is one creature's rule
 * mutated hard, a chimera is half of one rule and half of another, and a mosaic
 * takes every wave from a different creature. The physics come from yet another
 * and are shaken too. Both picks return a random
 * { name, project }.
 */
export function conceiveWild(pick, pickBody, rng, far = false) {
  const way = rng(), a = pick(), b = pick(), body = pickBody();
  const p = single(a.project, rng), q = single(b.project, rng), c = single(body.project, rng);
  let how, amount, rule, parents;
  if (far && way < .45) {
    how = 'split'; amount = 2 + 3 * rng(); parents = [a.name, body.name];
    rule = split(p.rule, amount, rng);
  } else if (way < (far ? .64 : .35)) {
    how = 'leap'; amount = 0.35 + 0.5 * rng(); parents = [a.name, body.name];
    rule = mutate(p.rule, amount, every, rng);
  } else if (way < (far ? .81 : .65)) {
    how = 'chimera'; amount = 0.05 + 0.25 * rng(); parents = [a.name, b.name];
    rule = p.rule.slice();
    for (const i of some(5, rng)) for (let k = 0; k < 8; k++) rule[8 * i + k] = q.rule[8 * i + k];
    rule = mutate(rule, amount, every, rng);
  } else {
    how = 'mosaic'; amount = 0.05 + 0.25 * rng(); parents = [body.name];
    rule = mutate(every.flatMap(i => single(pick().project, rng).rule.slice(8 * i, 8 * i + 8)), amount, every, rng);
  }
  return { how, amount, parents, project: born(nudge(c, far ? .78 : .5, rng), rule, body.project.world,
    { colorSensitivity: p.colorSensitivity, colorOffset: rng() }, rng) };
}

/**
 * One child of `a`, and of `b` when the way chosen needs a second parent.
 * `how` is mutation, cross (some centers are b's), blend (every center is in
 * between) or transplant (a's rule in b's physics).
 */
export function conceive(a, b, rng, way = rng()) {
  const p = single(a, rng), q = single(b, rng);
  let c = { ...p }, world = a.world, how, amount, rule;
  if (a === b || way < 0.45) {
    how = 'mutation';
    amount = 0.05 * Math.pow(9, rng());
    const part = rng() < 0.35;
    rule = mutate(p.rule, part ? 1.8 * amount : amount, part ? some(2 + Math.floor(3 * rng()), rng) : every, rng);
  } else if (way < 0.75) {
    how = 'cross';
    amount = 0.03 * Math.pow(6, rng());
    rule = p.rule.slice();
    for (const i of some(2 + Math.floor(4 * rng()), rng)) for (let k = 0; k < 8; k++) rule[8 * i + k] = q.rule[8 * i + k];
    rule = mutate(rule, amount, every, rng);
  } else if (way < 0.85) {
    how = 'blend';
    amount = 0.03 * Math.pow(6, rng());
    const u = 0.3 + 0.4 * rng();
    rule = every.flatMap(i => blendCenter(p.rule.slice(8 * i, 8 * i + 8), q.rule.slice(8 * i, 8 * i + 8), u));
    rule = mutate(rule, amount, every, rng);
  } else {
    how = 'transplant';
    amount = 0.03 * Math.pow(6, rng());
    for (const f of PHYSICS) c[f] = q[f];
    world = b.world;
    rule = mutate(p.rule, amount, every, rng);
  }
  c = nudge(c, 0.15, rng);
  return { how, amount, project: born(c, rule, world, {
    colorSensitivity: rng() < 0.5 ? p.colorSensitivity : q.colorSensitivity,
    colorOffset: (((p.colorOffset + 0.12 * gauss(rng)) % 1) + 1) % 1 }, rng) };
}
