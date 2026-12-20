import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromDocument } from '../config/persistence.ts';
import { makeProject, type Project } from '../project/project.ts';
import { Evolver } from './evolve.ts';
import { planPath25, passingTarget } from './path25.js';

const motion = './motionWindow.js', network = './motion25.js', model = './path25Weights.js';
const { response } = await import(motion);
const { encode, forward, interval } = await import(network);
const { default: weights } = await import(model);
const preset = (name: string) => makeProject(fromDocument(JSON.parse(
  readFileSync(new URL('../../configs/' + name + '.json', import.meta.url), 'utf8'))));
const a = preset('Favorites/Sea Urchin'), b = preset('Favorites/Lantern Tide');
const hue = (p: Project) => {
  const c = p.configs[0]!;
  return c.colorOffset + c.colorSensitivity * response(c)[2];
};
const arc = (x: number) => x - Math.round(x);

test('one fitted window model evaluates both movement and preference without preset identities', () => {
  const x = encode({ ...a.configs[0], ...a.world });
  const y = encode({ ...b.configs[0], ...b.world });
  const delta = interval(x,y);
  assert.equal(delta.length, 73);
  assert.notDeepEqual(interval(x,x), interval(y,x));
  assert.equal(weights.hidden[0].length, delta.length+1);
  const prediction = forward(weights, delta);
  assert.equal(prediction.y.length, 7);
  for (const v of prediction.y) assert.ok(v>=0 && v<=1);
  assert.equal(planPath25(a,b)?.code,planPath25({...a,name:'renamed'},b)?.code);
});

test('bounded route, exact planned endpoints, steady neutral hue, immutable favorites', () => {
  const initial = JSON.stringify([a,b]);
  const goal = passingTarget(b);
  const route = planPath25(a,goal)!;
  assert.equal(route.at(0), a);
  assert.equal(route.at(1), goal);
  const start = hue(a), d = arc(hue(b)-start);
  for (let j=1;j<1500;j++) {
    const t=j/1500, p=route.at(t);
    assert.ok(p.configs[0]!.rule.every(Number.isFinite));
    assert.ok(Math.abs(arc(hue(p)-start-d*t*t*(3-2*t)))<1e-7);
  }
  assert.equal(JSON.stringify([a,b]), initial);
  assert.equal(planPath25(a,a)?.code,'hold');
  assert.equal(planPath25(a,{...b,configs:[{...b.configs[0]!,sensorGain:1e40}]}),null);
});

test('a braking target can be crossed without fading the entire field or editing the save', () => {
  const rule = Array(80).fill(0);
  rule[4]=-1; rule[7]=.5;
  const brake = makeProject({...b,configs:[{...b.configs[0]!,rule,globalForceMult:.25,
    axialForce:1,strafePower:.3,drag:.5}]});
  const revised=passingTarget(brake);
  assert.ok(response(brake.configs[0])[0]<0);
  assert.ok(response(revised.configs[0])[0]>0);
  assert.equal(revised.configs[0]!.globalForceMult,.25);
  assert.ok(Math.abs(arc(hue(revised)-hue(brake)))<1e-8);
  assert.equal(brake.configs[0]!.rule[4],-1);
  const departure=planPath25(brake,revised)!;
  assert.equal(departure.at(0),brake);
  assert.equal(departure.at(1),revised);
  let launch=0;
  for(let i=1;i<1500;i++) {
    const c=departure.at(i/1500).configs[0]!;
    if(response(c)[0]>=0) { launch=i; assert.ok(c.globalForceMult<.1); break; }
  }
  assert.ok(launch>0);
  const ev = new Evolver(()=>.42);
  assert.equal(ev.settings.motion,'path');
  ev.setPool([{name:'brake',project:brake,likes:1}]);
  assert.ok(ev.start(a));
  ev.step(1);
  assert.equal(ev.debug().planner,'path25');
  assert.deepEqual(ev.destination!.configs[0]!.rule, revised.configs[0]!.rule);
  const arrived=ev.step(ev.settings.strideSeconds-1)!;
  assert.deepEqual(arrived.configs[0]!.rule,revised.configs[0]!.rule);
  assert.equal(ev.arrivals,1);
});

test('no automatic center respawn at a wrap to bounce crossing, even with probes off', () => {
  for (const end of [0,1,2] as const) {
    const ev = new Evolver(()=>.42);
    const target=makeProject({...b,world:{...b.world,boundaryConditions:end}});
    ev.settings.motion='path';
    ev.setPool([{name:'dest',project:target,likes:1}]);
    assert.ok(ev.start(makeProject({...a,world:{...a.world,boundaryConditions:1}})));
    const edges=Array.from({length:99},()=>ev.step(ev.settings.strideSeconds/100)!.world.boundaryConditions);
    assert.equal(edges[46],1);
    assert.equal(edges.at(-1),end);
    assert.ok(edges.filter(v=>v===2).length <= (end===2?6:0));
    const before=ev.current()!;
    ev.settings.motion='path24';
    assert.deepEqual(ev.step(0)!.configs[0]!.rule,before.configs[0]!.rule);
    assert.equal(ev.debug().planner,'path24');
  }
});
