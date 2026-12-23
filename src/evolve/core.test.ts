import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { fromDocument } from '../config/persistence.ts';
import { coreBorn } from '../creatures/coreBorn.js';
import { forecastProject, TRAITS } from '../creatures/predictor.js';
import { nextStop, type Ask } from '../creatures/breeder.js';
import { makeProject, type Project } from '../project/project.ts';
import { gathering } from './gathering.ts';
import { concentration, gatheredIn, remaining, sampleCore } from '../telemetry/gathered.ts';
import { Core, FAST, pullSetting } from './core.ts';
import { Evolver, familyOf } from './evolve.ts';

const preset = (path: string): Project => {
  const d = fromDocument(JSON.parse(readFileSync(new URL(`../../configs/${path}.json`, import.meta.url), 'utf8')), path);
  return makeProject({ configs: d.configs, world: d.world, name: path });
};
const flies = preset('Favorites/Flies'), marble = preset('Favorites/Marble'), orbit = preset('Favorites/Orbit');

/** Plays frames until `until`, telling the evolver how much has fallen in. */
function play(ev: Evolver, until: () => boolean, gathered: () => number | null = () => ev.core && ev.core.clock > 4.5 ? 1 : 0): Project {
  let p = ev.current()!;
  for (let i = 0; i < 9000 && !until(); i++) {
    ev.coreView.gathered = gathered();
    p = ev.step(1 / 60)!;
    void ev.steps;
  }
  assert.ok(until());
  return p;
}
const evolver = (): Evolver => {
  const ev = new Evolver(() => .4);
  ev.setPool([{ name: 'Marble', project: marble, likes: 1 }, { name: 'Flies', project: flies, likes: 1 }]);
  ev.settings.familyHop = 1;
  assert.ok(ev.start(orbit));
  return ev;
};

test('Flies is known by its rule, and judged on what it does out of a clump', () => {
  assert.equal(coreBorn(makeProject({ ...flies, name: 'Liked 40' }))?.only, true);
  assert.equal(coreBorn(marble), null);
  const z = forecastProject(flies);
  // From a scattered start the net expects 2: dead still.
  assert.ok(z[TRAITS.indexOf('still')]! < 0);
});

test('gravity releases at 1x, the creature stays fast and the next crossing eases down', () => {
  const ev = evolver();
  play(ev, () => ev.core !== null);
  const beforePull = ev.current()!.configs[0]!.globalForceMult;
  assert.equal(ev.core!.critical, .75);
  const falling = play(ev, () => ev.core!.clock > 4.1).configs[0]!;
  assert.equal(falling.radialGravity, true);
  assert.ok(falling.gravityStrafe > .3);
  assert.equal(falling.globalForceMult, beforePull); // damping is local in the shader
  assert.ok(ev.core!.quiet < .03);
  assert.equal(ev.steps, 1);
  assert.notEqual(ev.subject?.name, 'Flies');

  const release = play(ev, () => ev.core!.phase === 'emerge').configs[0]!;
  assert.equal(release.gravityStrafe, 0);
  assert.deepEqual([...release.rule], [...falling.rule]);
  assert.equal(release.colorOffset, falling.colorOffset);
  assert.equal(release.globalForceMult, falling.globalForceMult);
  const halfway = play(ev, () => ev.core!.unfold >= .5).configs[0]!;
  assert.notDeepEqual([...halfway.rule], [...release.rule]);
  assert.notDeepEqual([...halfway.rule], [...flies.configs[0]!.rule]);
  const out = play(ev, () => ev.core!.unfold === 1).configs[0]!;
  assert.deepEqual([...out.rule], [...flies.configs[0]!.rule]);
  for (const k of ['globalForceMult', 'drag', 'strafePower', 'axialForce', 'lateralForce', 'sensorGain', 'sensorAngle', 'sensorDistance', 'cohorts', 'colorOffset'] as const) {
    assert.equal(out[k], flies.configs[0]![k], k);
  }
  assert.equal(ev.steps, 1);
  assert.equal(ev.subject?.name, 'Flies');

  play(ev, () => ev.core!.phase === 'stay' && ev.core!.clock > 4.1);
  assert.equal(ev.steps, FAST);
  const before = ev.arrivals;
  play(ev, () => ev.arrivals > before);
  // The next leg is an ordinary crossing that starts from the creature on screen.
  assert.equal(ev.core, null);
  const next = ev.step(1 / 60)!.configs[0]!;
  assert.ok(next.rule.every((v, i) => Math.abs(v - flies.configs[0]!.rule[i]!) < .05));
  assert.equal(next.radialGravity, false);
  // It is still the creature on screen for the first part of that leg, so a thumb is about it.
  assert.equal(ev.subject?.name, 'Flies');
  assert.equal(ev.stepsFor(1), FAST);
  const rates = Array.from({ length: 4 }, () => {
    let ticks = 0;
    for (let i = 0; i < 60; i++) {
      ev.step(1 / 60);
      ticks += ev.stepsFor(1);
    }
    return ticks / 60;
  });
  assert.ok(rates[0]! > FAST - .7 && rates[3]! < 1.7);
  assert.ok(rates.every((v, i) => !i || v < rates[i - 1]!));
  assert.equal(ev.steps, 1);
  assert.equal(ev.stepsFor(3), 3);
});

test('stopping during departure immediately restores the selected speed', () => {
  const ev = evolver();
  play(ev, () => ev.core?.phase === 'stay');
  play(ev, () => !ev.core);
  assert.equal(ev.stepsFor(1), FAST);
  ev.stop();
  assert.equal(ev.stepsFor(1), 1);
});

test('without a reading the fall estimates distance, and stopping halfway takes the pull away', () => {
  const ev = evolver();
  play(ev, () => ev.core?.phase === 'emerge', () => null);
  const other = evolver();
  play(other, () => other.core !== null && other.core.clock > 1);
  other.stop();
  const p = other.release()!;
  assert.equal(p.configs[0]!.gravityStrafe, 0);
  assert.ok(p.configs[0]!.globalForceMult > .05);
  assert.equal(other.release(), null);
});

test('with cores at zero nothing ever falls', () => {
  const ev = evolver();
  ev.settings.cores = 0;
  for (let i = 0; i < 6000; i++) { ev.step(1 / 60); assert.equal(ev.core, null); }
});

test('the judge picks from the clump creatures when it is their turn, and leaves them out when it is not', () => {
  const pool = [flies, marble, orbit].map((project, key) => ({ key, name: String(key), project, likes: 1, family: familyOf(project), z: forecastProject(project) }));
  const ask: Ask = { pool, family: familyOf(orbit), hop: true, fresh: false, votes: [], seen: [], leaving: 2, from: orbit, seed: .2, core: true };
  const stop = nextStop(ask, null, () => .3)!;
  assert.equal(stop.key, 0);
  assert.equal(stop.core, true);
  for (const r of [.1, .5, .9]) assert.equal(nextStop({ ...ask, core: false }, null, () => r)!.key, 1);
});

test('the pull is set in the slider\'s own units, and a studio already running fast keeps its rate', () => {
  assert.ok(Math.abs(pullSetting(.005, 1) - 1) < 1e-9);
  assert.equal(pullSetting(0, 1), 0);
  assert.ok(pullSetting(.0005, 1) < pullSetting(.005, 1));
  assert.equal(new Core(100, 10).steps(30, FAST), 30);
  assert.equal(gatheredIn(new Float32Array([0, .01, 0, 0, 0, 0, 0, 0, .5, .5, 0, 0, 0, 0, 0, 0])), .5);
});

test('the physical pull starts at zero and takes four seconds to build', () => {
  for (const fps of [24, 60, 120]) {
    const c = new Core(280, 10);
    const view = { steps: 1, sqrtWorldSize: .7, gathered: 0 };
    let ran = 1;
    assert.equal(c.pull, 0);
    assert.equal(c.quiet, 1);
    const rates: number[] = [];
    for (let i = 0; i < 4 * fps; i++) {
      c.step(1 / fps, ran, view);
      ran = c.steps(1, FAST);
      // Decode the actual WGSL gravity, including the zero knee.
      const perTick = c.pull <= .05 ? 0 : .005 * 10 ** (4 * (c.pull - 1)) / view.sqrtWorldSize;
      assert.equal(ran, 1);
      const scale = c.field(camera(), [512, 1024], true)!.pullScale!;
      rates.push(perTick * scale * ran * fps);
    }
    const max = rates.at(-1)!;
    assert.ok(max > .26 && max < .27);
    assert.ok(rates[fps - 1]! < .11 * max);
    assert.ok(Math.abs(rates[2 * fps - 1]! / max - .5) < 1e-5);
    assert.ok(rates.every((v, i) => !i || v >= rates[i - 1]! - 1e-8));
    c.step(1 / fps, ran, { ...view, gathered: .96 });
    const scale = c.field(camera(), [512, 1024], true)!.pullScale!;
    const braked = .005 * 10 ** (4 * (c.pull - 1)) / view.sqrtWorldSize * scale * fps;
    assert.ok(braked > 0 && braked < .6 * max);
  }
});

test('fast-forward advances the physical ramp, critical reading and release together', () => {
  for (const fps of [30, 60, 120]) {
    const c = new Core(280, 10);
    const view = { steps: 12, sqrtWorldSize: .7, gathered: 0, birthRate: 12 };
    const speeds = [];
    for (let i = 0; i < fps / 3; ++i) {
      c.step(1 / fps, 12, view, FAST, null, 42);
      const scale = c.field(camera(), [512, 1024], true)!.pullScale!;
      const perTick = c.pull <= .05 ? 0 : .005 * 10 ** (4 * (c.pull - 1)) / view.sqrtWorldSize;
      speeds.push(perTick * scale * 12 * fps);
    }
    assert.ok(Math.abs(c.clock - 4) < 1e-7);
    assert.ok(speeds.at(-1)! > 12 * .26 && speeds.at(-1)! < 12 * .27);
    assert.ok(Math.abs(speeds[speeds.length / 2 - 1]! / speeds.at(-1)! - .5) < 1e-6);
    assert.ok(c.step(1 / fps, 12, { ...view, gathered: .97 }));
    assert.equal(c.pull, 0);
    assert.equal(c.unfold, 0);
    for (let i = 0; i < 4; ++i) c.step(1 / fps, 12, view);
    assert.ok(c.unfold > 0 && c.unfold < 1);
    for (let i = 0; i < fps / 8; ++i) c.step(1 / fps, 12, view);
    assert.equal(c.unfold, 1);

    const timeout = new Core(280, 10);
    let frames = 0;
    while (timeout.phase === 'fall' && frames < 2 * fps) {
      timeout.step(1 / fps, 12, view);
      frames++;
    }
    assert.ok(Math.abs(frames - 14 * fps / 12) < 1.01);
  }
});

test('a held tour keeps 12 ticks through Flies gathering, release and formation', () => {
  const ev = evolver();
  play(ev, () => ev.core !== null);
  const c = ev.core!;
  Object.assign(ev.coreView, { steps: 12, birthRate: 12, gathered: .74 });
  for (let i = 0; i < 30; ++i) {
    ev.step(1 / 60, 24);
    assert.equal(ev.stepsFor(12), 12);
  }
  assert.equal(c.phase, 'fall');
  assert.ok(Math.abs(c.clock - 6) < .01);
  ev.coreView.gathered = .75;
  assert.equal(ev.step(1 / 60, 24)!.configs[0]!.gravityStrafe, 0);
  assert.equal(c.phase, 'emerge');
  assert.equal(c.ticks, 0);
  for (let i = 0; i < 250 && c.phase === 'emerge'; ++i) {
    assert.equal(ev.stepsFor(12), 12);
    ev.step(1 / 60, 24);
  }
  assert.equal(c.phase, 'stay');
  assert.equal(c.unfold, 1);
  assert.equal(ev.stepsFor(12), 12);
});

test('release on the first sufficient sample, before the speed ramp starts', () => {
  const small = new Core(280, 10, .15), large = new Core(280, 10, .85);
  const v = { steps: 1, sqrtWorldSize: 1, gathered: .149 };
  for (const c of [small, large]) {
    for (let i = 0; i < 60; i++) assert.equal(c.step(1 / 60, c.steps(1, FAST), v), false);
    assert.ok(c.pull > 0);
  }
  v.gathered = .15;
  const before = small.steps(1, FAST);
  assert.ok(small.step(1 / 60, before, v));
  assert.equal(small.pull, 0);
  assert.equal(small.quiet, 1);
  assert.ok(Math.abs(small.steps(1, FAST) - before) <= 1);
  assert.equal(large.step(1 / 60, large.steps(1, FAST), v), false);
  assert.ok(large.pull > 0);
  v.gathered = 1;
  const ready = new Core(280, 10);
  assert.ok(ready.step(1 / 60, 1, v));
  assert.equal(ready.pull, 0);
  assert.equal(ready.steps(1, FAST), 1);
});

test('playback holds for a second after release and rises across formation into a short stay', () => {
  for (const [own, fast] of [[1, 8], [2, 3], [4, 8], [8, 8], [12, 8]] as const) {
    const c = new Core(280, 1);
    const view = { steps: own, sqrtWorldSize: 1, gathered: 0 };
    const advance = () => {
      c.step(1 / 60, c.steps(own, fast), view, fast);
      const steps = c.steps(own, fast);
      assert.equal(steps, c.steps(own, fast));
      assert.ok(Number.isInteger(steps) && steps >= own && steps <= Math.max(own, fast));
      return steps;
    };
    for (let i = 0; i < 270; i++) assert.equal(advance(), own);
    view.gathered = 1;
    for (let i = 0; i <= 60; i++) assert.equal(advance(), own);
    const rates = Array.from({ length: 4 }, () => Array.from({ length: 60 }, advance)
      .reduce((a, b) => a + b, 0) / 60);
    if (own < fast) {
      assert.ok(rates.every((v, i) => v > own && (!i || v > rates[i - 1]!)));
      assert.ok(rates[0]! < own + .1 * (fast - own));
      assert.ok(rates[3]! > fast - .1 * (fast - own));
    }
    for (let i = 0; i < 650 && c.phase !== 'done'; i++) assert.equal(advance(), Math.max(own, fast));
    assert.equal(c.phase, 'done');
    assert.equal(c.depart(.3, .36, own, fast), true);
    assert.equal(c.steps(own, fast), own);
  }
});

test('missing readings still use the creature target and an unchanging reading cannot trap the fall', () => {
  const frames = (goal: number, gathered: number | null) => {
    const c = new Core(280, 10, goal);
    for (let i = 1; i <= 860; i++) {
      if (c.step(1 / 60, c.steps(1, FAST), { steps: 1, sqrtWorldSize: 1, gathered })) {
        assert.equal(c.pull, 0);
        return i;
      }
    }
    throw new Error('unbounded fall');
  };
  assert.ok(frames(.15, null) < frames(.97, null));
  assert.ok(frames(.97, 0) >= 830);
});

const camera = (spherical = false) => ({
  pan: [0, 0] as const, zoom: 1, sphere: { spherical, yaw: 0, pitch: 0, zoom: 1 },
});

test('the field follows a curve, expands according to demand, then clears', () => {
  const c = new Core(200, 10, .05), big = new Core(200, 10, .97);
  const v = { steps: 1, sqrtWorldSize: 1, gathered: 0 };
  const point = (core: Core) => core.field(camera(), [512, 1024], true);
  const a = point(c)!;
  assert.ok(a.radius < .3);
  const advance = () => {
    for (let i = 0; i < 120; i++) for (const k of [c, big]) k.step(1 / 60, k.steps(1, FAST), v);
    return point(c)!;
  };
  const b = advance(), d = advance();
  const [x, y] = a.center;
  const area = (b.center[0] - x) * (d.center[1] - y) - (b.center[1] - y) * (d.center[0] - x);
  assert.ok(Math.abs(area) > .00005);
  assert.ok(d.radius < point(big)!.radius && d.radius < 1);
  assert.ok(d.quiet < .03);
  c.step(1 / 60, FAST, { ...v, gathered: .05 });
  assert.equal(point(c), null);
  assert.ok(point(big));
  assert.equal(Object.keys(gathering).length, 28);
  assert.ok(Object.values(gathering).every(([m, n]) => m > 0 && m <= n && n <= .97));
});

test('gravity waits for one frozen trail, then releases completely while the local drive recovers', () => {
  const c = new Core(280, 12, .15);
  const v = { steps: 1, sqrtWorldSize: 1, gathered: 0 };
  const field = () => c.field(camera(), [512, 1024], true);
  assert.equal(c.requestTrail(), true);
  assert.equal(c.requestTrail(), false);
  c.step(.1, 1, v);
  assert.equal(c.pull, 0);
  assert.equal(field(), null);
  c.follow({ spherical: false, point: d => [d, d * d, 0] });
  for (let i = 0; i < 270; i++) c.step(1 / 60, 1, v);
  const before = field()!;
  assert.ok(before.center[0] > .05 && before.center[1] === before.center[0] ** 2);
  c.follow({ spherical: false, point: () => [1, 1, 0] });
  assert.deepEqual(field()!.center, before.center);
  c.step(.01, 1, { ...v, gathered: .15 });
  assert.equal(field(), null);
  assert.equal(c.pull, 0);
  assert.equal(c.recovery(false)!.pullScale, 0);
  assert.equal(c.recovery(false)!.quiet, before.quiet);
  c.step(.625, 1, v);
  assert.ok(Math.abs(c.recovery(false)!.quiet - .51) < .001);
  c.step(.625, 1, v);
  assert.equal(c.recovery(false), null);
});

test('the gap to the closest sufficient group slows the pull before critical mass', () => {
  const ds = new Float32Array([.03 ** 2, .07 ** 2, 1, .012 ** 2]);
  assert.ok(Math.abs(remaining(ds, .75, false) - .04) < 1e-6);
  assert.equal(remaining(ds, .25, false), 0);
  const slow = new Core(280, 10, .75), fast = new Core(280, 10, .75);
  for (let i = 0; i < 240; i++) for (const c of [slow, fast])
    c.step(1 / 60, 1, { steps: 1, sqrtWorldSize: 1, gathered: .2, gap: c === slow ? .02 : .4 });
  assert.ok(slow.pull > 0 && slow.pull < fast.pull);
});

test('the probe follows the source through a flat seam and the native sphere chart', () => {
  const c = new Core(100, 10);
  const sample = (x: number, y: number) => new Float32Array([x, y, 0, 0, 0, 0, 0, 0]);
  const wide = Math.sqrt(.5);
  const field = c.field(camera(), [512, 1024], true)!;
  assert.equal(gatheredIn(sample(field.center[0], field.center[1]), field), 1);
  assert.equal(gatheredIn(sample(0, 0), field), 0);
  const edge = { ...field, center: [wide - .01, 0, 0] as const };
  assert.equal(gatheredIn(sample(.01 - wide, 0), edge), 1);
  assert.equal(gatheredIn(sample(.01 - wide, 0), { ...edge, wrap: false }), 0);
  const globe = c.field(camera(true), [512, 1024], false)!;
  assert.ok(Math.abs(Math.hypot(...globe.center) - 1) < 1e-6);
  const back = { ...globe, center: [0, 0, -1] as const };
  assert.equal(gatheredIn(sample(0, 0), back), 0);
  for (const x of [-wide, wide]) for (const y of [-1 / wide, 1 / wide])
    assert.equal(gatheredIn(sample(x, y), back), 1);
  assert.equal(gatheredIn(sample(NaN, 0), back), null);
});

test('particles approaching the source soften the pull without triggering a premature birth', () => {
  assert.deepEqual(sampleCore(new Float32Array([.06, 0, 0, 0, 0, 0, 0, 0])), { inside: 0, nearby: 1 });
  const c = new Core(300, 20, .35);
  const v = { steps: 1, sqrtWorldSize: 1, gathered: 0, nearby: 0 };
  for (let i = 0; i < 250; i++) c.step(1 / 60, c.steps(1, FAST), v);
  const pull = c.pull * c.field(camera(), [512, 1024], true)!.pullScale!;
  assert.equal(c.step(1 / 60, FAST, { ...v, nearby: .6 }), false);
  assert.ok(c.pull > 0 && c.pull * c.field(camera(), [512, 1024], true)!.pullScale! < pull);
  assert.equal(c.step(1 / 60, FAST, { ...v, gathered: .35, nearby: .6 }), true);
  assert.equal(c.pull, 0);
});

test('scattered and grouped starts choose different fixed targets, even across seams', () => {
  const grouped = new Core(280, 10, gathering.Rhombus);
  const scattered = new Core(280, 10, gathering.Rhombus);
  const view = { steps: 1, sqrtWorldSize: 1, gathered: gathering.Rhombus![0] };
  const field = grouped.field(camera(), [100, 100], true)!;
  const pair = (a: number, b: number) => new Float32Array([a, a, 0, 0, 0, 0, 0, 0, b, b, 0, 0, 0, 0, 0, 0]);
  const dense = concentration(pair(-.999, .999), field);
  const loose = concentration(pair(-.5, .5), field);
  assert.ok(dense !== null && dense > .99 && loose !== null && loose < .01);
  assert.ok(grouped.step(1 / 60, 1, { ...view, concentration: dense }));
  assert.equal(scattered.step(1 / 60, 1, { ...view, concentration: loose }), false);
  assert.equal(scattered.step(1 / 60, 1, { ...view, concentration: dense }), false);
  assert.equal(scattered.critical, gathering.Rhombus![1]);
  assert.ok(scattered.step(1 / 60, 1, { ...view, gathered: scattered.critical }));
});
