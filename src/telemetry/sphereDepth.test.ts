import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SphereOrbit } from '../camera/sphere.ts';
import { DEPTH_PRESETS, shuffleDepth } from '../camera/depth.ts';
import { DepthLog, parseDepthCode, sphereView } from './sphereDepth.ts';

test('depth codes reproduce the parameters and bypass state, including custom mixes', () => {
  const orbit = new SphereOrbit();
  orbit.toggle('sphere');
  for (const entry of DEPTH_PRESETS) {
    for (const mix of [entry.mix, shuffleDepth(entry.mix)]) {
      orbit.depth.apply(mix);
      for (const bypass of [false, true]) {
        orbit.depth.bypass = bypass;
        const result = sphereView(orbit).depth!;
        assert.deepEqual(parseDepthCode(result.code), { mix, bypass });
        assert.ok(result.sourceA && result.sourceB && result.projection && result.response);
      }
    }
  }
  for (const v of [null,'','latest','v1,1','v1,0,1,22,0,1,30,0,0,1,0.27,0,2',
    'v1,0,1,22,0,1,30,0,0,1,0.27,0,0,7','v1,200,1,22,0,1,30,0,0,1,0.27,0,0',
    'v1,0,1,22,0,1,30,0,0,1,NaN,0,0']) assert.equal(parseDepthCode(v),null);
});

test('log every shuffle, commit one slider change, preserve the values at capture time', () => {
  const orbit = new SphereOrbit();
  let hide = () => {};
  const rows: Array<{ action: string; view: ReturnType<typeof sphereView>; immediate: boolean }> = [];
  const log = new DepthLog({
    onHide(fn) { hide = fn; },
    event(name, detail, immediate) {
      assert.equal(name, 'sphereDepth');
      rows.push({ ...detail, immediate } as (typeof rows)[number]);
    },
  }, () => orbit, () => ({name: 'Evolving'}));
  log.observe();
  orbit.toggle('sphere');
  log.observe();
  log.observe();
  orbit.depth.apply(shuffleDepth(orbit.depth.mix, () => 0.1));
  const first = { ...orbit.depth.mix };
  log.record('shuffle');
  orbit.depth.apply(shuffleDepth(orbit.depth.mix, () => 0.9));
  const second = { ...orbit.depth.mix };
  log.record('shuffle');
  for (const x of [11,15,34]) { orbit.depth.mix.amount = x; log.slide('amount'); }
  hide();
  log.endSlide();
  orbit.depth.bypass = true;
  log.record('compare');
  orbit.toggle('sphere');
  log.observe();
  assert.deepEqual(rows.map(r => r.action), ['enter','shuffle','shuffle','edit','compare','leave']);
  assert.ok(rows[1]!.immediate && rows[2]!.immediate);
  assert.deepEqual(rows[1]!.view.depth!.mix, first);
  assert.deepEqual(rows[2]!.view.depth!.mix, second);
  assert.equal(rows[3]!.view.depth!.mix.amount,34);
  assert.equal(rows[3]!.view.depth!.bypass,false);
  assert.equal(rows[4]!.view.depth!.bypass,true);
  assert.equal(rows[4]!.view.depth!.projection,'Native sphere');
  assert.equal(rows[5]!.view.surface,'flat');
  assert.equal(rows[5]!.view.depth,undefined);
});

test('only declared active settings leave the device', () => {
  const orbit = new SphereOrbit();
  orbit.toggle('sphere');
  Object.assign(orbit.depth.mix, { name: 'not public', extra: 'not public' });
  assert.ok(!JSON.stringify(sphereView(orbit)).includes('not public'));
  orbit.toggle('torus');
  assert.equal(sphereView(orbit).depth,undefined);
  orbit.toggle('torus');
  assert.deepEqual(sphereView(orbit), { surface:'flat' });
});
