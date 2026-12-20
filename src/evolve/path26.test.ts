import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromDocument } from '../config/persistence.ts';
import { makeProject, type Project } from '../project/project.ts';
import { IC } from '../particleSystem/config.ts';
import { Evolver } from './evolve.ts';
import { planPath25, passingTarget } from './path25.js';
import { planPath26, target26 } from './path26.js';

const network = './path26.js', old = './path25Weights.js';
const physics = './motionWindow.js', cohorts = './cohort26.js';
const { model } = await import(network);
const { default: base } = await import(old);
const { response } = await import(physics);
const { twist, member } = await import(cohorts);
const preset = (name: string) => makeProject(fromDocument(JSON.parse(
  readFileSync(new URL('../../configs/' + name + '.json', import.meta.url), 'utf8'))));
const seed = preset('Jensen/Etheric').configs[0]!.mutationSeed;
const play = (p: Project, q: Project, motion: 'path' | 'path25' = 'path') => {
  const ev = new Evolver(() => .42);
  assert.equal(ev.settings.motion, 'path');
  ev.settings.motion = motion;
  ev.settings.strideSeconds = 20;
  ev.setPool([{ name: 'target', project: q, likes: 1 }]);
  assert.ok(ev.start(p));
  return ev;
};

test('Path 26 adds one readout on the same hidden neurons and keeps ordinary handoffs intact', () => {
  assert.equal(model.hidden, base.hidden);
  assert.deepEqual(model.output.slice(0,7), base.output);
  assert.equal(model.output.length, 8);
  assert.equal(model.output[7].length, base.hidden.length + 1);
  for (const [x,y] of [['Favorites/Starburst','Favorites/Hidden Sea'],
    ['Jensen/Piss','Favorites/Saffron Coral']] as const) {
    const p = preset(x), q = preset(y);
    const before = planPath25(passingTarget(p), passingTarget(q))!;
    const after = planPath26(target26(p,seed), target26(q,seed))!;
    for (let i=0; i<=54; i++) assert.deepEqual(after.at(i/54), before.at(i/54));
  }
});

test('stable shader seeds and nine distinct cohorts survive both high-mutation approaches', () => {
  const delta = twist(seed,8);
  const reference = [-.34721041,.01297128,-.3002691,-.48939011,.6730969,-.25191569,-.05342138,.84264982];
  reference.forEach((v,i) => assert.ok(Math.abs(delta[i]-v)<1e-6));
  const goal = preset('Jensen/Cooperation'), snapshot = JSON.stringify(goal);
  const next = target26(goal,seed);
  const amount = next.configs[0]!.mutationScale;
  assert.ok(amount > .1 && amount < goal.configs[0]!.mutationScale);
  assert.deepEqual(target26({...goal,name:'other'},seed).configs, next.configs);
  for (const name of ['Archive/Buttons','Jensen/Cooperation 2']) {
    const start = target26(preset(name),seed);
    const ev = play(makeProject({...start,configs:[{...start.configs[0]!,mutationSeed:seed}]}), goal);
    const groups = Array.from({length:9},(_,i) => twist(seed,i));
    for (let i=0; i<100; i++) {
      const c = ev.step(.2)!.configs[0]!;
      assert.equal(ev.debug().planner,'path26');
      assert.equal(c.cohorts,9);
      for (const g of groups) assert.ok(response(member(c,g,c.mutationScale))[0]>0);
    }
    assert.ok(Math.abs(ev.current()!.configs[0]!.mutationScale-amount)<1e-6);
    assert.ok(Math.abs(ev.step(.001)!.configs[0]!.mutationScale-amount)<1e-6);
  }
  assert.equal(JSON.stringify(goal),snapshot);
});

test('a saturated projection gets positive drive before departing Lily Pad', () => {
  const lily = preset('Favorites/Lily Pad');
  assert.ok(response(passingTarget(lily).configs[0])[0]<0);
  const next = target26(lily,seed);
  assert.ok(response(next.configs[0])[0]>.06);
  const path = planPath26(next,target26(preset('Archive/Medley4'),seed))!;
  for (let i=0; i<=100; i++) assert.ok(response(path.at(i/1000).configs[0])[0]>0);
});

test('one center fence eases in over five seconds, holds across legs and releases at once', () => {
  const p = preset('Favorites/Starburst');
  const layout = (n: number, on: boolean) => makeProject({...p,configs:[{
    ...p.configs[0]!, cohorts:n, initialConditions:IC.GRID, cohortFences:on,
  }]});
  const circle = layout(1,true), free = layout(1,false);
  const ev = play(free,circle);
  assert.equal(ev.step(9)!.configs[0]!.cohortFences,false);
  assert.equal(ev.pathCircle,0);
  assert.equal(ev.step(1)!.configs[0]!.cohortFences,true);
  assert.equal(ev.pathCircle,2);
  const radii = Array.from({length:5},()=>{ev.step(1); return ev.pathCircle;});
  assert.ok(radii.every((r,i)=>r < (radii[i-1]??2)));
  assert.ok(radii[3]!-radii[4]! < radii[1]!-radii[2]!);
  assert.equal(ev.pathCircle,1);
  ev.setPool([{name:'out',project:free,likes:1}]);
  ev.step(6);
  assert.equal(ev.pathCircle,1);
  assert.equal(ev.step(10)!.configs[0]!.cohortFences,false);
  assert.equal(ev.pathCircle,0);
  for (const count of [16,36]) {
    const grid = layout(count,true);
    const path = play(free,grid);
    const c = path.step(12)!.configs[0]!;
    assert.equal(c.cohorts,count);
    assert.equal(c.cohortFences,false);
    assert.equal(path.pathCircle,0);
    assert.equal(play(free,grid,'path25').step(12)!.configs[0]!.cohortFences,true);
    assert.equal(grid.configs[0]!.cohortFences,true);
  }
});
