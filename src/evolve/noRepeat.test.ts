import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { fromDocument } from '../config/persistence.ts';
import { nextStop, type Ask } from '../creatures/breeder.js';
import { sameCreature } from '../creatures/identity.ts';
import { forecastProject } from '../creatures/predictor.js';
import { makeProject, type Project } from '../project/project.ts';
import { Evolver, familyOf } from './evolve.ts';

const preset = (name: string): Project => makeProject(fromDocument(JSON.parse(
  readFileSync(new URL(`../../configs/Favorites/${name}.json`, import.meta.url), 'utf8')), name));
const pearls = preset('Pearls'), whisker = preset('Whisker Pearls');
const orbit = preset('Orbit'), marble = preset('Marble'), flies = preset('Flies');
const other = makeProject({ ...marble, configs: [{ ...marble.configs[0]!, sensorAngle: -.2 }] });

test('Pearls variants and renamed copies are one stop, unrelated creatures stay available', () => {
  assert.ok(sameCreature(pearls, whisker));
  assert.ok(sameCreature(marble, makeProject({ ...marble, name: 'Liked 37' })));
  assert.ok(!sameCreature(marble, orbit));
  assert.ok(!sameCreature(marble, other));
});

test('both the gravity and ordinary scouts exclude the outgoing save, even with a different stand-in', () => {
  const pool = [pearls, whisker, marble, flies].map((project, key) => ({
    key, name: String(key), project, likes: key === 1 ? 999 : 1, family: familyOf(project), z: forecastProject(project),
  }));
  const ask: Ask = { pool, family: familyOf(pearls), hop: false, fresh: false,
    votes: [], seen: [], leaving: 0, from: orbit, seed: .2, core: true };
  assert.equal(nextStop(ask, null, () => .1)?.key, 3);
  assert.equal(nextStop({ ...ask, core: false }, null, () => .1)?.key, 2);
  assert.equal(nextStop({ ...ask, pool: pool.slice(0, 2) }, null), null);
});

test('a missing, repeated or stale guide choice widens the family before replaying Pearls', () => {
  for (const key of [null, 1, 2, 99]) {
    const ev = new Evolver(() => .2);
    ev.settings.familyHop = 0;
    ev.settings.strideSeconds = 1;
    ev.setPool([
      { name: 'Pearls', project: pearls, likes: 1 },
      { name: 'Whisker', project: whisker, likes: 1 },
      { name: 'Other', project: other, likes: 1 },
    ]);
    ev.guide = { pull: () => 1, saw() {}, prepare() {},
      take: () => key === null ? null : { key, turn: null, passedOver: [], core: true } };
    assert.ok(ev.start(orbit));
    ev.step(.5);
    assert.equal(ev.debug().b, 'Pearls');
    ev.step(.55);
    assert.equal(ev.debug().b, 'Other');
    assert.equal(ev.core, null);
    assert.equal(ev.debug().ahead, false);
  }
});

test('only aliases available keeps one visit alive, then resumes when a distinct choice is enabled', () => {
  const ev = new Evolver(() => .2);
  ev.settings.strideSeconds = 1;
  ev.setPool([
    { name: 'Pearls', project: pearls, likes: 1 },
    { name: 'Alias', project: whisker, likes: 1 },
    { name: 'Muted', project: marble, likes: 0 },
  ]);
  assert.ok(ev.start(orbit));
  for (let i = 0; i < 60; i++) assert.ok(ev.step(.1));
  assert.equal(ev.arrivals, 1);
  assert.equal(ev.subject?.name, 'Pearls');
  ev.setLikes(ev.attractors[2]!.key, 1);
  ev.step(.1);
  assert.equal(ev.debug().b, 'Muted');
  assert.equal(ev.arrivals, 1);
});
