import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeProject } from '../project/project.ts';
import { fromDocument } from '../config/persistence.ts';
import { MotionHistory, controller } from './motionTrace.ts';

const example = makeProject(fromDocument(JSON.parse(
  readFileSync(new URL('../../configs/Favorites/Sea Urchin.json', import.meta.url), 'utf8'))));
const data = controller(example);
function frame(ms: number, tick = ms) {
  return { ms, tick, phase: 0.412, leg: 4, route: 'ease-tour-G', planner: 'path24',
    coast: 0, current: data, goal: data, bodies: btoa('a'.repeat(64 * 12)) };
}

test('a motion mark includes at most six seconds before the tap and keeps goal changes', () => {
  const h = new MotionHistory();
  for (let i = 0; i < 60; i++) h.append(frame(200 * i));
  h.append({ ...frame(12000), leg: 5, goal: data + 'x' });
  const result = h.at(12010);
  assert.equal(result.frames.length, 30);
  assert.equal(result.frames[0]!.ago, 5810);
  assert.equal(result.frames.at(-1)!.ago, 10);
  assert.equal(result.goals.length, 2);
  assert.equal(result.frames.at(-1)!.goal, 1);
  assert.equal(h.at(11900).frames.at(-1)!.tick, 11800);
  assert.equal(h.at(18500).frames.length, 0);
  assert.ok(JSON.stringify(result).length < 55000);
  h.clear();
  assert.equal(h.at(12010).frames.length, 0);
  assert.equal(result.frames.length, 30);
});

test('resets and long display gaps split the motion history', () => {
  const h = new MotionHistory();
  h.append(frame(1000, 150));
  h.append(frame(1200, 161));
  h.append(frame(1400, 2));
  assert.equal(h.at(1440).frames.length, 1);
  h.append(frame(1600, 13));
  h.append(frame(3300, 45));
  assert.equal(h.at(3320).frames.length, 1);
});

test('controller packets contain the numeric motion rule, cohort and world, with no names', () => {
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  assert.equal(bytes.length, 100 * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 80; i++) assert.equal(view.getFloat32(i * 4, true), Math.fround(example.configs[0]!.rule[i]!));
  assert.equal(view.getFloat32(94 * 4, true), example.configs[0]!.cohorts);
  assert.equal(view.getFloat32(99 * 4, true), example.world.boundaryConditions);
  assert.equal(controller({ ...example, name: 'This should stay local' }), data);
});
