import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CameraState } from './cameraState.ts';
import { GLOBE_RADIUS, SphereOrbit } from './sphere.ts';
import { packCameraViewUniforms, packCamBrushUniforms, type CameraView } from './cameraUniforms.ts';
import { NO_OVERLAYS, packFrameAssemblyUniforms } from '../assembler/assemblerUniforms.ts';
import { DEFAULT_PREFERENCES } from '../prefs/preferences.ts';

test('globe camera is independent and never changes the saved flat view', () => {
  const state = new CameraState({ pan: [0.21, -0.45], zoom: 2.5 });
  const globe = state.sphere;
  assert.equal(globe.enabled, false);
  globe.advance(2);
  assert.equal(globe.yaw, 0);
  globe.enabled = true;
  globe.advance(1);
  assert.equal(globe.yaw, 0);
  assert.equal(globe.spinning, false);
  globe.flick(1, 0, 400);
  globe.advance(1);
  assert.ok(globe.yaw > 0);
  globe.held = true;
  const frozen = globe.yaw;
  globe.advance(1);
  assert.equal(globe.yaw, frozen);
  globe.held = false;
  globe.turn(1, 4);
  assert.equal(globe.pitch, Math.PI / 2);
  globe.advance(1);
  assert.equal(globe.yaw, frozen + 1);
  globe.magnify(1000);
  assert.equal(globe.zoom, 6);
  globe.magnify(0.00001);
  assert.equal(globe.zoom, 0.35);
  state.reset();
  assert.equal(globe.zoom, 1);
  assert.equal(globe.spinning, false);
  assert.equal(globe.yaw, 0);
  assert.deepEqual(state.pan, [0.21, -0.45]);
  assert.equal(state.zoom, 2.5);
});

test('a flick coasts in both directions and settles independently of frame rate', () => {
  const arcs = [30, 60, 120].map(fps => {
    const s = new SphereOrbit();
    s.toggle('sphere');
    s.flick(-2, .7, 550);
    s.advance(1 / fps);
    const start = s.yaw;
    assert.ok(start < 0 && s.pitch > .18);
    for (let i = 1; i < fps; ++i) s.advance(1 / fps);
    const yaw = s.yaw;
    assert.ok(yaw < start);
    s.advance(1 / fps);
    assert.ok(Math.abs(s.yaw - yaw) < Math.abs(start));
    s.advance(6);
    assert.equal(s.spinning, false);
    const last = s.yaw;
    s.advance(2);
    assert.equal(s.yaw, last);
    return yaw;
  });
  assert.ok(Math.max(...arcs) - Math.min(...arcs) < 1e-10);
});

test('a fast flick settles into the original 52-second orbit in either direction', () => {
  for (const fps of [30, 60, 120]) {
    for (const direction of [-1, 1]) {
      const s = new SphereOrbit();
      s.toggle('sphere');
      s.flick(direction * 4, .45, 900);
      // Tuning the threshold affects the next release, never the current arc.
      s.orbitThreshold = 1200;
      let previous = Infinity;
      for (let frame = 0; frame < 6 * fps; frame++) {
        const before = s.yaw;
        s.advance(1 / fps);
        const rate = (s.yaw - before) * fps * direction;
        assert.ok(rate <= previous + 1e-9 && rate >= Math.PI / 26 - 1e-9);
        previous = rate;
      }
      assert.ok(s.spinning);
      const initial = s.yaw, pitch = s.pitch;
      s.advance(1);
      assert.ok(Math.abs(s.yaw - initial - direction * Math.PI / 26) < 1e-9);
      assert.equal(s.pitch, pitch);
      s.advance(51);
      assert.ok(Math.abs(s.yaw - initial) < 1e-9);
      s.flick(direction * 4, .45, 900);
      s.advance(7);
      assert.ok(!s.spinning);
    }
  }
});

test('threshold is strict and a vertical release settles into a horizontal orbit', () => {
  const s = new SphereOrbit();
  s.toggle('sphere');
  for (const speed of [699, 700, 701]) {
    s.flick(0, 3, speed);
    s.advance(7);
    assert.equal(s.spinning, speed > 700);
    const yaw = s.yaw;
    s.advance(1);
    assert.ok(Math.abs(s.yaw - yaw - (speed > 700 ? Math.PI / 26 : 0)) < 1e-9);
  }
  s.turn(.03, 0);
  assert.equal(s.spinning, false);
});

test('poles limit tilt, a manual drag takes over, and torus keeps its separate spin', () => {
  const s = new SphereOrbit();
  s.toggle('sphere');
  s.flick(5, 100, 1800);
  s.advance(1);
  assert.equal(s.pitch, Math.PI / 2);
  assert.ok(s.yaw > 0 && s.yaw < 1);
  s.turn(0, -.1);
  assert.equal(s.spinning, false);
  s.flick(1, 0, 400);
  s.toggle('sphere');
  s.toggle('sphere');
  assert.equal(s.spinning, false);
  s.toggle('torus');
  s.advance(1);
  assert.equal(s.yaw, Math.PI / 26);
  s.toggle('sphere');
  assert.equal(s.spinning, false);
});

test('native trail map, display and capture use one projection block', () => {
  const sphere = new SphereOrbit();
  const v: CameraView = {trailMap:true, canvasSize:[512,1024], windowSize:[900,520], pan:[1,-1], zoom:2, sphere};
  const pose = (b: ArrayBuffer): number[] => Array.from(new Float32Array(b,16,4));
  const flat = [1,-1,2,0];
  assert.deepEqual(pose(packCameraViewUniforms(v)), flat);
  sphere.toggle('sphere');
  sphere.turn(1.2, -0.32);
  sphere.magnify(1.4);
  const expected = [Math.sin(sphere.yaw),Math.cos(sphere.yaw),Math.sin(sphere.pitch),1.4*GLOBE_RADIUS].map(Math.fround);
  assert.deepEqual(pose(packCameraViewUniforms(v)),expected);
  assert.deepEqual(pose(packCamBrushUniforms(v,0)),expected);
  assert.deepEqual(pose(packFrameAssemblyUniforms(v,DEFAULT_PREFERENCES,true,NO_OVERLAYS)),expected);
  assert.deepEqual(pose(packFrameAssemblyUniforms(v,DEFAULT_PREFERENCES,false,{
    ...NO_OVERLAYS, capture:{scale:[0.7,0.8],offset:[0.15,0.1]},
  })),expected);
  sphere.enabled = false;
  assert.deepEqual(pose(packCamBrushUniforms(v,0)),flat);
});

test('sphere lift follows the rendering mode on screen and in cropped captures', () => {
  const sphere = new SphereOrbit();
  const view: CameraView = {
    canvasSize: [512, 512], windowSize: [390, 844], pan: [0, 0], zoom: 1, sphere,
  };
  const prefs = { ...DEFAULT_PREFERENCES, brightness: 0.75 };
  const check = (lift: number, trailMap = false) => {
    for (const capture of [null, { scale: [0.8, 0.6], offset: [0.1, 0.2] } as const]) {
      const data = new Float32Array(packFrameAssemblyUniforms(
        { ...view, trailMap }, prefs, capture === null, { ...NO_OVERLAYS, capture },
      ));
      assert.equal(data[9], 0.75);
      assert.equal(data[32], Math.fround(lift));
    }
  };
  check(0);
  sphere.toggle('sphere');
  check(0.85);
  sphere.depth.mix.solid = true;
  check(0.45);
  check(0.3, true);
  sphere.toggle('torus');
  check(0);
  check(0, true);
  assert.equal(prefs.brightness, 0.75);
});

test('editing depth and viewing trails never leave native physics', () => {
  const state = new CameraState({ mode: 'trail' });
  state.sphere.toggle('torus');
  state.showSphereDepth();
  assert.ok(state.sphere.spherical && state.sphere.depth.open);
  assert.equal(state.usesTrailMap(), false);
  state.sphere.turn(1, 0);
  state.toggleMode();
  assert.ok(state.sphere.spherical && state.usesTrailMap());
  assert.equal(state.usesTrailMap(true), false);
  state.showSphereDepth();
  assert.equal(state.usesTrailMap(), false);
  assert.equal(state.sphere.yaw, 1);
});

test('surface switch changes the physics selector and keeps all camera passes in sync', () => {
  const state = new CameraState({ pan: [-0.15, 0.4], zoom: 1.2 });
  const sphere = state.sphere;
  const view: CameraView = {
    canvasSize: [1024, 1024], windowSize: [390, 844],
    pan: state.pan, zoom: state.zoom, sphere,
  };
  const radius = (b: ArrayBuffer) => new Float32Array(b)[7];
  const check = (sign: number) => {
    assert.equal(sphere.spherical, sign > 0);
    assert.equal(sphere.toroidal, sign < 0);
    const expected = Math.fround(sign * GLOBE_RADIUS);
    assert.equal(radius(packCameraViewUniforms(view)), expected);
    assert.equal(radius(packCamBrushUniforms(view, 0)), expected);
    assert.equal(radius(packFrameAssemblyUniforms(view, DEFAULT_PREFERENCES, true, NO_OVERLAYS)), sign > 0 ? 0 : expected);
  };
  check(0);
  sphere.toggle('torus');
  check(-1);
  const tilt = sphere.pitch;
  sphere.turn(1, 0.5);
  state.reset();
  assert.equal(sphere.pitch, tilt);
  check(-1);
  sphere.toggle('sphere');
  check(1);
  sphere.toggle('sphere');
  check(0);
  assert.deepEqual(state.pan, [-0.15, 0.4]);
  assert.equal(state.zoom, 1.2);
});
