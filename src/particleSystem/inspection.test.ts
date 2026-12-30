import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { candidateIndices, decodeInspection, INSPECTION_BYTES } from './inspection.ts';
import { forUpload, makeWorldSettings } from './config.ts';
import { packEntityUpdateUniforms } from './uniforms.ts';

test('Inspection candidate copies are bounded, straddle cohorts and stay in the live range', () => {
  for (const n of [0, 1, 3, 127, 128, 131, 600000, 1200000]) {
    const ids = candidateIndices(n, 0.99999);
    assert.equal(new Set(ids).size, Math.min(128, n));
    assert.ok(ids.every(i => Number.isInteger(i) && i >= 0 && i < n));
    if (n >= 128) {
      const cohorts = new Set(ids.map(i => Math.floor(i * 8 / n)));
      assert.equal(cohorts.size, 8);
    }
  }
});

test('Inspection reads its slot from a private copy of the update uniforms', () => {
  const pack = (slot: number) => packEntityUpdateUniforms(
    forUpload(makeWorldSettings({}), 1, 2), [1024, 1024], [512, 512], 87,
    null, true, { walls: 0, trails: 0.5 }, undefined, null, 1, 1, 1, slot,
  );
  const bytes = pack(92104);
  const expected = new Uint32Array(pack(0));
  expected[31] = 92104;
  assert.deepEqual(new Uint32Array(bytes), expected);
});

test('Inspection leaves no stale values for dead slots and decodes every Fourier lane', () => {
  assert.equal(INSPECTION_BYTES, 608);
  const bytes = new ArrayBuffer(INSPECTION_BYTES);
  const f = new Float32Array(bytes);
  f.forEach((_, i) => { f[i] = i - 10; });
  const u = new Uint32Array(bytes);
  u.set([121, 37, 5, 0]);
  assert.equal(decodeInspection(bytes), null);
  u[3] = 1;
  const s = decodeInspection(bytes)!;
  assert.deepEqual([s.index, s.frame, s.slot], [121, 37, 5]);
  assert.deepEqual(s.pos, [-6, -5]);
  assert.deepEqual(s.vel, [-4, -3]);
  assert.deepEqual(s.normal, [-2, -1, 0]);
  assert.equal(s.angle, 1);
  assert.deepEqual(s.leftOffset, [2, 3]);
  assert.deepEqual(s.rightOffset, [4, 5]);
  assert.equal(s.distance, 6);
  assert.equal(s.cohort, 7);
  assert.deepEqual([...s.inputs], [10, 11, 12, 13]);
  assert.deepEqual([...s.outputs], [14, 15, 16, 17]);
  assert.deepEqual(s.rule, f.slice(32, 112));
  assert.deepEqual(s.terms, f.slice(112, 152));
});

test('Single-thread probe reads the same jittered samples and mutated rule without a physics update', () => {
  const source = readFileSync(new URL('./shaders/entityUpdate.wgsl', import.meta.url), 'utf8');
  const probe = source.slice(source.indexOf('fn inspect_particle()'));
  assert.match(source, /@workgroup_size\(1\)\s*fn inspect_particle\(/);
  assert.equal(source.match(/sense\(index, e, config\)/g)?.length, 2);
  assert.match(probe, /tap_center\(slot, i, tap\)/);
  assert.match(probe, /y_reflect\(signals.zw\), y_reflect\(signals.xy\)/);
  assert.match(probe, /fourier_term\(c, i, reflected\)/);
  assert.doesNotMatch(probe, /deposit\(|reset\(|entities\[index\]\s*=/);
});
