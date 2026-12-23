import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DEPTH, DEPTH_PRESETS, SOURCES, shuffleDepth, validMix } from './depth.ts';
import { SphereOrbit } from './sphere.ts';
import { packCamBrushUniforms, type CameraView } from './cameraUniforms.ts';
import { packFrameAssemblyUniforms, NO_OVERLAYS } from '../assembler/assemblerUniforms.ts';
import { DEFAULT_PREFERENCES } from '../prefs/preferences.ts';

test('a fresh sphere starts on one surface and keeps a mix ready for Show depth', () => {
  const s = new SphereOrbit();
  s.toggle('sphere');
  assert.equal(s.depth.bypass, true);
  assert.equal(s.depth.pack(false)[1], 0);
  assert.equal(s.depth.pack(false)[3], 0);
  s.depth.bypass = false;
  assert.ok(s.depth.pack(false)[1]! > 0);
  s.depth.bypass = true;
  s.depth.apply({ ...DEFAULT_DEPTH, amount: -40 });
  assert.equal(s.depth.bypass, false);
  assert.equal(s.depth.pack(false)[1], Math.fround(-.4));
});

test('every sphere depth preset uses native physics, with Torus and flat unchanged', () => {
  const s = new SphereOrbit();
  const view: CameraView = { canvasSize: [500, 820], windowSize: [380, 840], pan: [0,0], zoom: 1, sphere: s };
  const shell = () => new Float32Array(packFrameAssemblyUniforms(view, DEFAULT_PREFERENCES, true, NO_OVERLAYS))[7]!;
  s.toggle('sphere');
  assert.ok(s.spherical && !s.toroidal);
  assert.equal(shell(), 0);
  const brush = packCamBrushUniforms(view, 1);
  const ids = new Set<string>();
  for (const preset of DEPTH_PRESETS) {
    assert.ok(validMix(preset.mix), preset.label);
    assert.ok(!ids.has(preset.id));
    ids.add(preset.id);
    s.depth.apply(preset.mix);
    assert.equal(s.depth.pack(true).byteLength, 48);
    assert.equal(s.spherical, true);
    assert.deepEqual(packCamBrushUniforms(view, 1), brush);
  }
  s.depth.bypass = true;
  assert.ok(s.spherical && shell() === 0);
  s.toggle('torus');
  assert.ok(!s.spherical && shell() < 0);
  s.toggle('sphere');
  assert.ok(s.spherical);
  s.toggle('sphere');
  assert.equal(s.enabled, false);
});

test('opposite offsets, color phase, guided trails and reversible bypass are camera-only', () => {
  const s = new SphereOrbit();
  const d = s.depth;
  d.apply({ ...DEFAULT_DEPTH, second: -25 });
  const packed = d.pack(true);
  assert.equal(packed[1], Math.fround(0.30));
  assert.equal(packed[3], -0.25);
  assert.equal(packed[5], Math.fround(1/12));
  assert.equal(packed[11], 1);
  assert.equal(d.pack(false)[11], 0);
  d.bypass = true;
  assert.equal(d.pack(true)[1], 0);
  assert.equal(d.pack(true)[3], 0);
  d.bypass = false;
  assert.deepEqual(d.pack(true), packed);
  d.apply(DEPTH_PRESETS.find(p => p.id === 'surface')!.mix);
  assert.equal(d.pack(true)[1], 0);
  assert.equal(d.pack(true)[3], 0);
});

test('mix validation rejects out-of-range, malformed and non-finite settings', () => {
  for (const value of [null, {}, { a: SOURCES.length }, { b: -1 }, { curve: 6.3 },
    { amount: 76 }, { gain: Infinity }, { perspective: 0.5 }, { size: NaN }, { solid: 1 }]) {
    assert.ok(!validMix(value && Object.keys(value).length ? { ...DEFAULT_DEPTH, ...value } : value));
  }
  for (let i = 0; i < SOURCES.length; i++) {
    const shuffled = shuffleDepth(DEFAULT_DEPTH, () => (i + 0.5) / SOURCES.length);
    assert.ok(validMix(shuffled));
    assert.equal(shuffled.a, i);
    assert.notEqual(shuffled.a, shuffled.b);
    assert.notEqual(shuffled.second, 0);
  }
});
