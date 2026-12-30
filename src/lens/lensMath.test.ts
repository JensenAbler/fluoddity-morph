/**
 * LENS must say what the shader does. Numbers are checked against `think` (the
 * brain mirror sound.test.ts already pins to the shader), and every equation's
 * source lines are checked against the shader files themselves.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { think } from '../sound/brain.ts';
import {
  RULE_FLOATS, SOURCE, brain, diffusionWeight, gravityExpand, knobsFrom, localBehavior,
  mirrorSenses, scaledBehavior, terminalSpeed, trailHalfLife,
} from './lensMath.ts';

function dice(seed = 11): () => number {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
const roll = dice();
const rule = Float32Array.from({ length: RULE_FLOATS }, () => roll() * 4 - 2);
const near = (a: number, b: number, eps = 1e-4) => Math.abs(a - b) < eps;

test('the brain is think, neuron for neuron', () => {
  for (let k = 0; k < 20; k++) {
    const s = [roll() * 6 - 3, roll() * 6 - 3, roll() * 6 - 3, roll() * 6 - 3];
    const want = new Float32Array(4);
    think(rule, 0, s, want);
    const got = brain(rule, s);
    for (let d = 0; d < 4; d++) assert.ok(near(got[d]!, want[d]!), `lane ${d}: ${got[d]} vs ${want[d]}`);
  }
});

test('muting every neuron but one leaves exactly that one', () => {
  const s = [0.3, -1.2, 0.8, 0.1];
  let total = [0, 0, 0, 0];
  for (let i = 0; i < 10; i++) {
    const on = Array.from({ length: 10 }, (_, j) => j === i);
    const one = brain(rule, s, on);
    total = total.map((v, d) => v + one[d]!);
  }
  const all = brain(rule, s);
  for (let d = 0; d < 4; d++) assert.ok(near(total[d]!, all[d]!));
});

test('mirroring the senses mirrors the push: no handedness', () => {
  for (let k = 0; k < 20; k++) {
    const s = [roll() * 4 - 2, roll() * 4 - 2, roll() * 4 - 2, roll() * 4 - 2];
    const a = localBehavior(rule, s);
    const b = localBehavior(rule, mirrorSenses(s));
    assert.ok(near(b.force[0], a.force[0]) && near(b.force[1], -a.force[1]));
    assert.ok(near(b.strafe[0], a.strafe[0]) && near(b.strafe[1], -a.strafe[1]));
  }
  // Symmetric senses (left and right agree, mirrored) can only push straight.
  const straight = localBehavior(rule, [0.7, 0.4, 0.7, -0.4]);
  assert.ok(near(straight.force[1], 0) && near(straight.strafe[1], 0));
});

test('scaling follows the shader: axial forward, lateral sideways, /400 and /20', () => {
  const b = { force: [2, 3] as [number, number], strafe: [5, 7] as [number, number] };
  const out = scaledBehavior(b, { axial: 0.5, lateral: 2, globalMult: 4 });
  assert.ok(near(out.force[0], 2 * 0.5 * 4 / 400, 1e-12) && near(out.force[1], 3 * 2 * 4 / 400, 1e-12));
  assert.ok(near(out.strafe[0], 5 * 0.5 * 4 / 20, 1e-12) && near(out.strafe[1], 7 * 2 * 4 / 20, 1e-12));
});

test('the small curves', () => {
  assert.equal(gravityExpand(0.04), 0);
  assert.equal(gravityExpand(1), 0.5);
  assert.equal(gravityExpand(-1), -0.5);
  assert.ok(near(gravityExpand(0.75), 0.05));
  assert.ok(near(diffusionWeight(1), 1));
  assert.ok(diffusionWeight(0.2) > diffusionWeight(0.8));
  assert.ok(near(trailHalfLife(0.5), 1));
  assert.ok(near(terminalSpeed(1, 0.5), 2));
});

test('knobs read a saved favorite', () => {
  const doc = JSON.parse(readFileSync(new URL('../../configs/Favorites/Webbed.json', import.meta.url), 'utf8'));
  const k = knobsFrom(doc.configs[0], doc.world);
  assert.ok(near(k.gain, 3.561));
  assert.ok(near(k.drag, 0.504));
  assert.equal(k.cohorts, 16);
  assert.ok(near(k.persistence, 0.938));
  assert.equal(doc.configs[0].rule.length, RULE_FLOATS);
});

test('every equation on the page is still in the shader, verbatim', () => {
  const files: Record<string, string> = {
    'entityUpdate.wgsl': readFileSync(new URL('../particleSystem/shaders/entityUpdate.wgsl', import.meta.url), 'utf8'),
    'canvas.wgsl': readFileSync(new URL('../particleSystem/shaders/canvas.wgsl', import.meta.url), 'utf8'),
  };
  for (const [name, src] of Object.entries(SOURCE)) {
    for (const line of src.lines) {
      assert.ok(files[src.file]!.includes(line), `${name}: "${line}" is no longer in ${src.file}; update LENS`);
    }
  }
});
