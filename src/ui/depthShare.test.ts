import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDepthCode } from '../telemetry/sphereDepth.ts';
import { depthShareUrl, parseSharedSpeed } from './depthShare.ts';

test('a shared depth link carries the displayed mix and live rate without other URL state', () => {
  const page = new URL('https://example.org/app/?ui&bus&depth=latest&speed=4#private');
  const code = 'v1,0,1,30,0,0.8,30,2,1,1,0.27,0,0';
  const { mix } = parseDepthCode(code)!;
  for (const oldProjection of [0, 1, 2]) {
    const replay = parseDepthCode(`v1,0,1,30,0,0.8,30,2,${oldProjection},1,0.27,0,0`);
    assert.deepEqual(replay, { mix, bypass: false });
    assert.ok(!('chart' in replay!.mix));
  }
  assert.equal(parseDepthCode('v1,0,1,30,0,0.8,30,2,3,1,0.27,0,0'), null);
  const link = depthShareUrl(page, mix, false, 1);
  assert.equal(link, 'https://example.org/app/?sphere&depth=' + code + '&nocamera&speed=1');
  for (const speed of [1, 5, 60]) {
    const { searchParams } = new URL(depthShareUrl(page, mix, true, speed));
    assert.deepEqual(parseDepthCode(searchParams.get('depth')), { mix, bypass: true });
    assert.equal(parseSharedSpeed(searchParams.get('speed')), speed);
  }
});

test('legacy links and invalid speeds leave the current rate alone', () => {
  for (const value of [null, '', '0', '-1', '1.2', '2x', ' 5', '9e0', 'NaN', '61', '999999']) {
    assert.equal(parseSharedSpeed(value), null);
  }
});
