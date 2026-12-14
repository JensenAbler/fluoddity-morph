import { test } from 'node:test';
import assert from 'node:assert/strict';

import { heldCohortFade, releasesCohortFade } from './cohortFadeHold.ts';

test('while evolving the fade follows the mix', () => {
  assert.equal(heldCohortFade(0, true, 0.25), 0.75);
  assert.equal(heldCohortFade(0.9, true, 1), 0);
});

test('stopping keeps the last fade instead of snapping to pure cohort hues', () => {
  let fade = 0;
  fade = heldCohortFade(fade, true, 0.2); // mid-leg, mostly behaviour hues
  fade = heldCohortFade(fade, false, 0.2); // stopped
  assert.ok(Math.abs(fade - 0.8) < 1e-9);
  fade = heldCohortFade(fade, false, 0.2); // still stopped, many frames on
  assert.ok(Math.abs(fade - 0.8) < 1e-9);
});

test('only changing what the colours mean lets go of the hold', () => {
  const a = { colorByCohort: true, cohorts: 6 };
  assert.equal(releasesCohortFade(a, { colorByCohort: true, cohorts: 6 }), false);
  assert.equal(releasesCohortFade(a, { colorByCohort: false, cohorts: 6 }), true);
  assert.equal(releasesCohortFade(a, { colorByCohort: true, cohorts: 4 }), true);
});
