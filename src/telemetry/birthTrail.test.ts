import assert from 'node:assert/strict';
import { test } from 'node:test';
import { traceTrail } from './birthTrail.ts';

const size = 96;
const view = {
  pan: [0, 0] as const, zoom: 1,
  sphere: { spherical: false, yaw: 0, pitch: 0, zoom: 1 },
};
const field = () => new Float32Array(size * size * 4);
const mark = (cells: Float32Array, x: number, y: number, w: number) =>
  cells.set([w, 0, w, 1], 4 * (x + size * y));

test('the strongest coherent curved trail wins over a spark and freezes before the pull', () => {
  const cells = field();
  assert.equal(traceTrail(cells, 1, view, false), null);
  mark(cells, 12, 13, 1000);
  assert.equal(traceTrail(cells, 1, view, false), null);
  for (let x = 35; x < 72; x++) {
    mark(cells, x, 48 + Math.round((x - 35) ** 2 / 60), 8 - .05 * (x - 35));
    mark(cells, x, 25, 6);
  }
  const trail = traceTrail(cells, 1, view, false)!;
  const frozen = trail.point(.4);
  cells.fill(0);
  const [x, y] = trail.point(0), [a, b] = trail.point(.4);
  assert.ok(x < -.2 && Math.abs(y) < .03);
  assert.ok(a > x + .3 && b > y + .07);
  assert.ok(Math.hypot(a - x, b - y) <= .401);
  assert.deepEqual(trail.point(.4), frozen);
});

test('follow a wrapped ridge through the seam and ignore stronger offscreen trails', () => {
  const cells = field();
  for (let i = 0; i < 24; i++) {
    mark(cells, (89 + i) % size, 47, 10 - i * .1);
    mark(cells, 38 + i, 45, 3);
  }
  const trail = traceTrail(cells, 1, view, true)!;
  assert.ok(trail.point(0)[0] > .8);
  assert.ok(trail.point(.3)[0] < -.7);
  assert.ok(traceTrail(cells, 1, { ...view, zoom: 2 }, true)!.point(0)[0] < .1);
});

test('a native sphere follows the facing ridge in world distance, preserving the normal', () => {
  const cells = field();
  for (let x = 46; x < 80; x++) mark(cells, x, 48, 8 - .08 * (x - 46));
  for (let x = 2; x < 18; x++) mark(cells, x, 3, 30);
  const trail = traceTrail(cells, 1, { ...view, sphere: { ...view.sphere, spherical: true } }, true)!;
  const start = trail.point(0), end = trail.point(.35);
  assert.ok(trail.spherical && start[2] > .98 && end[0] > .4);
  assert.ok(Math.abs(Math.hypot(...end) - 1) < 1e-6);
  const dot = start.reduce((s, a, i) => s + a * end[i]!, 0);
  assert.ok(Math.abs(Math.acos(dot) / Math.sqrt(Math.PI) - .35) < .02);
});
