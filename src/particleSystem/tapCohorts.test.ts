import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TapCohorts, TAP_BATCH, TAP_DIRECTIONS } from './tapCohorts.ts';
import { makeSimulationConfig, LANE } from './config.ts';
import { CONFIG_DATA_FLOATS } from './layout.ts';
import { packConfigs } from './pack.ts';

const c = makeSimulationConfig({
  cohorts: 1, mutationSeed: .1, sensorGain: 1, sensorAngle: .2, sensorDistance: 1,
  mutationScale: 0, globalForceMult: 1, drag: .5, strafePower: 1, axialForce: 1,
  lateralForce: 1, hazardRate: 0,
}, { rule: Array<number>(80).fill(.3) });

test('invalid input leaves the base layout untouched', () => {
  const taps = new TapCohorts();
  taps.tap(-1, .5);
  taps.tap(.2, NaN);
  taps.tap(.2, 1.1);
  assert.equal(taps.advance(.1), null);
  assert.deepEqual(taps.pack([c]), packConfigs([c]));
});

test('the clock waits indefinitely at rest, advances on actual crossings and wraps on a later hit', () => {
  const taps = new TapCohorts();
  taps.tap(.2, .3);
  assert.equal(taps.advance(0)!.seeds.length, 1);
  for (let i = 0; i < 9000; i++) assert.equal(taps.advance(0)!.changed, false);
  assert.equal(taps.clock, 1);
  const table = new Float32Array(taps.pack([c, c]));
  assert.equal(table.length, (2 + TAP_DIRECTIONS) * CONFIG_DATA_FLOATS);
  assert.equal(table[LANE.misc4 + 2], 1);
  assert.equal(table[CONFIG_DATA_FLOATS * 2 + LANE.misc4 + 3], 1);
  assert.equal(table[table.length - 1], TAP_DIRECTIONS);
  assert.equal(taps.advance(.75)!.changed, true);
  assert.equal(taps.clock, 193);
  taps.tap(.3, .2);
  taps.advance(0);
  taps.advance(.25);
  assert.equal(taps.clock, 257);
  taps.tap(.2, .2);
  taps.advance(.75);
  taps.advance(.25);
  assert.equal(taps.clock, 1);
  assert.equal(taps.advance(.75)!.changed, true);
  assert.equal(taps.clock, 0);
  assert.deepEqual(taps.pack([c]), packConfigs([c]));
});

test('the batch bounds pending input, never the number of active particles or their ages', () => {
  const taps = new TapCohorts();
  for (let i = 0; i <= TAP_BATCH; ++i) taps.tap(i / TAP_BATCH, 0);
  const kept = taps.advance(0)!.seeds;
  assert.equal(kept.length, TAP_BATCH);
  assert.equal(kept[0]!.x, 1 / TAP_BATCH);
  for (let i = 0; i <= TAP_DIRECTIONS; ++i) {
    taps.tap(1, 1);
    assert.equal(taps.advance(0)!.seeds.length, 1);
    assert.equal(taps.clock, 1);
  }
  taps.tap(0, 0);
  taps.clear();
  assert.equal(taps.advance(0), null);
  assert.deepEqual(taps.pack([c]), packConfigs([c]));
});

test('each tap draws a new direction, including the first tap of a fresh round', () => {
  let draws = 0;
  // Always draw the last entry on the first round, then try to repeat zero.
  const taps = new TapCohorts(() => draws++ < TAP_DIRECTIONS ? .999 : 0);
  let previous = -1;
  for (let round = 0; round < 3; round++) {
    const seen = new Set<number>();
    for (let i = 0; i < TAP_DIRECTIONS; i += TAP_BATCH) {
      for (let j = 0; j < TAP_BATCH; j++) taps.tap(.5, .5);
      for (const { id } of taps.advance(0)!.seeds) {
        assert.ok(id >= 0 && id < TAP_DIRECTIONS);
        assert.notEqual(id, previous);
        if (!round) assert.equal(id, TAP_DIRECTIONS - 1 - seen.size);
        seen.add(id);
        previous = id;
      }
    }
    assert.equal(seen.size, TAP_DIRECTIONS);
    taps.clear();
  }
});
