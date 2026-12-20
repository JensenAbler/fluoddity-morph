import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromDocument } from '../config/persistence.ts';
import { makeProject, type Project } from '../project/project.ts';
import { Evolver } from './evolve.ts';
import { planPath23 } from './path23.js';

const file = './motionWindow.js', model = './motionWeights.js';
const { motionWindow, predict, response } = await import(file);
const { default: weights } = await import(model);
const preset = (name: string) => makeProject(fromDocument(JSON.parse(
  readFileSync(new URL('../../configs/' + name + '.json', import.meta.url), 'utf8'))));
const source = preset('Favorites/Night Sail');
const dest = preset('Archive/Angles2');
const hue = (p: Project) => {
  const c = p.configs[0]!;
  return c.colorOffset + c.colorSensitivity * response(c)[2];
};
const arc = (x: number) => x - Math.round(x);

test('the shared scorer distinguishes a slow glide from an alternating brake', () => {
  const c = source.configs[0]!;
  function risk(drive: number) {
    const rule = Array(80).fill(0);
    rule[4] = drive; rule[7] = 0.5;
    return predict(weights, motionWindow({ ...c, rule, strafePower: 0 }));
  }
  assert.ok(risk(-1) > risk(0.3) + 0.4);
});

test('Path 23 preserves both saves and the neutral hue across every fractional interval', () => {
  const before = JSON.stringify([source, dest]);
  const path = planPath23(source, dest)!;
  assert.equal(path.at(0), source);
  assert.equal(path.at(1), dest);
  const start = hue(source), delta = arc(hue(dest) - start);
  for (let tick = 1; tick < 1500; ++tick) {
    const t = tick / 1500, p = path.at(t);
    assert.ok(p.configs[0]!.rule.every(Number.isFinite));
    assert.ok(Math.abs(arc(hue(p) - start - t * t * (3 - 2 * t) * delta)) < 1e-8);
  }
  assert.equal(JSON.stringify([source, dest]), before);
});

test('the studio preserves the visible state when switching between Path 23, Tour 22 and Classic', () => {
  const ev = new Evolver(() => 0.37);
  ev.setPool([{ name: 'target', project: dest, likes: 1 }]);
  ev.settings.motion = 'path23';
  ev.setIncomingSpeeds([0.05, 0.3, 0.8]);
  assert.ok(ev.start(source));
  const current = ev.step(7)!;
  assert.equal(ev.debug().planner, 'path23');
  assert.ok(ev.usingNeuralPath);
  for (const motion of ['tour22', 'classic', 'path23'] as const) {
    ev.settings.motion = motion;
    const p = ev.step(0)!;
    assert.deepEqual(p.configs[0]!.rule, current.configs[0]!.rule);
    assert.equal(ev.debug().planner, motion);
  }
  const end = ev.step(ev.settings.strideSeconds)!;
  assert.deepEqual(end.configs[0]!.rule, dest.configs[0]!.rule);
  assert.equal(ev.arrivals, 1);
});

test('duplicate saves hold and invalid float32 inputs safely fall back', () => {
  assert.equal(planPath23(source, source)!.code, 'hold');
  const odd = makeProject({ ...dest, configs: [{ ...dest.configs[0]!, sensorGain: 1e40 }] });
  assert.equal(planPath23(source, odd), null);
});
