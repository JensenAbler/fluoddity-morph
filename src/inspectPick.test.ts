import assert from 'node:assert/strict';
import test from 'node:test';
import { CameraState } from './camera/cameraState.ts';
import { nearestInspectHit, packInspectTap } from './inspectPick.ts';
import type { Scene } from './inspectLens.ts';

test('Tap coordinates use CSS pixels and the projection actually drawn', () => {
  const scene: Scene = { state: new CameraState(), viewport: [390, 844], canvas: [112, 112], wrap: true, trail: false };
  const tap = () => packInspectTap(600000, scene, [97.5, 633], 18);
  const params = tap();
  assert.equal(params.byteLength, 192);
  assert.equal(params[0], 600000);
  assert.deepEqual([...params.slice(1, 7)], [0, 390, 844, -.5, -.5, 324]);
  scene.state.sphere.toggle('sphere');
  assert.equal(tap()[1], 1);
  scene.trail = true;
  assert.equal(tap()[1], 0);
  scene.trail = false;
  scene.state.sphere.toggle('torus');
  assert.equal(tap()[1], 0);
});

test('Nearest tap reduction preserves full particle IDs, misses and subpixel distances', () => {
  const pairs = new Uint32Array(8).fill(0xffffffff);
  assert.equal(nearestInspectHit(pairs), null);
  assert.equal(nearestInspectHit(new Uint32Array(4)), null);
  const scores = new Float32Array(pairs.buffer);
  scores[0] = 4.0002; pairs[1] = 0;
  scores[6] = 4.0001; pairs[7] = 1242345;
  assert.equal(nearestInspectHit(pairs), 1242345);
  scores[2] = scores[6]!; pairs[3] = 91700;
  assert.equal(nearestInspectHit(pairs), 91700);
  // Solid spheres only. A nearer opaque sprite covers the back dot.
  scores[2] = 3; scores[6] = 1;
  assert.equal(nearestInspectHit(pairs), 1242345);
  scores[0] = .3;
  assert.equal(nearestInspectHit(pairs), 0);
});
