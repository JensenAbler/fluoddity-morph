import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromDocument } from '../config/persistence.ts';
import { makeProject, type Project } from '../project/project.ts';
import { Evolver, familyOf, type Guide, type NextStop } from '../evolve/evolve.ts';
import { ride27 } from '../evolve/path27.js';
import { appeal, breed, distinctive, lively, nextStop, type Ask, type Newborn, strangeness } from './breeder.js';
import { Creatures, type Scout } from './creatures.ts';
import { loadGrower } from './grower.js';
import { Judge, distance, familiarity, pull } from './judge.js';
import { LENGTH, TRAITS, forecast, forecastProject, portrait } from './predictor.js';

const genes = './genes.js', prints = './fingerprint.js', physics = './../evolve/motionWindow.js';
const { conceive, conceiveWild } = await import(genes);
const { fingerprint, SETTINGS } = await import(prints);
const { response } = await import(physics);
const preset = (name: string): Project => makeProject(fromDocument(JSON.parse(
  readFileSync(new URL('../../configs/' + name + '.json', import.meta.url), 'utf8')), name));
const flat = (p: Project) => ({ ...p.configs[0]!, ...p.world });
const random = (s: number) => () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
const wait = () => new Promise((r) => setImmediate(r));
const memory = (): Storage => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } } as unknown as Storage;
};

const NAMES = ['Favorites/Paisley', 'Favorites/Orbit', 'Favorites/Silk Fan', 'Favorites/Hidden Sea', 'Favorites/Starburst', 'Favorites/Kelp Bed',
  'Favorites/Leaf Vein', 'Archive/Crystal3', 'Jensen/Billows', 'Jensen/Etheric'];
const pool = NAMES.map((name, key) => {
  const project = preset(name);
  return { key, name: name.split('/')[1]!, project, likes: 1, family: familyOf(project), z: forecastProject(project) };
});
const seed = preset('Jensen/Etheric').configs[0]!.mutationSeed;
const ask = (change: Partial<Ask> = {}): Ask => ({ pool, family: pool[3]!.family, hop: false, fresh: true, votes: [], seen: [],
  leaving: 3, from: ride27(pool[3]!.project, seed), seed, ...change });
const grow = await loadGrower(readFileSync(new URL('./grow.wasm', import.meta.url)));

test('a fingerprint is the push the particles feel, and does not care which sensor is which', () => {
  const c = flat(preset('Jensen/Billows')), f = fingerprint(c), undo = (v: number) => Math.sinh(v) / 3;
  assert.ok(Math.abs(undo(f[SETTINGS]) - response(c)[0]) < 1e-9);
  assert.ok(Math.abs(undo(f[SETTINGS + 2]) - response(c)[1]) < 1e-9);
  // Cross the sensors over and swap the rule's two sides: the same creature.
  const rule = c.rule.map((_, i) => c.rule[[2, 3, 0, 1, 4, 5, 6, 7][i % 8]! + i - (i % 8)]!);
  const crossed = fingerprint({ ...c, sensorAngle: -c.sensorAngle, rule });
  f.forEach((v: number, i: number) => assert.ok(Math.abs(v - crossed[i]) < 1e-9, `${i}`));
});

test('the browser simulator grows a favorite, and stops early on one that stalls', () => {
  const good = grow(flat(preset('Favorites/Orbit')))!;
  assert.equal(good.length, TRAITS.length);
  assert.ok(good[0]! < .02 && good[4]! > .98);
  assert.ok(lively(portrait(good, flat(preset('Favorites/Orbit')))));
  assert.equal(grow(flat(preset('Pebbles'))), null);
});

test('the predictor tells the still from the moving across the library', () => {
  for (const p of pool) {
    assert.equal(p.z.length, LENGTH);
    assert.ok(p.z.every((v) => Number.isFinite(v) && Math.abs(v) <= 3));
  }
  assert.ok(forecast(flat(preset('Pebbles')))[0]! > 1);
  assert.ok(forecast(flat(preset('Favorites/Paisley')))[0]! < .3);
});

test('a child is one cohort with a rule and physics of its own', () => {
  const rng = random(4), a = preset('Favorites/Paisley'), many = preset('Jensen/Cooperation'), ways = new Set<string>();
  for (let i = 0; i < 80; i++) {
    const { project, how } = conceive(a, many, rng);
    const c = project.configs[0]!;
    ways.add(how);
    assert.equal(c.cohorts, 1);
    assert.equal(c.mutationScale, 0);
    assert.equal(c.rule.length, 80);
    assert.ok([...c.rule, c.sensorGain, c.drag, project.world.trailPersistence].every(Number.isFinite));
    assert.ok([a, many].some((p) => familyOf(p)[0] === familyOf(project)[0]));
  }
  assert.deepEqual([...ways].sort(), ['blend', 'cross', 'mutation', 'transplant']);
});

test('a thumb moves the judge toward it, there and nearby', () => {
  const judge = new Judge(), [a, b] = [pool[0]!.z, pool[8]!.z];
  const near = a.map((v) => v + .1), before = [judge.taste(a), judge.taste(near), judge.doubt(a)];
  judge.learn(a, -1);
  assert.ok(judge.taste(a) < before[0]! - .05);
  assert.ok(judge.taste(near) < before[1]! - .05);
  assert.ok(judge.doubt(a) < before[2]!);
  const again = new Judge({ votes: judge.votes });
  assert.ok(Math.abs(again.taste(b) - judge.taste(b)) < .02);
  const rng = random(3);
  assert.notEqual(judge.taste(a, judge.mood(rng)), judge.taste(a, judge.mood(rng)));
});

test('novelty fades back in as a creature falls out of memory', () => {
  const a = pool[0]!.z, others = pool.slice(1).map((p) => p.z);
  assert.equal(familiarity(a, []), 0);
  assert.equal(familiarity(a, [a]), 1);
  const later = familiarity(a, [a, ...others]);
  assert.ok(later < .6 && later > .3);
  const judge = new Judge(), fresh = pull(judge, a);
  judge.saw(a);
  assert.ok(pull(judge, a) < fresh * .5);
  // A twin of a creature in the pool is not a new one.
  assert.equal(appeal(judge, a, [a]), null);
  assert.ok(appeal(judge, a, others.filter((z) => distance(z, a) > .3)) !== null);
});

test('the breeder brings a lively newborn that the planner can deliver', () => {
  const born = breed(ask(), new Judge(), grow, random(11), 300);
  assert.ok(born !== null);
  assert.ok(lively(born.z));
  assert.ok(born.turn.share >= .8);
  assert.ok(born.parents.every((name) => pool.some((p) => p.name === name)));
  assert.ok(pool.every((p) => distance(p.z, born.z) > .2));
});

test('a wild one still moves and arrives, and is not ranked by taste', () => {
  const born = breed(ask({ wild: true }), new Judge(), grow, random(12), 300);
  assert.ok(born !== null);
  assert.equal(born.wild, true);
  assert.ok(['leap', 'chimera', 'mosaic', 'split'].includes(born.how));
  assert.ok(lively(born.z, true));
  assert.ok(born.turn.share >= .8);
  assert.ok(pool.every((p) => distance(p.z, born.z) > .2));
  // Beside a recent arrival, the far one wins, however well liked the near one is.
  const judge = new Judge(), a = pool[0]!.z, far = pool.map((p) => p.z).sort((x, y) => distance(y, a) - distance(x, a))[0]!;
  judge.saw(a);
  for (let i = 0; i < 5; i++) judge.learn(a, 1);
  assert.ok(strangeness(judge, far, [])! > strangeness(judge, a, [])!);
});

test('far wild broods seek a new pairing of visible traits, even when taste says no', () => {
  const zero = Array<number>(LENGTH).fill(0), a = zero.slice(), b = zero.slice();
  const strand = TRAITS.indexOf('strand'), herd = TRAITS.indexOf('herd');
  a[strand] = b[herd] = 2;
  a[herd] = b[strand] = -2;
  const judge = new Judge();
  judge.learn(a, -1);
  judge.learn(b, 1);
  assert.ok(judge.taste(a) < judge.taste(b));
  assert.ok(strangeness(judge, a, [zero], [strand, herd])! > strangeness(judge, b, [zero], [strand, herd])!);
  assert.ok(strangeness(judge, a, [zero], [herd, strand])! < strangeness(judge, b, [zero], [herd, strand])!);
  assert.equal(strangeness(judge, a, [a], [strand, herd]), null);
  const far = zero.map((_, i) => i < 20 ? 1.5 : 0), further = far.map(v => 1.5 * v);
  assert.ok(distinctive(far, [zero], [zero]));
  assert.ok(!distinctive(far, [zero], [far]));
  // A completely different hidden gait with identical visible behavior fails.
  assert.ok(!distinctive(far, [far.map((v, i) => i < 20 ? v : 3)], []));
  judge.saw(zero);
  assert.ok(strangeness(judge, further, [zero], [strand, herd])! > strangeness(judge, far, [zero], [strand, herd])!);
});

test('split offspring sense two scales while preserving the original wave outputs', () => {
  const parent = pool[0]!, pick = () => parent, before = flat(parent.project);
  const rng = random(1), wild = conceiveWild(pick, pick, rng, true);
  assert.equal(wild.how, 'split');
  const c = flat(wild.project);
  assert.equal(c.rule.length, 80);
  assert.ok(c.rule.every(Number.isFinite));
  const ratios = [];
  for (let i = 0; i < 80; i += 8) {
    assert.deepEqual(c.rule.slice(i + 4, i + 8), before.rule.slice(i + 4, i + 8));
    ratios.push(Math.hypot(...c.rule.slice(i, i + 4)) / Math.hypot(...before.rule.slice(i, i + 4)));
  }
  assert.ok(Math.min(...ratios) < .5 && Math.max(...ratios) > 2);
  assert.equal(c.hazardRate, 0);
  assert.equal(c.cohorts, 1);
});

test('without a simulator the next stop comes from the pool, never where we are', () => {
  for (let i = 1; i < 4; i++) {
    const stop = nextStop(ask({ fresh: i > 1 }), null, random(i))!;
    assert.equal(stop.born, undefined);
    assert.ok(stop.key !== undefined && stop.key !== 3);
  }
  const muted = pool.map((p) => ({ ...p, likes: p.key === 5 ? 1 : 0 }));
  assert.equal(nextStop(ask({ pool: [...muted.slice(0, 6), { ...muted[6]!, likes: 1 }], fresh: false }), null, () => 0)!.key, 5);
});

const newborn = (project: Project): Newborn => ({ project, how: 'mutation', amount: .1, parents: ['Paisley'], z: forecastProject(project),
  forecast: forecastProject(project), turn: { share: 1, order: 0 }, score: 1, taste: .5, doubt: .3, familiar: 0, passed: .3, tried: 1, grown: 1, ms: 1 });

const drive = (guide: Guide) => {
  const ev = new Evolver(random(5));
  ev.settings.strideSeconds = 20;
  ev.guide = guide;
  ev.setPool(pool.map(({ name, project, likes }) => ({ name, project, likes })));
  assert.ok(ev.start(pool[3]!.project));
  return ev;
};

test('the evolver goes where the guide says, and rehearses only what the guide has not', () => {
  const child = preset('Favorites/Marble');
  let next: NextStop | null = { born: { name: 'New 1 · Paisley', newborn: newborn(child) }, turn: { share: 1, order: 0 }, passedOver: [] };
  const saw: Project[] = [], asked: Project[] = [];
  let rehearsals = 0;
  const ev = drive({ pull: () => 1, saw: (p) => { saw.push(p); }, prepare: (a) => { asked.push(a.from); }, take: () => { const n = next; next = null; return n; } });
  ev.rehearsal = () => { rehearsals++; return { share: 0, order: 0 }; };
  ev.step(19.9);
  const before = rehearsals;
  ev.step(.2);
  assert.equal(ev.debug().b, 'New 1 · Paisley');
  assert.equal(ev.debug().newborn, true);
  assert.equal(rehearsals, before);
  assert.equal(saw.length, 1);
  assert.equal(asked.length, 2);
  assert.equal(ev.subject!.born, null);
  ev.step(9);
  assert.equal(ev.subject, null);
  ev.step(9);
  const about = ev.subject!;
  assert.equal(about.project, child);
  assert.equal(about.born!.how, 'mutation');
  assert.equal(ev.byKey(about.key), null);
  // It leaves as itself, and stays only if he keeps it.
  ev.step(2.5);
  assert.equal(ev.subject!.key, about.key);
  ev.keep(about);
  ev.keep(about);
  assert.equal(ev.attractors.filter((a) => a.name === about.name).length, 1);
  assert.equal(ev.byKey(about.key)!.project, child);
});

test('a choice that has left the pool is dropped, and older paths never ask', () => {
  let taken = 0;
  const guide: Guide = { pull: () => 1, saw: () => {}, prepare: () => {}, take: () => { taken++; return { key: 9999, turn: null, passedOver: [] }; } };
  const ev = drive(guide);
  ev.step(20.1);
  assert.equal(taken, 1);
  assert.ok(pool.some((p) => p.name === ev.debug().b));
  ev.settings.motion = 'path';
  ev.step(.1);
  ev.step(20);
  assert.equal(taken, 1);
  assert.equal(ev.subject, null);
});

test('the studio remembers votes, names newborns and only uses an answer for the right trip', async () => {
  const storage = memory(), child = preset('Favorites/Marble'), from = pool[3]!.project, other = pool[4]!.project;
  const answers = [{ born: newborn(child), turn: { share: 1, order: 0 }, passedOver: [] }, { key: 2, turn: { share: .4, order: 1 }, passedOver: ['Orbit'] }];
  const asks: Parameters<Scout>[0][] = [];
  const scout: Scout = (a) => { asks.push(a); return Promise.resolve(answers.shift() ?? null); };
  const creatures = new Creatures(scout, storage), births: string[] = [];
  creatures.onBirth = (name) => births.push(name);
  const { z: _, ...rest } = pool[0]!;
  const request = { ahead: other, leaving: 4, from, seed, family: 'x', hop: false, fresh: true, pool: [rest] };
  creatures.prepare(request);
  creatures.prepare(request);
  assert.equal(asks.length, 1);
  assert.equal(creatures.take(from), null);
  await wait();
  // Bred for another trip: still good, but its arrival has to be rehearsed again.
  const first = creatures.take(other)!;
  assert.equal(first.born!.name, 'New 1 · Paisley');
  assert.equal(first.turn, null);
  assert.deepEqual(births, ['New 1 · Paisley']);
  creatures.prepare(request);
  await wait();
  assert.equal(creatures.take(other), null);
  assert.deepEqual(creatures.take(from), { key: 2, turn: { share: .4, order: 1 }, passedOver: ['Orbit'] });
  creatures.saw(child);
  creatures.vote({ key: 1, name: 'x', project: child, born: null }, -1);
  const later = new Creatures(scout, storage);
  assert.equal(later.judge.votes.length, 1);
  assert.equal(later.judge.seen.length, 1);
  assert.ok(later.judge.taste(later.portrait(child)) < new Judge().taste(later.portrait(child)));
});
