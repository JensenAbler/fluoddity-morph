import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraState } from './camera/cameraState.ts';
import { normalAt, sphereStep, type Scene, type Reading } from './inspectLens.ts';
import { blendReading } from './inspectMotion.ts';
import { worldToUv } from './particleSystem/coords.ts';

function scene(): Scene {
  return { state: new CameraState(), canvas: [1024, 1024], viewport: [390, 844], trail: false, wrap: false };
}
function sample(frame: number, changes: Partial<Reading> = {}): Reading {
  return {
    index: 12, frame, slot: 0, cohort: 2, pos: [0, 0], vel: [1, 0], size: .003,
    normal: [0, 0, 1], color: [.5, .6], leftOffset: [0, -.02], rightOffset: [0, .02],
    angle: Math.PI / 2, distance: .02, inputs: new Float32Array(4).fill(frame),
    rule: new Float32Array(80), terms: new Float32Array(40).fill(frame * 2),
    outputs: new Float32Array(4).fill(frame * 3), ...changes,
  };
}
function near(x: number, y: number, tol = 1e-6) {
  assert.ok(Math.abs(x - y) < tol, x + ' != ' + y);
}

test('Every display frame advances the pose and activation levels between two fixed ticks', () => {
  const s = scene(), a = sample(1), b = sample(2, { pos: [.05, .01] });
  for (let i = 0; i <= 30; ++i) {
    const t = i / 30, p = blendReading(a, b, t, s);
    near(p.pos[0], .05 * t);
    near(p.pos[1], .01 * t);
    near(p.inputs[3]!, 1 + t);
    near(p.terms[39]!, 2 * (1 + t));
    near(p.outputs[0]!, 3 * (1 + t));
  }
  assert.equal(a.inputs[3], 1);
  assert.equal(b.terms[39], 4);
});

test('Readings never blend across a new target, reset or missing tick', () => {
  const s = scene(), b = sample(3);
  for (const prev of [null, sample(1), sample(4), sample(2, { index: 1 }),
    sample(2, { cohort: 3 }), sample(2, { guided: true }), sample(2, { slot: 2 })]) {
    assert.equal(blendReading(prev, b, .35, s), b);
  }
});

test('Wrapped worlds and the torus take the short route using the world aspect ratio', () => {
  const s = scene();
  s.canvas = [800, 200];
  const a = sample(1, { pos: [1.98, -.49] }), b = sample(2, { pos: [-1.98, .49] });
  near(blendReading(a, b, .5, s).pos[0], 0);
  for (const torus of [false, true]) {
    s.wrap = !torus;
    if (torus) s.state.sphere.toggle('torus');
    const r = blendReading(a, b, .5, s);
    near(Math.abs(r.pos[0]), 2);
    near(Math.abs(r.pos[1]), .5);
  }
});

test('Physical headings, sensor angles and signed sensor distances interpolate independently', () => {
  const s = scene();
  const a = sample(1, { vel: [-1, .01], angle: Math.PI - .1 });
  const b = sample(2, { vel: [-1, -.01], angle: -Math.PI + .1, distance: -.02 });
  const p = blendReading(a, b, .5, s);
  near(p.vel[0], -Math.hypot(1, .01));
  near(p.vel[1], 0);
  near(Math.abs(p.angle), Math.PI);
  near(p.distance, 0);
  near(Math.hypot(...p.leftOffset), 0);
  for (const guided of [false, true]) {
    const r = blendReading(sample(1, { guided }), sample(2, { guided }), .5, s);
    near(r.leftOffset[1], guided ? .02 : -.02);
    near(r.rightOffset[1], -r.leftOffset[1]);
  }
});

test('The sphere blends normals through a chart fold and transports the heading to the same tangent plane', () => {
  const s = scene();
  s.state.sphere.toggle('sphere');
  const a = sample(1, { pos: [.99, .6] }), b = sample(2, { pos: [.99, -.6], vel: [-1, 0] });
  const p = blendReading(a, b, .5, s);
  near(p.pos[0], 1);
  const n = normalAt(worldToUv(p.pos, s.canvas));
  near(n[0], p.normal[0]);
  near(n[1], p.normal[1]);
  near(n[2], p.normal[2]);
  near(Math.hypot(...p.vel), 1);
  near(Math.hypot(...sphereStep(p.normal, p.leftOffset)), 1);
  // The same tangent vector at two nearby points has consistent global direction.
  const cornerA = sample(1, { pos: [1, .999], vel: [1, 0] });
  const cornerB = sample(2, { pos: [.999, 1], vel: [-1, 0] });
  const corner = blendReading(cornerA, cornerB, .5, s);
  const tip = sphereStep(corner.normal, [corner.vel[0] * .001, corner.vel[1] * .001]);
  assert.ok(tip[0] < corner.normal[0] - .0017);
  near(tip[1], corner.normal[1]);
});

test('Picking midway through a paused step anchors the new marker at its displayed pose',()=>{
  const s=scene(), b=sample(8,{pos:[.08,.4]});
  const pose=sample(7,{pos:[.04,.2]});
  const p=blendReading(null,b,.25,s,pose);
  near(p.pos[0],.05);
  near(p.pos[1],.25);
  assert.deepEqual(p.inputs,b.inputs);
  assert.deepEqual(p.outputs,b.outputs);
});
