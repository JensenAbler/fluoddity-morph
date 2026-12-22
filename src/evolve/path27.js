// Path 27 is Path 26's ride with a different ending. Path 26 swaps a creature
// that might brake for a gliding stand-in, and that left the older library
// moving alike. Here the ride still runs between the stand-ins, and around
// each arrival the difference between the stand-in and the save is eased back
// in, then out again on the way to the next one.
//
// How much comes back is measured, not guessed. `rehearse` plays the arrival in
// a small simulation and keeps the largest share of the saved creature that
// does not stop the particles. A creature that would stall keeps its stand-in.
// So does one that is lively as saved but cannot be reached from a glide
// without a dead stretch in between.
import { makeProject } from '../project/project.ts';
import { planPath26, target26 } from './path26.js';
import { response } from './motionWindow.js';
import { Field, MAX_COHORTS, WINDOW, twistsFor } from './trial27.js';

/** The share of a leg over which a creature turns into itself, and back. */
export const SPAN = 0.36;
/** Shares of the saved creature to try, most first. Zero needs no rehearsal. */
export const SHARES = [1, 0.8, 0.6, 0.4, 0.2];

const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (6 * x - 15) + 10);
/** How far into a turn `t` of a leg is: 0 along the ride, 1 at the arrival. */
export const arriving = t => (t - 1 + SPAN) / SPAN;
export const leaving = t => (SPAN - t) / SPAN;

const LEAD = 0.65;
/**
 * How far the drive and the strafe have turned, level at both ends. Together
 * (order 0), strafe leading (1) or drive leading (2): a different way around
 * the point where the two cancel out and nothing moves.
 */
export function lanes(x, order) {
  if (!order) { const w = smooth(x); return [w, w]; }
  const first = smooth(x / LEAD), second = smooth((x - 1 + LEAD) / LEAD);
  return order === 1 ? [second, first] : [first, second];
}

export const NONE = { share: 0, order: 0 };
const same = (a, b) => a === b || (a.mutationScale === b.mutationScale && a.rule.every((v, i) => v === b.rule[i]));
const hue = c => c.colorOffset + c.colorSensitivity * response(c)[2];

/** `ride` moved `share` of the way to `saved`. The empty-trail hue stays put. */
export function toward(ride, saved, share) {
  const a = ride.configs[0], b = saved.configs[0];
  if (share <= 0 || same(a, b)) return ride;
  const c = { ...a, rule: a.rule.map((v, i) => v + share * (b.rule[i] - v)),
    mutationScale: a.mutationScale + share * (b.mutationScale - a.mutationScale) };
  c.colorOffset += hue(a) - hue(c);
  return makeProject({ ...ride, configs: [c, ...ride.configs.slice(1)] });
}

export { target26 as ride27 };

/**
 * `from` and `to` are stand-ins (see `ride27`), `shown` is what is on screen as
 * the leg begins, and `saved` the creature ahead. `at(t, turn)` takes the share
 * and order that rehearsal allowed for `saved`. `departure` is the order the
 * creature being left was turned into, played backward.
 */
export function planPath27(from, shown, to, saved, starts, departure = 0) {
  const path = planPath26(from, to, starts);
  if (!path) return null;
  const a = from.configs[0], x = shown.configs[0], b = to.configs[0], y = saved.configs[0];
  const departs = !same(a, x), arrives = !same(b, y);
  const mutation = (t, turn = NONE) => a.mutationScale + t * (b.mutationScale - a.mutationScale) +
    smooth(leaving(t)) * (x.mutationScale - a.mutationScale) +
    turn.share * smooth(arriving(t)) * (y.mutationScale - b.mutationScale);
  return {
    code: path.code.replace(/^26-/, '27-'), via: null, arrives, mutation,
    at(t, turn = NONE) {
      const base = path.at(t);
      const out = departs && t < SPAN, back = arrives && turn.share > 0 && t > 1 - SPAN;
      if (!out && !back) return base;
      const p = out ? lanes(leaving(t), departure) : [0, 0], q = back ? lanes(arriving(t), turn.order) : [0, 0];
      const c = base.configs[0];
      const next = { ...c, mutationScale: mutation(t, turn), rule: c.rule.map((v, i) => {
        const k = i % 8 === 6 ? 1 : 0;
        return v + p[k] * (x.rule[i] - a.rule[i]) + turn.share * q[k] * (y.rule[i] - b.rule[i]);
      }) };
      next.colorOffset += hue(c) - hue(next);
      return makeProject({ ...base, configs: [next, ...base.configs.slice(1)] });
    },
  };
}

// The rehearsal plays the end of this very trip at one tick a frame: the last
// of the ride, the turn, a pause on the creature, and the turn back out.
const LEG = 1500, FROM = 0.4;
const RIDE = Math.round((1 - FROM) * LEG), PAUSE = 5 * WINDOW, OUT = Math.round(SPAN * LEG), SETTLE = 10 * WINDOW;
/** Share of particles, and of any one cohort, that may be still in a window. */
const STILL = 0.35, GROUP_STILL = 0.6;
/** Share of any one cohort that may go from travel to rest between windows. */
const STOP = 0.2;
const HISTORIES = [1, 2, 3];
const KEYS = ['all', 'still', 'stop'];

/**
 * One history of the end of a trip, or of all of it when `from` is 0. `worst`
 * covers the turn and what follows, and `way` everything since the start.
 */
function perform(trip, path, turn, history, limit, from = FROM) {
  const { to, saved, seed } = trip, ride = Math.round((1 - from) * LEG);
  const field = new Field(history), worst = { all: 0, still: 0, stop: 0 }, way = { all: 0, allStop: 0 };
  let twists = [], state = null;
  const show = p => {
    const c = p.configs[0];
    if (twists.length !== Math.max(1, c.cohorts)) twists = twistsFor(seed, c.cohorts);
    state = { ...c, ...p.world };
  };
  const b = to.configs[0], y = saved.configs[0];
  for (let k = 1 - SETTLE; k <= ride + PAUSE + OUT; k++) {
    if (k <= 1) show(path.at(from, turn));
    // The planner moves slowly. Every other tick is plenty.
    else if (k <= ride) { if (k % 2 === 0) show(path.at(from + k / LEG, turn)); }
    else if (k > ride + PAUSE && k % 2 === 0) {
      const q = lanes((ride + PAUSE + OUT - k) / OUT, turn.order);
      state = { ...state, rule: b.rule.map((v, i) => v + turn.share * q[i % 8 === 6 ? 1 : 0] * (y.rule[i] - v)) };
    }
    if (!field.step(state, state.rule, twists)) return null;
    if (k % WINDOW) continue;
    const m = field.close(twists.length);
    if (k > 0) for (const key of ['all', 'allStop']) way[key] = Math.max(way[key], m[key]);
    // Before the turn begins the two rides are one and the same.
    if (k < ride - OUT) continue;
    for (const key of KEYS) worst[key] = Math.max(worst[key], m[key]);
    if (limit && !within(worst, limit)) break;
  }
  return { worst, way };
}

const within = (m, limit) => KEYS.every(k => m[k] <= limit[k]);

/** The worst moment of an arrival over several starting fields. Null: it blew up. */
export function audition(trip, turn = NONE, limit = null, path = route(trip)) {
  const worst = { all: 0, still: 0, stop: 0 };
  for (const h of HISTORIES) {
    const run = perform(trip, path, turn, h, limit);
    if (run === null) return null;
    for (const k of KEYS) worst[k] = Math.max(worst[k], run.worst[k]);
    if (limit && !within(worst, limit)) return worst;
  }
  return worst;
}

const route = t => planPath27(t.from, t.shown, t.to, t.saved, t.starts, t.departure);
const WHOLE = { share: 1, order: 0 };
const playable = (trip) => trip.to.configs[0].rule.length === 80 &&
  Math.max(trip.to.configs[0].cohorts, trip.from.configs[0].cohorts) <= MAX_COHORTS;

/** The largest of `shares` that keeps the arrival about as lively as the stand-in did, `now`. */
function comeback(trip, path, now, shares) {
  if (same(trip.to.configs[0], trip.saved.configs[0])) return WHOLE;
  // Some stand-ins have quiet patches of their own. Do not ask the save to be
  // livelier than Path 26 on the same trip. Where Path 26 itself mostly stops
  // here, this cannot tell better from worse.
  if (!now || now.all > 0.5) return NONE;
  const limit = { all: Math.max(STILL, now.all), still: Math.max(GROUP_STILL, now.still), stop: Math.max(STOP, now.stop) };
  for (const share of shares) for (const order of [0, 1, 2]) {
    const m = audition(trip, { share, order }, limit, path);
    if (m && within(m, limit)) return { share, order };
  }
  return NONE;
}

/** The largest share of `saved` that keeps everything moving, and in which order. */
export function rehearse(trip) {
  if (same(trip.to.configs[0], trip.saved.configs[0])) return WHOLE;
  const path = playable(trip) ? route(trip) : null;
  return path ? comeback(trip, path, audition(trip, NONE, null, path), SHARES) : NONE;
}

/** A trip is a bad one if this many particles are ever at rest, or stop within a quarter of a second. */
const BAD = { all: 0.5, allStop: 0.2 };

/**
 * Play a trip from start to finish before anyone commits to it. `good` is
 * whether Path 26's ride gets there without stalling, `turn` how much of the
 * saved creature can come back at the end, and `cost` how bad a bad one is.
 *
 * Checked against 273 legs of the studio's evolver played on a field 16 times
 * the size: it turns down 30% of trips, and 21 of the 25 on which particles
 * came to a stop. `shares` are the ones worth trying, most first.
 */
export function foresee(trip, shares = SHARES) {
  const whole = same(trip.to.configs[0], trip.saved.configs[0]);
  const path = playable(trip) ? route(trip) : null;
  if (!path) return { good: true, turn: whole ? WHOLE : NONE, cost: 0 };
  const now = { all: 0, still: 0, stop: 0 };
  for (const h of HISTORIES) {
    const run = perform(trip, path, NONE, h, null, 0);
    if (run === null) return { good: false, turn: NONE, cost: 9 };
    if (run.way.all > BAD.all || run.way.allStop > BAD.allStop) return { good: false, turn: NONE, cost: run.way.all + 2 * run.way.allStop };
    for (const k of KEYS) now[k] = Math.max(now[k], run.worst[k]);
  }
  return { good: true, turn: comeback(trip, path, now, shares), cost: 0 };
}
