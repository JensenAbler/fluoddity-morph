import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPhysics } from './guided/physics.js';

function close(a: number, b: number, eps = 1e-7) {
  assert.ok(Math.abs(a-b) <= eps, `${a} != ${b}`);
}

test('Guided inspection predicts the actual next two forces in uploaded coordinates', () => {
  const g = createPhysics('Pip0');
  const index = 1943, k = index * 4;
  // Include a rescue earlier in the RNG stream.
  g.p[2] = g.p[3] = 0;
  assert.equal(g.inspect(-1), null);
  assert.equal(g.inspect(6000), null);
  const p = g.inspect(index)!;
  assert.equal(p.guided, true);
  assert.deepEqual(p.pos, [g.p[k], -g.p[k+1]!]);
  assert.deepEqual(p.vel, [g.p[k+2], -g.p[k+3]!]);
  assert.equal(p.rule.length, 80);
  const [vx, vy] = p.vel;
  const length = Math.hypot(vx, vy);
  const fx = vx / length, fy = vy / length;
  for (const [x, y, sign] of [[...p.leftOffset, 1], [...p.rightOffset, -1]] as const) {
    close(x * fx + y * fy, p.distance * Math.cos(p.angle));
    close(y * fx - x * fy, sign * p.distance * Math.sin(p.angle));
  }
  for (let i = 0; i < 4; i++) {
    let sum = 0;
    for (let j = 0; j < 10; j++) sum += p.terms[4*j+i]!;
    close(sum, p.outputs[i]!, 1e-5);
    if (i >= 2) assert.equal(sum, 0);
  }
  const force = .00285 * (1 + .38 * (g.tag[index]! * 2 - 1));
  const a = p.outputs[0]!, b = p.outputs[1]!;
  g.step(1);
  close(g.p[k+2]!, .83 * vx + force * (fx*a - fy*b));
  close(-g.p[k+3]!, .83 * vy + force * (fy*a + fx*b));
});

test('Probing a spherical Guided blend never advances the field, handoff or RNG', () => {
  const a = createPhysics('A1'), b = createPhysics('A1');
  a.setKey('I2'); b.setKey('I2');
  a.step(23, true); b.step(23, true);
  for (let i=0; i<3; i++) {
    const p = a.inspect(5999, true)!;
    close(Math.hypot(...p.normal), 1);
    assert.deepEqual(a.inspect(5999, true), p);
    a.step(1, true); b.step(1, true);
    assert.deepEqual(a.p, b.p);
    assert.deepEqual(a.ramp, b.ramp);
  }
});
