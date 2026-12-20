import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromDocument } from '../config/persistence.ts';
import { makeProject, type Project } from '../project/project.ts';
import { Evolver } from './evolve.ts';
import { planTour22 } from './tour22.js';

const trajectory = '../review/trajectory.js', readout = '../review/transfer.js';
const { plan } = await import(trajectory);
const { transfer, sample } = await import(readout);
const read = (name: string) => JSON.parse(readFileSync(new URL('../review/' + name, import.meta.url), 'utf8'));
const { ancestors, children } = read('undertow.json');
const { pairs, saves } = read('tourPairs.json');
const docs = { ...ancestors, ...saves };
for (const child of children) docs[child.name] = child.doc;
const project = (key: string) => makeProject(fromDocument(docs[key]));

function evolve(a: Project, b: Project) {
  const ev = new Evolver(() => 0.37);
  ev.settings.motion = 'tour22';
  ev.setPool([{ name: 'Glass Comet', project: b, likes: 1 }]);
  assert.ok(ev.start(a));
  return ev;
}

function compare(actual: Project, expected: Project) {
  const a = actual.configs[0]!, b = expected.configs[0]!;
  assert.equal(a.rule.length, 80);
  assert.ok(a.rule.every((v, i) => Math.abs(v - b.rule[i]!) < 1e-8), 'neural rule');
  // The studio deliberately keeps a steady cohort seed. It is inert on
  // these baked, single-cohort routes. Compare all the other saved fields.
  for (const key of Object.keys(b) as (keyof typeof b)[]) {
    if (key === 'rule' || key === 'mutationSeed') continue;
    const v = b[key];
    if (typeof v === 'number') assert.ok(Math.abs(Number(a[key]) - v) < 1e-8, key);
    else assert.equal(a[key], v, key);
  }
  assert.equal(actual.world.boundaryConditions, expected.world.boundaryConditions);
  assert.ok(Math.abs(actual.world.trailDiffusion - expected.world.trailDiffusion) < 1e-8);
  assert.ok(Math.abs(actual.world.trailPersistence - expected.world.trailPersistence) < 1e-8);
}

test('studio Tour 22 option follows the original Tour 22 player in both directions at all 504 ticks', () => {
  const before = JSON.stringify(docs);
  for (const { a, b } of pairs) for (const [from, to] of [[a, b], [b, a]]) {
    const start = project(from), end = project(to);
    const ev = evolve(start, end);
    const reference = plan(docs, from, to, true, transfer);
    const dt = ev.settings.strideSeconds / 504;
    for (let block = 1; block <= 36; ++block) {
      const previous = block === 1 ? docs[from] : reference.docs[block - 2];
      for (let index = 1; index <= 14; ++index) {
        const doc = sample(previous, reference.docs[block - 1], index, { block, edges: reference.edges });
        compare(ev.step(dt)!, makeProject(fromDocument(doc)));
        assert.equal(ev.debug().planner, 'tour22');
      }
    }
    compare(ev.step(dt)!, end); // same favorite again, no detour
  }
  assert.equal(JSON.stringify(docs), before);
});

test('fractional frames, pause, Classic switching and a changed endpoint use the visible state', () => {
  const start = project('Snow Waltz'), dest = project('Lightning Orchard');
  const variant = makeProject({
    ...dest, configs: [{ ...dest.configs[0]!, sensorGain: 0.72, sensorDistanceJitter: 0.63 }],
  });
  const ev = evolve(start, variant);
  const path = planTour22(start, variant)!;
  assert.equal(path.at(0), start);
  assert.equal(path.at(1), variant);
  const dt = ev.settings.strideSeconds * (7.5 / 504);
  const frame = ev.step(dt)!;
  compare(frame, path.at(7.5 / 504));
  compare(ev.step(0)!, frame);
  ev.settings.motion = 'classic';
  compare(ev.step(0)!, frame);
  assert.equal(ev.debug().planner, 'classic');
  const next = ev.step(1)!;
  ev.settings.motion = 'tour22';
  compare(ev.step(0)!, next);
  compare(ev.step(dt)!, planTour22(next, variant)!.at(7.5 / 504));
  ev.stop();
  assert.equal(ev.usingNeuralPath, false);
});

test('a single baked favorite holds still despite the steady seed, and overflow skips inference', () => {
  const start = project('Snow Waltz');
  const ev = evolve(start, start);
  compare(ev.step(12)!, start);
  assert.equal(ev.debug().route, 'hold');
  const odd = makeProject({ ...start, configs: [{ ...start.configs[0]!, sensorGain: 1e40 }] });
  const fallback = evolve(start, odd);
  assert.ok(fallback.step(0.1)!.configs[0]!.rule.every(Number.isFinite));
  assert.equal(fallback.debug().planner, 'classic');
});
