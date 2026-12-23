import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TapCohorts, FIRST_TAP, TAP_COUNT } from './tapCohorts.ts';
import { makeSimulationConfig, LANE } from './config.ts';
import { CONFIG_DATA_FLOATS } from './layout.ts';
import { packConfigs } from './pack.ts';

const c = makeSimulationConfig({
  cohorts: 1, mutationSeed: .1, sensorGain: 1, sensorAngle: .2, sensorDistance: 1,
  mutationScale: 0, globalForceMult: 1, drag: .5, strafePower: 1, axialForce: 1,
  lateralForce: 1, hazardRate: 0,
}, { rule: Array<number>(80).fill(.3) });

function read(taps: TapCohorts, id: number, count = 1) {
  const base = (count + id % TAP_COUNT) * CONFIG_DATA_FLOATS + LANE.misc4 + 2;
  return [...new Float32Array(taps.pack(Array(count).fill(c)), base * 4, 2)];
}

test('empty and invalid taps leave the original simulation table intact', () => {
  const taps = new TapCohorts();
  taps.tap(-1, .5);
  taps.tap(.2, NaN);
  taps.tap(.2, 1.1);
  assert.equal(taps.advance(.1), null);
  assert.deepEqual(taps.pack([c]), packConfigs([c]));
});

test('groups survive a change in base slots, then fade and expire in real time', () => {
  const taps = new TapCohorts();
  taps.tap(.2, .3);
  taps.tap(.3, .2);
  const seeds = taps.advance(.1)!.seeds;
  assert.equal(seeds.length, 2);
  assert.notEqual(seeds[0]!.id, seeds[1]!.id);
  const original = packConfigs([c, c]);
  assert.deepEqual(taps.pack([c, c]).slice(0, original.byteLength), original);
  for (const { id } of seeds) {
    assert.ok(id >= FIRST_TAP);
    assert.deepEqual(read(taps, id), [id, 1]);
    assert.deepEqual(read(taps, id, 2), [id, 1]);
  }
  assert.equal(taps.advance(10)!.changed, true);
  for (const { id } of seeds) assert.deepEqual(read(taps, id), [id, .5]);
  assert.equal(taps.advance(2)!.changed, true);
  assert.equal(taps.active, false);
  assert.deepEqual(taps.pack([c]), packConfigs([c]));
});

test('the newest taps replace full slots under a fresh ID and reset clears the queue', () => {
  const taps = new TapCohorts();
  taps.tap(0, 0);
  const first = taps.advance(0)!.seeds[0]!.id;
  for (let i = 0; i < TAP_COUNT; ++i) taps.tap(1, 1);
  const next = taps.advance(0)!.seeds[TAP_COUNT - 1]!.id;
  assert.notEqual(first, next);
  assert.deepEqual(read(taps, first), [next, 1]);
  for (let i = 0; i < TAP_COUNT + 1; ++i) taps.tap(i / TAP_COUNT, 0);
  const kept = taps.advance(0)!.seeds;
  assert.equal(kept.length, TAP_COUNT);
  assert.equal(kept[0]!.x, 1 / TAP_COUNT);
  taps.tap(1, 1);
  taps.clear();
  assert.equal(taps.advance(0), null);
  assert.deepEqual(taps.pack([c]), packConfigs([c]));
});
