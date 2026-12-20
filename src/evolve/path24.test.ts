import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromDocument } from '../config/persistence.ts';
import { makeProject, type Project } from '../project/project.ts';
import { Evolver } from './evolve.ts';
import { planPath23 } from './path23.js';
import { planPath24 } from './path24.js';

const file = './motionWindow.js';
const { response } = await import(file);
const preset = (name: string) => makeProject(fromDocument(JSON.parse(
  readFileSync(new URL('../../configs/' + name + '.json', import.meta.url), 'utf8'))));

function measure(p: Project) {
  const c = p.configs[0]!;
  const [drive, slide, signal] = response(c);
  return {
    drive,
    travel: slide + drive / Math.max(0.12, 1 - c.drag),
    hue: c.colorOffset + c.colorSensitivity * signal,
  };
}

test('the two repeated-stop routes keep forward drive inside the leg and preserve the saved states and hue', () => {
  const arc = preset('Jensen/Arc_Child'), stars = preset('Archive/Stars2'), medusa = preset('Archive/Medusa4');
  for (const [a, b] of [[arc, stars], [stars, medusa]] as const) {
    const before = JSON.stringify([a, b]);
    const reference = planPath23(a, b)!;
    const path = planPath24(a, b)!;
    assert.equal(path.at(0), a);
    assert.equal(path.at(1), b);
    let dips = 0;
    for (let i = 1; i < 750; ++i) {
      const t = i / 750;
      const old = measure(reference.at(t)), now = measure(path.at(t));
      const delta = old.hue - now.hue;
      assert.ok(Math.abs(delta - Math.round(delta)) < 1e-8);
      assert.ok(Number.isFinite(now.travel));
      if (t > 0.15 && t < 0.85) {
        if (old.drive < 0) dips++;
        assert.ok(now.drive > 0, 'interior drive at ' + t);
      }
    }
    assert.ok(dips > 0);
    assert.equal(JSON.stringify([a, b]), before);
  }
});

test('opposing saves can reverse, with more time to make the turn', () => {
  const a = preset('Favorites/Sea Urchin'), b = preset('Favorites/Lantern Tide');
  const timing = (route: NonNullable<ReturnType<typeof planPath24>>) => {
    let span = 0;
    for (let i = 150; i < 600; i++) {
      if (Math.abs(measure(route.at(i / 1500)).travel) < 0.25) span++;
    }
    return span;
  };
  assert.ok(measure(a).travel * measure(b).travel < 0);
  assert.ok(timing(planPath24(a, b)!) > timing(planPath23(a, b)!));
});

test('preserve the phase and color changes on paths without a common braking event', () => {
  const saves = ['Archive/Ecosystem2', 'Favorites/Star Wave', 'Archive/Crystal3', 'Favorites/Sea Urchin'].map(preset);
  for (let i = 1; i < saves.length; ++i) {
    const a = saves[i - 1]!, b = saves[i]!;
    const reference = planPath23(a, b)!, current = planPath24(a, b)!;
    for (let j = 0; j <= 72; ++j) assert.deepEqual(current.at(j / 72), reference.at(j / 72));
  }
});

test('studio offers Path 24 and switching versions preserves the current rule', () => {
  const a = preset('Favorites/Sea Urchin'), b = preset('Favorites/Lantern Tide');
  const ev = new Evolver(() => 0.43);
  ev.settings.motion = 'path24';
  ev.setPool([{ name: 'destination', project: b, likes: 1 }]);
  assert.ok(ev.start(a));
  const frame = ev.step(ev.settings.strideSeconds * 0.26)!;
  assert.equal(ev.debug().planner, 'path24');
  assert.deepEqual(frame.configs[0]!.rule, planPath24(a, b)!.at(0.26).configs[0]!.rule);
  for (const motion of ['path23', 'tour22', 'classic', 'path24'] as const) {
    ev.settings.motion = motion;
    const switched = ev.step(0)!;
    assert.deepEqual(switched.configs[0]!.rule, frame.configs[0]!.rule);
    assert.equal(ev.debug().planner, motion);
  }
  assert.equal(planPath24(a, a)!.code, 'hold');
  const invalid = makeProject({ ...b, configs: [{ ...b.configs[0]!, sensorGain: 1e40 }] });
  assert.equal(planPath24(a, invalid), null);
});
