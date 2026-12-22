// Where the three parts meet, for the trip after the one on screen. The judge
// says where to go, the predictor says what a new creature would do there, and
// the path planner plays the trip before anyone commits to it.
import { conceive } from './genes.js';
import { TRAITS, forecast, inUnits, portrait } from './predictor.js';
import { Judge, distance, pull } from './judge.js';
import { foresee, ride27 } from '../evolve/path27.js';

const BROOD = 1000, FINALISTS = 8, APART = 0.35, TRIES = 5;
/** Enough of a newborn has to come through for it to count as itself. */
const WHOLE = [1, 0.8];
/** Six in ten lively children need a stand-in for the ride, and fewer than half of those arrive whole. */
const DETOUR = 0.35;
/** Stop looking once two have been grown, or after this long with one in hand. A leg lasts 25 seconds. */
const ENOUGH = 2, PATIENCE = 9000, LIMIT = 15000;

/**
 * Outside these limits are the things he has called dead, dull or burnt out.
 * They are about the range his favorites cover: 86% of those pass, and 44% of
 * children bred at random. Of his studio thumbs, 34 of 37 downs and 14 of 96
 * ups were given with most particles at rest.
 */
const LIMITS = { still: [0, 0.4], stillest: [0, 0.6], stop: [0, 0.1], speed: [0.55, 9], flow: [0.65, 1], grain: [-0.9, 4], clump: [-1.1, 3.7],
  mass: [-2.2, 2.7], churn: [0.05, 9], roam: [0.14, 9], wander: [0.33, 9], fade: [-0.25, 9], signal: [-4.3, 9] };
const GATES = Object.entries(LIMITS).map(([t, [lo, hi]]) => [TRAITS.indexOf(t), inUnits(t, lo) - 1e-9, inUnits(t, hi) + 1e-9]);
export const lively = z => GATES.every(([k, lo, hi]) => z[k] >= lo && z[k] <= hi);

/**
 * Closer than this to a creature in the pool and it is not a new one. The ones
 * he called derivative were 0.18 from something already seen, the others 0.36.
 */
const NEW = 0.24;
/** How much novelty counts beside taste, which runs from about -1 to 1. */
const NOVELTY = 0.8;

/** What the judge makes of a newborn right now: liked, and unlike what was on lately. Null: there is one like it already. */
export function appeal(judge, z, library, mood) {
  for (const other of library) if (distance(z, other) < NEW) return null;
  return judge.taste(z, mood) + NOVELTY * (1 - judge.familiarity(z));
}

function choose(items, weights, rng) {
  let r = rng() * weights.reduce((s, w) => s + w, 0);
  for (let i = 0; i < items.length; i++) if ((r -= weights[i]) <= 0) return items[i];
  return items[items.length - 1];
}

const trip = (ask, saved) => ({ from: ask.from, shown: ask.from, to: ride27(saved, ask.seed, ask.starts), saved,
  seed: ask.seed, starts: ask.starts, departure: 0 });

/** Creatures to go to or to breed from: the same physics family as here, unless this is a hop. */
function company(ask, least) {
  const able = ask.pool.filter(p => p.likes > 0 && p.project.configs[0].rule.length === 80);
  const kin = able.filter(p => ask.hop || p.family === ask.family);
  return kin.length >= least ? kin : able;
}

/**
 * A new creature, or null when nothing this time was good enough.
 *
 *   1. genes.js conceives a brood from creatures the judge fancies.
 *   2. The predictor forecasts how each would behave, and the dull ones go.
 *   3. The judge ranks the rest: his taste, and how new they would look now.
 *   4. The planner plays the trip to the best of them. One that cannot arrive
 *      as itself without stopping anything is passed over.
 *   5. The first two through are grown for real, and the judge looks again.
 */
export function breed(ask, judge, grow, rng = Math.random, brood = BROOD) {
  const began = Date.now(), mood = judge.mood(rng), parents = company(ask, 6);
  if (!parents.length) return null;
  const weights = parents.map(p => p.likes * pull(judge, p.z));
  const library = ask.pool.map(p => p.z);

  const good = [];
  for (let n = 0; n < brood; n++) {
    const a = choose(parents, weights, rng), b = choose(parents, weights, rng);
    const child = conceive(a.project, b.project, rng);
    const c = { ...child.project.configs[0], ...child.project.world };
    const z = forecast(c);
    if (!z.every(Number.isFinite) || !lively(z)) continue;
    const score = appeal(judge, z, library, mood);
    if (score !== null) good.push({ ...child, c, z, score, parents: a === b || child.how === 'mutation' ? [a.name] : [a.name, b.name] });
  }
  for (const x of good) if (ride27(x.project, ask.seed, ask.starts) !== x.project) x.score -= DETOUR;
  good.sort((x, y) => y.score - x.score);
  const finalists = [];
  for (const x of good) {
    if (finalists.every(f => distance(f.z, x.z) > APART)) finalists.push(x);
    if (finalists.length === FINALISTS) break;
  }

  const grown = [];
  let tried = 0;
  for (const x of finalists) {
    const spent = Date.now() - began;
    if (grown.length === ENOUGH || spent > LIMIT || (grown.length && spent > PATIENCE)) break;
    tried++;
    const { good: smooth, turn } = foresee(trip(ask, x.project), WHOLE);
    if (!smooth || !turn.share) continue;
    const traits = grow(x.c, { seed: 1 + Math.floor(rng() * 1e6) });
    if (!traits) continue;
    const z = portrait(traits, x.c), score = lively(z) ? appeal(judge, z, library, mood) : null;
    if (score !== null) grown.push({ ...x, turn, forecast: x.z, z, score });
  }
  const x = grown.sort((x, y) => y.score - x.score)[0];
  return x ? { project: x.project, how: x.how, amount: x.amount, parents: x.parents, z: x.z, forecast: x.forecast, turn: x.turn,
    score: x.score, taste: judge.taste(x.z), doubt: judge.doubt(x.z), familiar: judge.familiarity(x.z),
    passed: good.length / brood, tried, grown: grown.length, ms: Date.now() - began } : null;
}

/**
 * The next stop after `ask.from`. `ask` is { pool: [{ key, name, project,
 * likes, family, z }], family, hop, fresh, votes, seen, leaving, from, seed,
 * starts }. With `fresh`, a newborn if one turns out well. Otherwise the
 * judge's pick from the pool, and its next pick if the planner's trip goes
 * still. Returns { born } or { key, turn }, with the names passed over.
 */
export function nextStop(ask, grow, rng = Math.random) {
  const judge = new Judge(ask);
  if (ask.fresh && grow) {
    const born = breed(ask, judge, grow, rng);
    if (born) return { born, turn: born.turn, passedOver: [] };
  }
  const all = company(ask, 2).filter(p => p.key !== ask.leaving);
  const weights = all.map(p => p.likes * pull(judge, p.z)), passedOver = [];
  let best = null;
  for (let n = 0; n < TRIES && all.length; n++) {
    const p = choose(all, weights, rng), i = all.indexOf(p);
    const { good, turn, cost } = foresee(trip(ask, p.project));
    const stop = { key: p.key, turn, passedOver: [...passedOver] };
    if (good) return stop;
    if (!best || cost < best.cost) best = { cost, stop };
    passedOver.push(p.name);
    all.splice(i, 1); weights.splice(i, 1);
  }
  return best && { ...best.stop, passedOver };
}
