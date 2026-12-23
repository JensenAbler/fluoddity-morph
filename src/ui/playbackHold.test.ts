import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlaybackHold, bindPlaybackHold } from './playbackHold.ts';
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
  for (const base of [1, 2, 4, 5, 8, 12, 18]) {
    const h = new PlaybackHold();
    h.press(1, 0, 0);
    let last = 0;
    for (let i = 0; i < 165; i++) {
      h.advance(1 / 60, base, true);
      assert.ok(h.steps(base) >= base && h.steps(base) <= Math.max(12, base));
      assert.ok(h.amount >= last && h.amount - last < .02);
      last = h.amount;
    }
    assert.ok(h.pathRate > 12);
    assert.equal(h.steps(base), Math.max(base, 12));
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

test('healthy displays reach the ceiling, then accelerate through the path alone', () => {
  for (const fps of [30, 60, 120]) {
    const h = new PlaybackHold();
    h.press(1, 0, 0);
    for (let i = 0; i < 3 * fps; ++i) h.advance(1 / fps, 1, true);
    const first = h.pathRate;
    assert.ok(first > 12 && h.ascent > 0 && h.ascent < 1);
    for (let i = 0; i < 30 * fps; ++i) {
      h.advance(1 / fps, 1, true);
      assert.equal(h.steps(1), 12);
      assert.equal(h.amount, 1);
    }
    assert.equal(h.ascent, 1);
    assert.ok(h.pathRate > first && h.pathRate < 50);
    assert.ok(h.pathRateFor(6) <= 4);
    let prior = h.pathRate;
    h.release();
    for (let i = 0; i < 3 * fps; ++i) {
      h.advance(1 / fps, 1, true);
      assert.ok(h.pathRate <= prior);
      prior = h.pathRate;
    }
    assert.equal(h.ascent, 0);
    assert.equal(h.pathRate, 1);
  }
});

test('a hold sheds density first and only prolonged severe stalls ease the boost', () => {
  const h = new PlaybackHold();
  for (let i = 0; i < 60; ++i) h.advance(1 / 60, 2, true);
  h.press(1, 0, 0);
  for (let i = 0; i < 300; ++i) h.advance(1 / 60, 2, true);
  h.advance(.1, 2, true, .25);
  for (let i = 0; i < 60; ++i) h.advance(1 / 60, 2, true);
  assert.equal(h.steps(2), 12);
  const peak = h.pathRate;
  for (let i = 0; i < 24; ++i) h.advance(1 / 30, 2, true);
  assert.equal(h.steps(2), 12);
  assert.ok(h.pathRate >= peak && h.density >= 2);
  for (let i = 0; i < 30; ++i) h.advance(1 / 30, 2, true);
  assert.equal(h.density, 3);
  for (let i = 0; i < 180; ++i) h.advance(1 / 30, 2, true);
  assert.equal(h.steps(2), 12);
  assert.ok(h.pathRate >= peak);
  for (let i = 0; i < 38; ++i) h.advance(1 / 16, 2, true);
  assert.ok(h.steps(2) < 12 && h.steps(2) > 2);
  assert.equal(h.ascent, 1);
  const reduced = h.pathRate;
  for (let i = 0; i < 25; ++i) h.advance(1 / 60, 2, true);
  assert.ok(h.pathRate >= reduced - .01);
  for (let i = 0; i < 600; ++i) h.advance(1 / 60, 2, true);
  assert.equal(h.steps(2), 12);
  assert.ok(h.pathRate > 12);
  h.advance(.02, 2, false);
  assert.equal(h.steps(2), 2);
  assert.equal(h.density, 0);
  assert.equal(h.ascent, 0);
  assert.equal(h.pathRate, 1);
});

test('thinned release restores full density without a speed rebound', () => {
  const h = new PlaybackHold();
  h.press(1, 0, 0);
  for (let i = 0; i < 300; ++i) h.advance(1 / 60, 1, true);
  for (let i = 0; i < 18; ++i) h.advance(1 / 30, 1, true);
  h.release();
  let prior = h.pathRate;
  let density = h.density;
  assert.ok(density > 0);
  for (let i = 0; i < 180; ++i) {
    h.advance(1 / 60, 1, true);
    assert.ok(h.pathRate <= prior);
    if (i === 0) assert.ok(h.pathRate < prior);
    assert.ok(h.density <= density && density - h.density < .05);
    density = h.density;
    prior = h.pathRate;
  }
  assert.equal(h.pathRate, 1);
  assert.equal(h.density, 0);
});

test('a sustained hold follows gravity even on short paths, then glides back to normal', () => {
  const h = new PlaybackHold();
  h.press(1, 10, 10);
  for (let i = 0; i < 360; ++i) h.advance(1 / 60, 1, true);
  assert.equal(h.birthRate, 12);
  assert.equal(h.pathRateFor(1.5), 1);
  const core = new Core(84, 60, .5);
  const view = { steps: h.steps(1), sqrtWorldSize: 1, gathered: 0, birthRate: h.birthRate };
  core.step(1 / 60, 12, view, 8, null, h.pathRateFor(1.5));
  assert.equal(core.clock, .2);
  core.step(1 / 60, 12, { ...view, gathered: .51 }, 8, null, h.pathRate);
  assert.equal(core.phase, 'emerge');
  assert.equal(core.unfold, 0);
  for (let i = 1; i <= 6; ++i) {
    core.step(1 / 60, 12, view, 8, null, h.pathRate);
    assert.equal(core.ticks, i * 12);
    assert.ok(core.unfold > 0 && core.unfold < 1);
  }
  core.step(1 / 60, 12, view, 8, null, h.pathRate);
  assert.equal(core.phase, 'stay');
  assert.equal(core.unfold, 1);
  core.step(1 / 60, 12, view, 8, null, h.pathRate);
  assert.equal(core.clock, (1 / 60) * h.pathRate);

  const fall = new Core(280, 10);
  h.release();
  for (let i = 0; i < 180; ++i) {
    const rate: number = h.birthRate;
    h.advance(1 / 60, 1, true);
    assert.ok(h.birthRate <= rate && rate - h.birthRate < .14);
    if (i < 20) {
      const before = fall.clock;
      fall.step(1 / 60, h.steps(1), { ...view, steps: h.steps(1), birthRate: h.birthRate });
      assert.ok(Math.abs(fall.clock - before - h.birthRate / 60) < 1e-8);
    }
  }
  assert.equal(h.birthRate, 1);
});

test('drift across density changes keeps the original hold and pitch until lift', () => {
  const events: string[] = [];
  const h = new PlaybackHold(reason => events.push(reason));
  h.press(1, 40, 40);
  h.advance(.25, 1, true);
  assert.ok(h.engaged);
  h.move(1, 51, 40);
  for (let i = 0; i < 330; i++) h.advance(1 / 60, 1, true);
  const strides = new Set<number>();
  for (let i = 0; i < 120; i++) {
    h.move(1, 80 + i, 20 + i);
    h.advance(1 / 30, 1, true);
    strides.add(1 << Math.floor(h.density));
    assert.equal(h.amount, 1);
    assert.equal(h.ascent, 1);
    assert.equal(h.steps(1), 12);
  }
  assert.deepEqual([...strides], [1, 2, 4, 8]);
  h.release(2, 'cancel');
  assert.ok(h.engaged);
  h.release(1);
  assert.equal(h.engaged, false);
  h.advance(.1, 1, true);
  assert.ok(h.amount < 1 && h.amount > 0);
  // The glide of an earlier gesture must not latch a new drag.
  h.press(2, 0, 0);
  h.move(2, 15, 0);
  for (let i = 0; i < 200; i++) h.advance(1 / 60, 1, true);
  assert.equal(h.amount, 0);
  assert.deepEqual(events, ['start', 'up']);
});

test('capture handoffs and other contacts leave the owner in control', () => {
  const root = new EventTarget();
  const doc = Object.assign(new EventTarget(), {
    hidden: false, body: { classList: { contains: () => false } },
  });
  const g = globalThis as Record<string, unknown>;
  const events: string[] = [];
  const h = new PlaybackHold(reason => events.push(reason));
  const send = (type: string, id = 1) => root.dispatchEvent(Object.assign(new Event(type), {
    pointerId: id, isPrimary: id === 1, button: 0, clientX: 100, clientY: 100,
  }));
  const start = () => { send('pointerdown'); h.advance(.5, 1, true); assert.ok(h.engaged); };
  try {
    g['window'] = root;
    g['document'] = doc;
    bindPlaybackHold(root as HTMLCanvasElement, h, () => false, () => assert.fail('unexpected tap'));
    send('pointerdown');
    send('pointerdown', 2);
    h.advance(.5, 1, true);
    assert.equal(h.engaged, false);
    start();
    send('pointerdown', 2);
    send('lostpointercapture');
    send('pointercancel', 2);
    send('pointerup', 2);
    doc.dispatchEvent(new Event('visibilitychange'));
    assert.ok(h.engaged);
    send('pointerup');
    assert.equal(h.engaged, false);
    start();
    send('pointercancel');
    start();
    send('blur');
    start();
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    start();
    send('pagehide');
    assert.equal(h.engaged, false);
    assert.deepEqual(events, ['start', 'up', 'start', 'cancel', 'start', 'blur', 'start', 'hidden', 'start', 'pagehide']);
  } finally {
    delete g['window'];
    delete g['document'];
  }
});
