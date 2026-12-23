import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlaybackHold } from './playbackHold.ts';
import { Evolver } from '../evolve/evolve.ts';
import { Core } from '../evolve/core.ts';

test('a short tap, a drag and an interrupted hold leave no boost', () => {
  const h = new PlaybackHold();
  h.press(1, 10, 10);
  h.advance(.20, 1, true);
  assert.equal(h.pathRate, 1);
  h.release(1);
  h.press(1, 10, 10);
  h.move(1, 22, 10);
  h.advance(1, 1, true);
  assert.equal(h.steps(1), 1);
  h.press(2, 2, 2);
  h.advance(.9, 1, true);
  assert.ok(h.amount > 0);
  h.advance(.02, 1, false);
  h.advance(3, 1, true);
  assert.equal(h.pathRate, 1);
});

test('one hold smoothly lifts both clocks and returns without overriding the chosen rate', () => {
  assert.equal(new Evolver().settings.strideSeconds, 75);
  for (const base of [1, 2, 4, 5, 8]) {
    const h = new PlaybackHold();
    h.press(1, 0, 0);
    let last = 0;
    for (let i = 0; i < 120; i++) {
      h.advance(1 / 60, base, true);
      assert.ok(h.steps(base) >= base && h.steps(base) <= Math.max(5, base));
      assert.ok(h.amount >= last && h.amount - last < .02);
      last = h.amount;
    }
    assert.equal(h.pathRate, 5);
    assert.equal(h.steps(base), Math.max(base, 5));
    h.release();
    for (let i = 0; i < 180; i++) {
      h.advance(1 / 60, base, true);
      assert.ok(h.amount <= last && last - h.amount < .01);
      last = h.amount;
    }
    assert.equal(h.pathRate, 1);
    assert.equal(h.steps(base), base);
  }
});

test('holding accelerates a core stay without speeding up gathering or the release blend', () => {
  const core = new Core(1, 60, .5);
  const view = { steps: 5, sqrtWorldSize: 1, gathered: 0 };
  core.step(.1, 5, view, 8, null, 5);
  assert.equal(core.clock, .1);
  core.step(.1, 5, { ...view, gathered: .51 }, 8, null, 5);
  assert.equal(core.phase, 'emerge');
  core.step(.1, 5, view, 8, null, 5);
  assert.ok(core.unfold < .05);
  assert.equal(core.phase, 'stay');
  core.step(.1, 5, view, 8, null, 5);
  assert.equal(core.clock, .5);
});
