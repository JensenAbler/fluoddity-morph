import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { fromDocument } from '../config/persistence.ts';
import { coreBorn } from '../creatures/coreBorn.js';
import { forecastProject, TRAITS } from '../creatures/predictor.js';
import { nextStop, type Ask } from '../creatures/breeder.js';
import { makeProject, type Project } from '../project/project.ts';
import { gatheredIn } from '../telemetry/gathered.ts';
import { Core, FAST, pullSetting } from './core.ts';
import { Evolver, familyOf } from './evolve.ts';

const preset = (path: string): Project => {
  const d = fromDocument(JSON.parse(readFileSync(new URL(`../../configs/${path}.json`, import.meta.url), 'utf8')), path);
  return makeProject({ configs: d.configs, world: d.world, name: path });
};
const flies = preset('Favorites/Flies'), marble = preset('Favorites/Marble'), orbit = preset('Favorites/Orbit');

/** Plays frames until `until`, telling the evolver how much has fallen in. */
function play(ev: Evolver, until: () => boolean, gathered: () => number | null = () => ev.core && ev.core.clock > 1.5 ? 1 : 0): Project {
  let p = ev.current()!;
  for (let i = 0; i < 9000 && !until(); i++) {
    ev.coreView.gathered = gathered();
    p = ev.step(1 / 60)!;
    void ev.steps;
  }
  assert.ok(until());
  return p;
}
const evolver = (): Evolver => {
  const ev = new Evolver(() => .4);
  ev.setPool([{ name: 'Marble', project: marble, likes: 1 }, { name: 'Flies', project: flies, likes: 1 }]);
  ev.settings.familyHop = 1;
  assert.ok(ev.start(orbit));
  return ev;
};

test('Flies is known by its rule, and judged on what it does out of a clump', () => {
  assert.equal(coreBorn(makeProject({ ...flies, name: 'Liked 40' }))?.only, true);
  assert.equal(coreBorn(marble), null);
  const z = forecastProject(flies);
  // From a scattered start the net expects 2: dead still.
  assert.ok(z[TRAITS.indexOf('still')]! < 0);
});

test('everything falls in fast forward, and the creature comes out exactly as saved', () => {
  const ev = evolver();
  play(ev, () => ev.core !== null);
  const falling = play(ev, () => ev.core!.clock > 1.2).configs[0]!;
  assert.equal(falling.radialGravity, true);
  assert.ok(falling.gravityStrafe > .3);
  assert.ok(falling.globalForceMult < .1 * marble.configs[0]!.globalForceMult + 1e-9 || falling.globalForceMult < .05);
  assert.equal(ev.steps, FAST);
  assert.notEqual(ev.subject?.name, 'Flies');

  const out = play(ev, () => ev.core!.phase === 'emerge').configs[0]!;
  assert.equal(out.gravityStrafe, 0);
  assert.deepEqual([...out.rule], [...flies.configs[0]!.rule]);
  for (const k of ['globalForceMult', 'drag', 'strafePower', 'axialForce', 'lateralForce', 'sensorGain', 'sensorAngle', 'sensorDistance', 'cohorts', 'colorOffset'] as const) {
    assert.equal(out[k], flies.configs[0]![k], k);
  }
  assert.equal(ev.steps, FAST);
  assert.equal(ev.subject?.name, 'Flies');

  play(ev, () => ev.core!.phase === 'stay' && ev.core!.clock > 1.1);
  assert.equal(ev.steps, 1);
  const before = ev.arrivals;
  play(ev, () => ev.arrivals > before);
  // The next leg is an ordinary crossing that starts from the creature on screen.
  assert.equal(ev.core, null);
  const next = ev.step(1 / 60)!.configs[0]!;
  assert.ok(next.rule.every((v, i) => Math.abs(v - flies.configs[0]!.rule[i]!) < .05));
  assert.equal(next.radialGravity, false);
  // It is still the creature on screen for the first part of that leg, so a thumb is about it.
  assert.equal(ev.subject?.name, 'Flies');
});

test('without a reading the fall goes by the clock, and stopping halfway takes the pull away', () => {
  const ev = evolver();
  play(ev, () => ev.core?.phase === 'emerge', () => null);
  const other = evolver();
  play(other, () => other.core !== null && other.core.clock > 1);
  other.stop();
  const p = other.release()!;
  assert.equal(p.configs[0]!.gravityStrafe, 0);
  assert.ok(p.configs[0]!.globalForceMult > .05);
  assert.equal(other.release(), null);
});

test('with cores at zero nothing ever falls', () => {
  const ev = evolver();
  ev.settings.cores = 0;
  for (let i = 0; i < 6000; i++) { ev.step(1 / 60); assert.equal(ev.core, null); }
});

test('the judge picks from the clump creatures when it is their turn, and leaves them out when it is not', () => {
  const pool = [flies, marble, orbit].map((project, key) => ({ key, name: String(key), project, likes: 1, family: familyOf(project), z: forecastProject(project) }));
  const ask: Ask = { pool, family: familyOf(orbit), hop: true, fresh: false, votes: [], seen: [], leaving: 2, from: orbit, seed: .2, core: true };
  const stop = nextStop(ask, null, () => .3)!;
  assert.equal(stop.key, 0);
  assert.equal(stop.core, true);
  for (const r of [.1, .5, .9]) assert.equal(nextStop({ ...ask, core: false }, null, () => r)!.key, 1);
});

test('the pull is set in the slider\'s own units, and a studio already running fast keeps its rate', () => {
  assert.ok(Math.abs(pullSetting(.005, 1) - 1) < 1e-9);
  assert.equal(pullSetting(0, 1), 0);
  assert.ok(pullSetting(.0005, 1) < pullSetting(.005, 1));
  assert.equal(new Core(100, 10).steps(30, FAST), 30);
  assert.equal(gatheredIn(new Float32Array([0, .01, 0, 0, 0, 0, 0, 0, .5, .5, 0, 0, 0, 0, 0, 0])), .5);
});
