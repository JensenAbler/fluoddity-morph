import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromDocument } from '../config/persistence.ts';
import { makeProject, type Project } from '../project/project.ts';
import { Evolver, type Rehearsal } from './evolve.ts';
import { planPath26 } from './path26.js';
import { NONE, SPAN, audition, foresee, planPath27, rehearse, ride27, toward, type Trip, type Turn } from './path27.js';

const physics = './motionWindow.js';
const { response } = await import(physics);
const preset = (name: string) => makeProject(fromDocument(JSON.parse(
  readFileSync(new URL('../../configs/' + name + '.json', import.meta.url), 'utf8')), name));
const seed = preset('Jensen/Etheric').configs[0]!.mutationSeed;
const config = (p: Project) => p.configs[0]!;
const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const sameRule = (a: Project, b: Project) => config(a).rule.forEach((v, i) => near(v, config(b).rule[i]!));
const hue = (p: Project) => config(p).colorOffset + config(p).colorSensitivity * response(config(p))[2];

const play = (from: Project, pool: Project[], rehearsal: Rehearsal | null, motion: 'path' | 'path27' = 'path27') => {
  const ev = new Evolver(() => .42);
  ev.settings.motion = motion;
  ev.settings.strideSeconds = 20;
  ev.rehearsal = rehearsal;
  ev.setPool(pool.map((project, i) => ({ name: 'p' + i, project, likes: 1 })));
  assert.ok(ev.start(from));
  return ev;
};

const BRAKES = 'Jensen/Billows', GLIDES = 'Favorites/Hidden Sea';

const all = (order = 0): Turn => ({ share: 1, order });

test('Path 27 is the default', () => {
  assert.equal(new Evolver().settings.motion, 'path27');
});

test('with nothing given back, Path 27 is Path 26', () => {
  const start = preset(GLIDES), goal = preset(BRAKES), next = preset('Favorites/Starburst');
  const a = play(start, [goal, next], null), b = play(start, [goal, next], null, 'path');
  for (let i = 0; i < 260; i++) {
    const x = config(a.step(.2)!), y = config(b.step(.2)!);
    x.rule.forEach((v, k) => near(v, y.rule[k]!, 1e-9));
    near(x.mutationScale, y.mutationScale, 1e-9);
    near(x.colorOffset, y.colorOffset, 1e-9);
  }
  assert.equal(a.debug().planner, 'path27');
});

test('the ride is untouched outside the turns, and a turn ends on the saved creature', () => {
  const from = preset(GLIDES), saved = preset(BRAKES);
  const ride = ride27(saved, seed);
  assert.notEqual(ride, saved);
  const plain = planPath26(from, ride)!, path = planPath27(from, from, ride, saved)!;
  sameRule(path.at(1), ride);
  for (const order of [0, 1, 2]) {
    for (let t = 0; t <= 1 - SPAN; t += .02) assert.deepEqual(path.at(t, all(order)), plain.at(t));
    sameRule(path.at(1, all(order)), saved);
    // The hue a particle shows in empty space is Path 26's all the way.
    for (let t = 0; t <= 1; t += .01) near(hue(path.at(t, all(order))), hue(plain.at(t)), 1e-6);
  }
});

test('nothing jumps, through an arrival and out the other side', () => {
  for (const turn of [all(), all(1), all(2), { share: .4, order: 1 }]) {
    const ev = play(preset(GLIDES), [preset(BRAKES), preset('Archive/Crystal3')], () => turn);
    let last = config(ev.current()!), arrived = 0;
    for (let i = 0; i < 1200; i++) {
      const next = config(ev.step(.05)!);
      if (ev.arrivals > arrived) arrived = ev.arrivals;
      const jump = Math.max(...next.rule.map((v, k) => Math.abs(v - last.rule[k]!)));
      assert.ok(jump < .08, `step ${i} moved ${jump}`);
      assert.ok(Math.abs(next.mutationScale - last.mutationScale) < .02);
      last = next;
    }
    assert.ok(arrived >= 2);
  }
});

test('one answer holds for a whole turn, and a late one is not used', async () => {
  let settle = (_: Turn): void => {};
  const wait = () => new Promise((r) => setImmediate(r));
  // A second turn needs a different destination. One save now stays on its first visit.
  const ev = play(preset(GLIDES), [preset(BRAKES), preset('Archive/Crystal3')], () => new Promise((r) => { settle = r; }));
  ev.step(19);
  const first = ev.debug().b;
  assert.equal(ev.debug().share, 0);
  settle(all(2));
  await wait();
  ev.step(.5);
  assert.equal(ev.debug().share, 0);
  ev.step(1);
  assert.notEqual(ev.debug().b, first);
  assert.equal(ev.debug().share, null);
  settle(all(2));
  await wait();
  ev.step(18);
  assert.equal(ev.debug().share, 1);
});

test('rehearsal gives back a lively creature and holds back one that stalls', () => {
  const start = preset(GLIDES);
  const trip = (saved: Project): Trip => ({ from: start, shown: start, to: ride27(saved, seed), saved, seed, departure: 0 });
  const lively = trip(preset('Archive/Crystal3')), stalled = trip(preset('Jensen/Mossy-Flames'));
  assert.ok(response(config(lively.saved))[0] < 0);
  assert.ok(rehearse(lively).share >= .8);
  assert.ok(audition(stalled, all())!.all > .9);
  const turn = rehearse(stalled);
  assert.ok(turn.share < 1);
  assert.ok(audition(stalled, turn)!.all <= Math.max(.25, audition(stalled)!.all));
  assert.equal(toward(stalled.to, stalled.saved, NONE.share), stalled.to);
});

test('looking ahead agrees with the rehearsal and turns down a trip into a standstill', () => {
  const start = preset(GLIDES);
  const trip = (to: Project, saved = to): Trip => ({ from: start, shown: start, to, saved, seed, departure: 0 });
  const saved = preset('Archive/Crystal3'), fine = trip(ride27(saved, seed), saved);
  const ahead = foresee(fine);
  assert.ok(ahead.good);
  assert.deepEqual(ahead.turn, rehearse(fine));
  assert.ok([0, 1].includes(foresee(fine, [1]).turn.share));
  // The stalling save itself, without a stand-in to carry the ride.
  assert.equal(foresee(trip(preset('Jensen/Mossy-Flames'))).good, false);
});
