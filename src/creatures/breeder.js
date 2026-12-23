// Where the three parts meet, for the trip after the one on screen. The judge
// says where to go, the predictor says what a new creature would do there, and
// the path planner plays the trip before anyone commits to it.
import { conceive, conceiveWild } from './genes.js';
import { TRAITS, forecast, inUnits, portrait } from './predictor.js';
import { Judge, contrast, distance, pull } from './judge.js';
import { coreBorn } from './coreBorn.js';
import { sameCreature } from './identity.ts';
import { foresee, ride27 } from '../evolve/path27.js';
import { transitionScore } from '../evolve/transition27.js';
import transitionWeights from '../evolve/transitionWeights.js';

/** A wild one fails the rehearsal more often, so more of them get a turn. */
const BROOD = 1000, FINALISTS = 8, WILD_FINALISTS = 16, APART = 0.35, TRIES = 5;
/** Enough of a newborn has to come through for it to count as itself. */
const WHOLE = [1, 0.8];
/** Six in ten lively children need a stand-in for the ride, and fewer than half of those arrive whole. */
const DETOUR = 0.35;
/** Stop looking once two have been grown, or after this long with one in hand. */
const ENOUGH = 2, PATIENCE = 9000, LIMIT = 15000, FAR_LIMIT = 28000;

/**
 * Outside these limits are the things he has called dead, dull or burnt out.
 * They are about the range his favorites cover: 86% of those pass, and 44% of
 * children bred at random. Of his studio thumbs, 34 of 37 downs and 14 of 96
 * ups were given with most particles at rest.
 */
const LIMITS = { still: [0, 0.4], stillest: [0, 0.6], stop: [0, 0.1], speed: [0.55, 9], flow: [0.65, 1], grain: [-0.9, 4], clump: [-1.1, 3.7],
  mass: [-2.2, 2.7], churn: [0.05, 9], roam: [0.14, 9], wander: [0.33, 9], fade: [-0.25, 9], signal: [-4.3, 9] };
/**
 * A wild one still has to keep moving. How slow, how fine and how pale it may be is left
 * much more open. Past the caps on grain and clump everything gathers into a few dots and the screen goes black. */
const LOOSE = { ...LIMITS, speed: [0.3, 9], flow: [0.4, 1], grain: [-1.8, 4.5], clump: [-2, 4.2], mass: [-3, 4], churn: [0.02, 9],
  roam: [0.07, 9], wander: [0.17, 9], fade: [-0.5, 9], signal: [-5.5, 9] };
const gates = limits => Object.entries(limits).map(([t, [lo, hi]]) => [TRAITS.indexOf(t), inUnits(t, lo) - 1e-9, inUnits(t, hi) + 1e-9]);
const GATES = gates(LIMITS), WILD = gates(LOOSE);
export const lively = (z, wild = false) => (wild ? WILD : GATES).every(([k, lo, hi]) => z[k] >= lo && z[k] <= hi);

/**
 * Closer than this to a creature in the pool and it is not a new one. The ones
 * he called derivative were 0.18 from something already seen, the others 0.36.
 */
const NEW = 0.24;
/** How much novelty counts beside taste, which runs from about -1 to 1. */
const NOVELTY = 0.8;
/**
 * Liked is liked. Without this the best of a thousand is always the most
 * extreme one: on Dec 22, 76 newborns in a row were fast, glittering and
 * heavy-trailed, and Jensen said "a lot of this is feeling the same".
 */
const ENOUGH_TASTE = 0.6;
// Give each far brood a different direction. An unusual pairing, e.g. strong
// strands with little collective heading, matters more than extreme speed.
// Never reward being still, stopping, or burning out.
const AXES = ['straight', 'herd', 'flow', 'grain', 'mass', 'strand', 'churn', 'roam', 'pulse', 'shift']
  .map(name => TRAITS.indexOf(name));
function direction(rng) {
  const i = Math.floor(rng() * AXES.length);
  const j = (i + 1 + Math.floor(rng() * (AXES.length - 1))) % AXES.length;
  return [AXES[i], AXES[j]];
}

/** What the judge makes of a newborn right now: liked, and unlike what was on lately. Null: there is one like it already. */
export function appeal(judge, z, library, mood) {
  for (const other of library) if (distance(z, other) < NEW) return null;
  return Math.min(ENOUGH_TASTE, judge.taste(z, mood)) + NOVELTY * (1 - judge.familiarity(z));
}

/** Reward visible distance from both the whole library and recent arrivals.
 * A far brood is free to go past the judge's tastes. Grow and rescore in
 * exactly the same direction, since predictions are weakest outside the library. */
export function strangeness(judge, z, library, aim = null) {
  let archive = Infinity, recent = Infinity;
  for (const other of library) {
    if (distance(z, other) < NEW) return null;
    archive = Math.min(archive, contrast(z, other));
  }
  for (const other of judge.seen) recent = Math.min(recent, contrast(z, other));
  if (!library.length) archive = 0;
  if (!judge.seen.length) recent = archive;
  if (aim) return archive + .6 * recent + .19 * (z[aim[0]] - z[aim[1]]);
  return .45 * archive + .8 * recent + .15 * Math.min(0, judge.taste(z));
}

// A forecast outside the library can still grow into something familiar.
// Compare measured behavior, excluding the twelve hidden gait coordinates.
// If none clears these distances, let the tour take an ordinary stop.
export function distinctive(z, library, seen) {
  return library.every(p => contrast(p, z) >= .40) && seen.every(p => contrast(p, z) >= .45);
}

function choose(items, weights, rng) {
  let r = rng() * weights.reduce((s, w) => s + w, 0);
  for (let i = 0; i < items.length; i++) if ((r -= weights[i]) <= 0) return items[i];
  return items[items.length - 1];
}

const trip = (ask, saved) => ({ from: ask.from, shown: ask.from, to: ride27(saved, ask.seed, ask.starts), saved,
  seed: ask.seed, starts: ask.starts, departure: 0 });

const crossing = (ask, saved) => transitionScore(trip(ask, saved), transitionWeights);

// One optional extra draw keeps a single recommendation bounded, even in
// a huge pool. The relative change for candidate i is .25 * (score_i -
// weighted mean score). No bonus if every crossing looks the same.
function chooseTrip(ask, all, weights, rng) {
  if (all.length > 1 && rng() < .25) {
    const proposal = choose(all, weights, rng);
    if (rng() < crossing(ask, proposal.project)) return proposal;
  }
  return choose(all, weights, rng);
}

/** Creatures to go to or to breed from: the same physics family as here, unless this is a hop. */
function company(ask, least) {
  const able = ask.pool.filter(p => p.likes > 0 && p.project.configs[0].rule.length === 80 &&
    // These lie still unless they come out of the core, and get their turn there.
    !(ask.core !== undefined && coreBorn(p.project)?.only));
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
  const weights = parents.map(p => Math.sqrt(p.likes) * pull(judge, p.z));
  const library = ask.pool.map(p => p.z), wild = !!ask.wild;
  // Risk still controls how often we go wild. Two out of three wild broods
  // explore outside the familiar range, including the occasional miss.
  const aim = wild && rng() < 2 / 3 ? direction(rng) : null;
  const score = z => wild ? strangeness(judge, z, library, aim) : appeal(judge, z, library, mood);
  // A wild one can come from anything in the pool, liked or not, and gets its
  // body from any physics family: eight in ten creatures share just one.
  const anyone = ask.pool.filter(p => p.project.configs[0].rule.length === 80), any = list => list[Math.floor(rng() * list.length)];
  const families = [...new Set(anyone.map(p => p.family))].map(f => anyone.filter(p => p.family === f));
  const pick = () => any(anyone), body = () => any(rng() < 0.5 ? any(families) : anyone);

  const good = [];
  for (let n = 0; n < brood; n++) {
    let child;
    if (wild) child = conceiveWild(pick, body, rng, !!aim);
    else {
      const a = choose(parents, weights, rng), b = choose(parents, weights, rng);
      child = conceive(a.project, b.project, rng);
      child.parents = a === b || child.how === 'mutation' ? [a.name] : [a.name, b.name];
    }
    const c = { ...child.project.configs[0], ...child.project.world };
    const z = forecast(c);
    if (!z.every(Number.isFinite) || !lively(z, wild)) continue;
    const s = score(z);
    // A little luck, so that equals do not always come in the same order.
    if (s !== null) good.push({ ...child, c, z, score: s + 0.05 * rng() });
  }
  for (const x of good) if (ride27(x.project, ask.seed, ask.starts) !== x.project) x.score -= wild ? DETOUR / 2 : DETOUR;
  good.sort((x, y) => y.score - x.score);
  const finalists = [];
  for (const x of good) {
    if (finalists.every(f => distance(f.z, x.z) > APART)) finalists.push(x);
    if (finalists.length === (wild ? WILD_FINALISTS : FINALISTS)) break;
  }

  const grown = [];
  let tried = 0;
  for (const x of finalists) {
    const spent = Date.now() - began;
    if (grown.length === ENOUGH || spent > (aim ? FAR_LIMIT : LIMIT) || (grown.length && spent > PATIENCE)) break;
    tried++;
    // For a far brood, skip an expensive path rehearsal until growth has
    // confirmed an outlier. Ordinary births still check the path first.
    const route = aim ? null : foresee(trip(ask, x.project), WHOLE);
    if (route && (!route.good || !route.turn.share)) continue;
    const traits = grow(x.c, { seed: 1 + Math.floor(rng() * 1e6) });
    if (!traits) continue;
    const z = portrait(traits, x.c), s = lively(z, wild) ? score(z) : null;
    if (s === null || (aim && !distinctive(z, library, judge.seen))) continue;
    const { good: smooth, turn } = route ?? foresee(trip(ask, x.project), WHOLE);
    if (smooth && turn.share) grown.push({ ...x, turn, forecast: x.z, z, score: s });
  }
  // Only break close contests between viable tame births. Keep wild
  // exploration independent of this preference.
  if (!wild && grown.length > 1) {
    for (const child of grown) child.score += .08 * crossing(ask, child.project);
  }
  const x = grown.sort((x, y) => y.score - x.score)[0];
  return x ? { project: x.project, wild, how: x.how, amount: x.amount, parents: x.parents, z: x.z, forecast: x.forecast, turn: x.turn,
    score: x.score, taste: judge.taste(x.z), doubt: judge.doubt(x.z), familiar: judge.familiarity(x.z),
    passed: good.length / brood, tried, grown: grown.length, ms: Date.now() - began } : null;
}

/**
 * The next stop after `ask.from`. `ask` is { pool: [{ key, name, project,
 * likes, family, z }], family, hop, fresh, wild, votes, seen, leaving, from, seed,
 * starts }. With `fresh`, a newborn if one turns out well,
 * and with `wild` a far stranger one. Otherwise the
 * judge's pick from the pool, and its next pick if the planner's trip goes
 * still. Returns { born } or { key, turn }, with the names passed over.
 */
export function nextStop(ask, grow, rng = Math.random) {
  const judge = new Judge(ask);
  // The outgoing save can differ from its Path 27 stand-in. Exclude all
  // copies from the next destination, but keep them as potential parents.
  const leaving = ask.pool.find(p => p.key === ask.leaving)?.project ?? ask.from;
  const pool = ask.pool.filter(p => p.key !== ask.leaving && !sameCreature(p.project, leaving));
  if (ask.core) {
    // Nothing to rehearse: there is no crossing. Any physics family will do.
    const clumps = pool.filter(p => p.likes > 0 && coreBorn(p.project));
    if (clumps.length) return { key: choose(clumps, clumps.map(p => p.likes * pull(judge, p.z)), rng).key, core: true, turn: { share: 1, order: 0 }, passedOver: [] };
  }
  if (ask.fresh && grow) {
    const born = breed(ask, judge, grow, rng);
    if (born && !sameCreature(born.project, leaving)) return { born, turn: born.turn, passedOver: [] };
  }
  const all = company({ ...ask, pool }, 1);
  const weights = all.map(p => p.likes * pull(judge, p.z)), passedOver = [];
  let best = null;
  for (let n = 0; n < TRIES && all.length; n++) {
    const p = chooseTrip(ask, all, weights, rng), i = all.indexOf(p);
    const { good, turn, cost } = foresee(trip(ask, p.project));
    const stop = { key: p.key, turn, passedOver: [...passedOver] };
    if (good) return stop;
    if (!best || cost < best.cost) best = { cost, stop };
    passedOver.push(p.name);
    all.splice(i, 1); weights.splice(i, 1);
  }
  return best && { ...best.stop, passedOver };
}
