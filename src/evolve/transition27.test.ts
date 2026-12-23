import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromDocument } from '../config/persistence.ts';
import { makeProject, type Project } from '../project/project.ts';
import { nextStop } from '../creatures/breeder.js';
import { forecastProject } from '../creatures/predictor.js';
import { ride27 } from './path27.js';

const code = './transition27.js', trained = './transitionWeights.js';
const { transitionScore } = await import(code);
const { default: weights } = await import(trained);
const preset = (name: string) => makeProject(fromDocument(JSON.parse(
  readFileSync(new URL('../../configs/Favorites/' + name + '.json', import.meta.url), 'utf8')), name));
const sea = preset('Hidden Sea'), curls = preset('Curl Colony'), velvet = preset('Velvet Surge');
const seed = -.1854;
function trip(a: Project, saved: Project) {
  const from = ride27(a, seed);
  return { from, shown: from, to: ride27(saved, seed), saved, seed, departure: 0 };
}

test('the learned transition score distinguishes direction and ignores holds', () => {
  assert.equal(weights.length, 42);
  assert.ok(weights.every(Number.isFinite));
  const forward = transitionScore(trip(sea, curls), weights);
  const back = transitionScore(trip(curls, sea), weights);
  assert.ok(forward > back && forward <= 1 && back >= 0);
  assert.equal(transitionScore(trip(sea, curls), Array(42).fill(0)), 0);
  assert.equal(transitionScore(trip(sea, sea), weights), 0);
});

test('a preferred crossing that stalls is still passed over', () => {
  const pool = [curls, velvet].map((project, key) => ({
    project, key, name: 'candidate ' + key, family: 'same', likes: 1, z: forecastProject(project),
  }));
  const choose = (threshold: number) => {
    const draws = [.1, 0, threshold, .999];
    return nextStop({ pool, family: 'same', fresh: false, hop: false, leaving: -1,
      from: ride27(sea, seed), seed, seen: [], votes: [] }, null, () => draws.shift() ?? .5);
  };
  const score = transitionScore(trip(sea, curls), weights);
  const checked = choose(score / 2);
  assert.equal(checked?.key, 1);
  assert.deepEqual(checked?.passedOver, ['candidate 0']);
  assert.deepEqual(choose((score + 1) / 2)?.passedOver, []);
});
