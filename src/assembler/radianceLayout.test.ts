import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  cascadeInterval,
  cascadeSteps,
  clampQuality,
  radianceLayout,
  RADIANCE_QUALITY_MAX,
  RADIANCE_QUALITY_MIN,
} from './radianceLayout.ts';

test('bands tile the distance without gaps and grow by four', () => {
  for (let n = 0; n < 6; n++) {
    const [start, end] = cascadeInterval(n);
    const [nextStart, nextEnd] = cascadeInterval(n + 1);
    assert.equal(end, nextStart);
    assert.equal(nextEnd - nextStart, 4 * (end - start));
  }
  assert.equal(cascadeInterval(0)[0], 0);
});

test('the top band reaches across the scene diagonal', () => {
  for (const [w, h] of [[1920, 1080], [1170, 2532], [800, 800], [37, 5]] as const) {
    for (let q = RADIANCE_QUALITY_MIN; q <= RADIANCE_QUALITY_MAX; q++) {
      const layout = radianceLayout(w, h, q)!;
      assert.ok(cascadeInterval(layout.cascades - 1)[1] >= Math.hypot(layout.width, layout.height));
    }
  }
});

test('every cascade block holds a whole number of probes', () => {
  for (const [w, h] of [[1920, 1080], [1170, 2532], [641, 479]] as const) {
    for (let q = RADIANCE_QUALITY_MIN; q <= RADIANCE_QUALITY_MAX; q++) {
      const layout = radianceLayout(w, h, q)!;
      const top = 2 ** layout.cascades;
      assert.equal(layout.width % top, 0);
      assert.equal(layout.height % top, 0);
      assert.ok(layout.width / top >= 1 && layout.height / top >= 1);
    }
  }
});

test('the scene keeps the source aspect, within one top block', () => {
  const layout = radianceLayout(1170, 2532, 2)!;
  assert.equal(layout.height, 256);
  const top = 2 ** layout.cascades;
  assert.ok(Math.abs(layout.width - (1170 / 2532) * 256) <= top);
});

test('a frame with no area has no layout', () => {
  assert.equal(radianceLayout(0, 100, 2), null);
  assert.equal(radianceLayout(100, Number.NaN, 2), null);
});

test('quality clamps to the known steps', () => {
  assert.equal(clampQuality(0), RADIANCE_QUALITY_MIN);
  assert.equal(clampQuality(99), RADIANCE_QUALITY_MAX);
  assert.equal(clampQuality(Number.NaN), 2);
  assert.ok(cascadeSteps(0, 2) >= 1);
  assert.ok(cascadeSteps(6, 1) <= 6);
});
