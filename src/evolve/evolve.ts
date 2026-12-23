/**
 * Auto-evolve: let the simulation wander through the space between the
 * creatures you have liked.
 *
 * A port of the idea behind `multi-phase-field.html`, re-cut for Fluoddity:
 *
 *   - THE ATTRACTOR POOL is your liked states, each weighted by its likes
 *     (the `slowWaveAttractor`-pushed-three-times trick, made explicit).
 *   - EVERY GENE HAS ITS OWN CLOCK. A gene is one of the rule's 10 Fourier
 *     centers (8 floats that move together) or one continuous setting. There
 *     are no fixed glacial/slow/fast layers: each gene has a SPEED RANK in
 *     [0,1] that maps onto a duration between `minSeconds` and `maxSeconds`.
 *   - THE SPEED DISTRIBUTION CAN BE STATIC (who is slow and who is fast is
 *     fixed) or FLUID (every rank random-walks on its own, much slower clock,
 *     so the sensor that was glacial can wake up and become the fast thing).
 *   - IT COMMITS TO A DIRECTION, WITH MOMENTUM (after Tunnel Evolve's
 *     spring system). A single TARGET POINT glides along the line between two
 *     favorites -- the focus and another -- at a steady pace, running past
 *     both ends as `exploration` rises, turning back or onto a new line when
 *     it reaches an end. Every gene is a critically damped SPRING chasing that
 *     moving point: velocity carries through every change of target, so
 *     nothing ever snaps, stops and starts. Slow genes lag far behind the
 *     point, fast ones track it closely; the whole creature heads the same
 *     way. (Earlier versions eased each gene between independent waypoints --
 *     zero velocity at every one -- which read as hesitant.)
 *   - THE RULE IS ON A LEASH. Rule genes never random-walk freely -- that finds
 *     dead creatures. Each new rule target is some attractor's gene plus a
 *     small perturbation, so the creature only ever wanders between and just
 *     beyond things you liked. When `coherence` is high, genes tend to aim at
 *     the same attractor (whole-creature moves); when low, genes from
 *     different favorites recombine.
 *
 * Attractors are expected BAKED: mutation scale 0, the rule being the one the
 * particles actually obeyed (see `bake` in the Orchestrator). That keeps the
 * GPU's mutation -- seeded by hashing the rule itself, and so chaotic under
 * blending -- out of the picture entirely.
 *
 * Pure: no GPU, no DOM. `rng` is injectable for tests.
 */

import { Core, Pace, type CoreView } from './core.ts';
import { coreBorn } from '../creatures/coreBorn.js';
import { sameCreature } from '../creatures/identity.ts';
import { gathering } from './gathering.ts';
import type { SimulationConfig, WorldSettings } from '../particleSystem/config.ts';
import { BC, IC } from '../particleSystem/config.ts';
import { type Project, makeProject } from '../project/project.ts';
import { blendCenter } from '../project/ruleBlend.ts';
import { planTour22, type Tour22Path } from './tour22.js';
import { planPath23 } from './path23.js';
import { planPath24 } from './path24.js';
import { planPath25, passingTarget } from './path25.js';
import { planPath26, target26 } from './path26.js';
import { NONE, SPAN, planPath27, ride27, toward, type Path27, type Trip, type Turn } from './path27.js';
import type { Ask, Member, Newborn } from '../creatures/breeder.js';

export const RULE_GENES = 10;
const FLOATS_PER_CENTER = 8;

/** A continuous setting that evolves, with its slider range (`settingsSpec.ts`). */
interface ScalarSpec {
  readonly field: string;
  readonly source: 'config' | 'world';
  readonly lo: number;
  readonly hi: number;
  readonly label: string;
  /** Rough family, for the "layers" speed preset and the gene chart's colors. */
  readonly family: 'sensor' | 'force' | 'color' | 'trail' | 'mutation';
}

export const SCALARS: readonly ScalarSpec[] = [
  { field: 'sensorGain', source: 'config', lo: 0, hi: 8, label: 'gain', family: 'sensor' },
  { field: 'sensorAngle', source: 'config', lo: -1, hi: 1, label: 'angle', family: 'sensor' },
  { field: 'sensorDistance', source: 'config', lo: 0, hi: 5, label: 'distance', family: 'sensor' },
  { field: 'globalForceMult', source: 'config', lo: 0, hi: 1, label: 'force', family: 'force' },
  { field: 'drag', source: 'config', lo: 0, hi: 1, label: 'drag', family: 'force' },
  { field: 'strafePower', source: 'config', lo: 0, hi: 0.5, label: 'strafe', family: 'force' },
  { field: 'axialForce', source: 'config', lo: -2, hi: 2, label: 'axial', family: 'force' },
  { field: 'lateralForce', source: 'config', lo: -2, hi: 2, label: 'lateral', family: 'force' },
  { field: 'colorSensitivity', source: 'config', lo: -1, hi: 1, label: 'hue amt', family: 'color' },
  { field: 'colorOffset', source: 'config', lo: 0, hi: 1, label: 'hue', family: 'color' },
  { field: 'trailPersistence', source: 'world', lo: 0.5, hi: 0.999, label: 'persist', family: 'trail' },
  { field: 'trailDiffusion', source: 'world', lo: 0, hi: 1, label: 'diffuse', family: 'trail' },
  // How big each cohort's twist on the rule is. Carried so multi-cohort saves
  // keep their spread of behaviours; the twists themselves are steady while
  // evolving (a negative seed -- see `current` and `rule.wgsl`).
  { field: 'mutationScale', source: 'config', lo: 0, hi: 1, label: 'mutation', family: 'mutation' },
];

export type GeneFamily = 'rule' | 'physics' | 'color' | 'trail';

/**
 * One gene: something that moves on ONE clock. Either a rule Fourier center
 * (8 floats) or a group of settings.
 *
 * THE PHYSICS SETTINGS ARE ONE GENE. The log showed the freezes: gain and drag
 * raced toward Pebbles (which keeps little velocity and makes up for it with a
 * big force) while force -- on a slower clock -- was still near Indigo's small
 * value. Sensor, force and drag only work in the combinations real creatures
 * use them, so they now travel together, staying on the line between two
 * working presets instead of mixing one preset's drag with another's force.
 */
interface GeneDef {
  readonly label: string;
  readonly family: GeneFamily;
  /** Index of the first rule float, for a rule gene. */
  readonly ruleStart: number | null;
  /** The settings this gene carries, for a settings gene. */
  readonly fields: readonly ScalarSpec[];
}

const field = (name: string): ScalarSpec => SCALARS.find((x) => x.field === name)!;

export const GENES: readonly GeneDef[] = [
  ...Array.from({ length: RULE_GENES }, (_, i) => ({
    label: `rule ${i + 1}`,
    family: 'rule' as const,
    ruleStart: i * FLOATS_PER_CENTER,
    fields: [],
  })),
  {
    label: 'physics',
    family: 'physics',
    ruleStart: null,
    fields: SCALARS.filter((x) => x.family === 'sensor' || x.family === 'force'),
  },
  { label: 'hue amt', family: 'color', ruleStart: null, fields: [field('colorSensitivity')] },
  { label: 'hue', family: 'color', ruleStart: null, fields: [field('colorOffset')] },
  { label: 'persist', family: 'trail', ruleStart: null, fields: [field('trailPersistence')] },
  { label: 'diffuse', family: 'trail', ruleStart: null, fields: [field('trailDiffusion')] },
  { label: 'mutation', family: 'rule', ruleStart: null, fields: [field('mutationScale')] },
];

export const GENE_COUNT = GENES.length;
const MUTATION_GENE = GENES.findIndex((g) => g.label === 'mutation');
/**
 * Path mode: how far either side of a leg's midpoint (as a fraction of the
 * leg's time) the cohort twists take to melt away and to come back when the
 * cohort count changes. 0.2 = 40% of the leg, 30 s at the default stride.
 */
const COHORT_MELT_HALF_WIDTH = 0.2;
/** Breathe mode: a big breath lasts this many ordinary breaths. */
const BIG_BREATH_STRETCH = 1.5;
/** Breathe mode: seconds of stillness on the way up that top a breath out. */
const BREATH_TOPOUT_COLD_SECONDS = 1;
/**
 * Breathe mode: seconds a breath must climb before it may top out. A safety
 * net: even if the stillness sensor is fooled, a favorite can never burn
 * through its breaths in an instant.
 */
const BREATH_MIN_CLIMB_SECONDS = 4;
/** Breathe mode: fraction of a breath cohort colour takes to fade out / in. */
const BREATH_COLOR_FADE = 0.15;
/**
 * [rule gene, float within it] of the six rule floats `mutate_rule` hashes a
 * save's twist seed from: centers[4].frequency.xy, centers[7].amplitude.yx,
 * centers[1].frequency.zw (each center is frequency(4) then amplitude(4)).
 */
const HASH_LANES: readonly (readonly [number, number])[] = [
  [4, 0], [4, 1], [7, 5], [7, 4], [1, 2], [1, 3],
];

export function geneFamily(i: number): GeneFamily {
  return GENES[i]!.family;
}
export function geneLabel(i: number): string {
  return GENES[i]!.label;
}

/** Read a setting from the config or the world. */
function readField(project: Project, spec: ScalarSpec): number {
  const record = (spec.source === 'config' ? project.configs[0]! : project.world) as unknown as Record<
    string,
    number
  >;
  return record[spec.field] ?? 0;
}

/**
 * A creature's PHYSICS FAMILY: which way its sideways push and its sensors
 * point, and whether it has a forward engine at all.
 *
 * Presets cluster into a few such families, and blending in a straight line
 * between two families passes through ZERO for whatever flips sign: sensors
 * pointing dead ahead (can't steer), no sideways push, no engine. The telemetry
 * showed lines across families going cold 28% of the time against 9% within one
 * -- most freezes were the drift passing through those switched-off in-between
 * states. Within a family nothing changes sign, so a straight blend is safe.
 */
export function familyOf(project: Project): string {
  const c = project.configs[0]!;
  const sign = (v: number): string => (v > 0 ? '+' : v < 0 ? '-' : '0');
  const engine = Math.abs(c.axialForce) >= 0.06 ? 'E' : 'e';
  // TWO PHYSICS REGIMES OF THEIR OWN, past the slider ranges: negative drag
  // (Slower, Buttons, Torpedo) and gain far beyond the slider's 8 (Slower 17,
  // Dunes 144 -- the dozen saves just over 8 are not a different regime).
  const regime = `${c.drag < 0 ? 'D' : ''}${c.sensorGain > 12 ? 'G' : ''}`;
  return `${sign(c.lateralForce)}${sign(c.sensorAngle)}${engine}${regime}`;
}

/**
 * Path mode: half the width (as a fraction of the leg's time) of the jump
 * physics makes between two families. 0.05 = 10% of the leg, 7.5 s at the
 * default stride: the creature hops over the in-between physics rather than
 * lingering in it.
 */
const HOP_HALF_WIDTH = 0.05;

function hopEase(u: number): number {
  const t = clamp((u - 0.5 + HOP_HALF_WIDTH) / (2 * HOP_HALF_WIDTH), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Path mode's clamp: the slider range, WIDENED to take in both ends of the leg,
 * so a favorite whose physics lies past a slider (Slower's gain of 17) is
 * reached as it is, not squeezed into range.
 */
function clampPath(i: number, x: number[], a: readonly number[], b: readonly number[]): void {
  GENES[i]!.fields.forEach((spec, k) => {
    const lo = Math.min(spec.lo, a[k] ?? spec.lo, b[k] ?? spec.lo);
    const hi = Math.max(spec.hi, a[k] ?? spec.hi, b[k] ?? spec.hi);
    x[k] = clamp(x[k]!, lo, hi);
  });
}

export interface Attractor {
  readonly key: number;
  readonly name: string;
  /** Baked: one config at mutation scale 0. */
  readonly project: Project;
  readonly likes: number;
}

export type SpeedMode = 'static' | 'fluid';

/**
 * How the creature moves.
 *
 *   path27   Path 26's ride, but each creature turns into its saved self around
 *            the arrival, as far as a rehearsal says it can without stopping.
 *   path     Path 26: one learned motion model selects a continuous route.
 *   path25   Use the previous shared model without cohort forecasting.
 *   path24   Use Path 24 to ease group stops, starts and changes of direction.
 *   path23   Rank routes with the Path 23 motion model.
 *   tour22   Use the unchanged Tour 22 route for comparison.
 *   classic  The original Path blend with a wander bump and quick family hops.
 *   leash  The older design: each gene is a spring chasing a target point on
 *          its own clock. Momentum, but the target leaves each favorite before
 *          the slow genes catch up, so favorites are passed near, never reached.
 *   breathe  AN AUTOPILOT FOR VARIETY. Sit on one favorite and breathe its
 *          mutation slowly out (0 -> `breathPeak`) and back to 0; at 0 -- where
 *          every roll looks the same -- re-roll the mutations, and breathe out
 *          again into a fresh variation. Every `bigEvery` breaths, a big breath
 *          out to `bigPeak`: at its most staticky, glide to another favorite
 *          underneath, where the mutation hides the change, and breathe back
 *          down on the new one. Re-rolls and hops both happen unseen.
 */
export type MotionMode = 'path27' | 'path' | 'path25' | 'path24' | 'path23' | 'tour22' | 'classic' | 'leash' | 'breathe';

/** One creature, as something to have an opinion about. */
export interface Subject {
  readonly key: number;
  readonly name: string;
  readonly project: Project;
  /** How it came to be, when it was bred during this visit. */
  readonly born: Newborn | null;
}

/** Where to go next, worked out while the last trip was still on screen. */
export interface NextStop {
  /** A creature from the pool, by key, or one that has just been bred. */
  readonly key?: number;
  /** Arrive through the core, exactly as saved. */
  readonly core?: boolean;
  readonly born?: { readonly name: string; readonly newborn: Newborn };
  /** The rehearsal's answer for this very trip, or null when it was for another. */
  readonly turn: Turn | null;
  /** Creatures whose trip went still in rehearsal, and so were passed over. */
  readonly passedOver: readonly string[];
}

/**
 * Who decides where Path 27 goes: the creature judge, with the breeder and the
 * planner's look ahead behind it (`creatures/creatures.ts`). Without a guide,
 * or when it is not ready in time, the next favorite is picked by likes.
 */
export interface Guide {
  /** How much more often than usual to visit this creature right now. */
  pull(project: Project): number;
  /** This creature has just been arrived at. */
  saw(project: Project): void;
  /** Work out the stop after `ahead`, which is where the leg that is starting goes. */
  prepare(ask: Omit<Ask, 'votes' | 'seen' | 'pool'> & { readonly ahead: Project; readonly pool: readonly Omit<Member, 'z'>[] }): void;
  /** The answer for the trip that leaves `from`, once, if it is ready. */
  take(from: Project | null): NextStop | null;
}
/**
 * Around an arrival a creature is on screen as itself. A thumb given in this
 * part of a leg is about the creature, and any other is about the transition.
 */
const STILL_HERE = 0.28;
/** How much of a leg's time a creature from the core gets after forming. */
const CORE_STAY = 0.8;
const ALREADY_THERE = 0.76;

/** The two current planners. They share fences, edges and cohort handling. */
const current = (mode: MotionMode): boolean => mode === 'path' || mode === 'path27';
/** Every mode whose route comes from a planner. */
export const PLANNED: readonly MotionMode[] = ['path27', 'path', 'path25', 'path24', 'path23', 'tour22'];

/**
 * Path 27's question about a creature it is heading for: how much of the saved
 * one can come back over its stand-in without anything stopping, and which way
 * around? The app answers from a worker (`rehearsal.ts`). Unanswered in time
 * means none.
 */
export type Rehearsal = (trip: Trip) => Turn | Promise<Turn>;

export interface EvolveSettings {
  /** See `MotionMode`. */
  motion: MotionMode;
  /** Seconds for the fastest gene to reach a new target. */
  minSeconds: number;
  /** Seconds for the slowest gene. */
  maxSeconds: number;
  /** -1..1: negative crowds genes toward fast, positive toward slow. */
  skew: number;
  mode: SpeedMode;
  /** Seconds-scale of the rank random walk in fluid mode. */
  fluidSeconds: number;
  /** 0..1: chance a gene aims at the shared focus attractor rather than its own pick. */
  coherence: number;
  /** Rule perturbation around attractors, in units of the pool's own spread. */
  ruleWander: number;
  /** Setting perturbation around attractors, as a fraction of slider range. */
  settingWander: number;
  /**
   * 0..1: how far targets range from the favorites. 0 = exactly a favorite;
   * 0.5 = anywhere between two favorites; 1 = up to half as far again past
   * either one.
   */
  exploration: number;
  /** Seconds the focus favorite holds before the drift turns toward another. */
  focusSeconds: number;
  /** Seconds for the target point to glide from one favorite to the other. */
  strideSeconds: number;
  /**
   * 0..1: chance that a change of focus jumps to a different physics family.
   * Within a family the drift blends freely; a jump is deliberate and quick.
   */
  familyHop: number;
  /**
   * 0..1, path mode: the S-curve of each leg. 0 = constant speed. Higher =
   * longer at each favorite, a quicker crossing between them (the middle is
   * the steep part), easing out of one favorite and into the next.
   */
  linger: number;
  /** Extra easing on top of the learned timing. Zero plays the original curve. */
  tourLinger: number;
  /** 0..1, Path 27: the share of destinations that are creatures nobody has seen before. */
  newCreatures: number;
  /** 0..1, Path 27: the share of new creatures that are wild, bred to be unlike anything seen lately. */
  risk: number;
  /** 0..1, Path 27: the share of stops that are born from the core (`core.ts`): creatures that only live when they start from a dense clump. */
  cores: number;
  /** Breathe mode: seconds for one ordinary breath out and back in. */
  breathSeconds: number;
  /** Breathe mode: how far an ordinary breath takes the mutation scale. */
  breathPeak: number;
  /** Breathe mode: how far a big breath -- the one that hops -- takes it. */
  bigPeak: number;
  /** Breathe mode: every how many breaths is a big one (0 = stay put). */
  bigEvery: number;
  /**
   * Breathe mode, 0..1: how much consecutive breaths OVERLAP. 0 = each breath
   * comes all the way back to the favorite before the next sets out (straight
   * out and back, a plus sign). Higher = the next breath starts while the last
   * is still coming down, so the way from one mutation to the next swings PAST
   * the favorite, nearer the higher this is; 1 = straight across, mutation to
   * mutation, never near it.
   */
  orbit: number;
  /**
   * Breathe mode: turn a breath back as soon as the colours collapse below
   * this spread (0..1, see `Temperature.colorSpread`) -- one hue comes before
   * stillness. 0 = off. Not applied on a favorite that is one colour anyway.
   */
  colorFloor: number;
  /**
   * Seconds for colors to settle on a new favorite's palette. Color follows
   * the FOCUS favorite on this slow clock, not the moving line -- the log had
   * "worn out from how fast and often the color changes".
   */
  colorSeconds: number;
}

export const DEFAULT_SETTINGS: EvolveSettings = {
  // Path by default (Jensen, Nov 20 2026), was Breathe. Path 27 since Dec 21.
  motion: 'path27',
  // Quick enough to SEE on first press: the rule genes (glacial in the layered
  // arrangement) take ~25s to reach a favorite rather than over a minute.
  minSeconds: 3,
  maxSeconds: 30,
  skew: 0,
  mode: 'fluid',
  fluidSeconds: 120,
  // 1: every gene follows the shared line. The log read lower values as
  // mosaics that never commit; recombination is still a slider away.
  coherence: 1,
  ruleWander: 0.1,
  settingWander: 0.03,
  exploration: 0.6,
  focusSeconds: 45,
  strideSeconds: 75,
  colorSeconds: 240,
  familyHop: 0.15,
  linger: 0.4,
  tourLinger: 0,
  newCreatures: 0.5,
  risk: 0.5,
  cores: 0.25,
  breathSeconds: 40,
  breathPeak: 0.5,
  bigPeak: 4,
  // BIG BREATHS ARE RETIRED (Jensen, Oct 29): a like is how a new center is
  // chosen now. 0 = never; the mechanism is left dormant, off by default.
  bigEvery: 0,
  orbit: 0.4,
  // Jensen's pick (Oct 30); prune more rather than less.
  colorFloor: 0.08,
};

/**
 * Seconds for the physics to cross from one family to another on a hop. Short
 * on purpose: the switched-off states between families are passed THROUGH, a
 * scene change, never lingered in. The rule keeps blending at its own pace.
 */
const HOP_SECONDS = 2.5;

/** While cold, the target point moves this many times faster -- out of the freeze. */
const COLD_SPEEDUP = 3;
/**
 * Path mode: the share of each leg, centred on its midpoint, during which the
 * world's edges are RESET. Was 0.8 (u 0.1..0.9); halved to 0.4 (u 0.3..0.7)
 * on Dec 13 2026 because Reset edges were happening too often.
 */
export const PATH_RESET_SPAN = 0.4;
/** Cold this long and the drift turns around, back toward where it was alive. */
const COLD_TURN_SECONDS = 6;
/**
 * Still cold this long and the whole line is abandoned: a new one starts from
 * the favorite the drift was last WARM near. The third session had a line
 * (Pebbles > Rippler) frozen from end to end -- turning around only swept
 * back through more of the same.
 */
const COLD_ABANDON_SECONDS = 15;
/**
 * Seconds of attributed cold that halve a favorite's chance of being picked.
 * Learned per session: an endpoint the drift keeps freezing near gets visited
 * less, without anyone muting it by hand.
 */
const CHILL_HALF_SECONDS = 20;

/** The phase-field arrangement: rule glacial, sensors slow, forces medium, color fast. */
export function layeredRanks(): number[] {
  const byFamily: Record<GeneFamily, number> = {
    rule: 0.7,
    physics: 0.55,
    trail: 0.6,
    color: 0.9,
  };
  return Array.from({ length: GENE_COUNT }, (_, i) => byFamily[geneFamily(i)]);
}

export type Rng = () => number;

function gaussian(rng: Rng): number {
  // Box-Muller; 1 - u keeps log away from 0.
  const u = 1 - rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * The S-curve a path-mode leg follows: how far along the leg the creature is
 * when `u` of the leg's TIME has passed. linger 0 is a straight line; higher
 * values flatten both ends (time spent near the favorites) and steepen the
 * middle. linger 0.4 spends about two-thirds of every leg within 10% of a
 * favorite.
 */
export function lingerEase(u: number, linger: number): number {
  const t = clamp(u, 0, 1);
  const p = 1 + 5 * clamp(linger, 0, 1);
  const a = Math.pow(t, p);
  const b = Math.pow(1 - t, p);
  return a + b === 0 ? t : a / (a + b);
}

/** A gene's value as a flat vector (8 floats for a rule center, one per setting otherwise). */
export function geneOf(project: Project, i: number): number[] {
  const gene = GENES[i]!;
  if (gene.ruleStart !== null) {
    const start = gene.ruleStart;
    return project.configs[0]!.rule.slice(start, start + FLOATS_PER_CENTER).map((v) => v ?? 0);
  }
  return gene.fields.map((spec) => readField(project, spec));
}

/** Clamp each component of a settings gene to its slider range. */
function clampGene(i: number, x: number[], v?: number[]): void {
  const gene = GENES[i]!;
  gene.fields.forEach((spec, k) => {
    if (x[k]! < spec.lo || x[k]! > spec.hi) {
      x[k] = clamp(x[k]!, spec.lo, spec.hi);
      if (v !== undefined) v[k] = 0;
    }
  });
}

/**
 * Weighted pick by likes. ♥0 MUTES an attractor: it stays in the list but is
 * never chosen (unless everything is muted, when the pick falls back to even).
 */
export function pickAttractor(pool: readonly Attractor[], rng: Rng): Attractor | null {
  if (pool.length === 0) return null;
  const weight = (a: Attractor): number => Math.max(0, a.likes);
  const total = pool.reduce((s, a) => s + weight(a), 0);
  if (total <= 0) return pool[Math.floor(rng() * pool.length)] ?? null;
  let r = rng() * total;
  for (const a of pool) {
    const w = weight(a);
    if (w <= 0) continue;
    r -= w;
    if (r <= 0) return a;
  }
  for (let i = pool.length - 1; i >= 0; i--) if (weight(pool[i]!) > 0) return pool[i]!;
  return null;
}

/**
 * Weighted pick with an extra per-attractor factor (the evolver's learned
 * "chill" -- see `Evolver.weight`). Muted (♥0) attractors stay out.
 */
export function pickWeighted(
  pool: readonly Attractor[],
  rng: Rng,
  factor: (a: Attractor) => number,
): Attractor | null {
  if (pool.length === 0) return null;
  const weight = (a: Attractor): number => Math.max(0, a.likes) * factor(a);
  const total = pool.reduce((s, a) => s + weight(a), 0);
  if (total <= 0) return pickAttractor(pool, rng);
  let r = rng() * total;
  for (const a of pool) {
    const w = weight(a);
    if (w <= 0) continue;
    r -= w;
    if (r <= 0) return a;
  }
  for (let i = pool.length - 1; i >= 0; i--) if (weight(pool[i]!) > 0) return pool[i]!;
  return null;
}

/** Map a speed rank onto seconds, honoring min/max and skew. */
export function durationFor(rank: number, s: EvolveSettings): number {
  const lo = Math.max(0.5, Math.min(s.minSeconds, s.maxSeconds));
  const hi = Math.max(lo, Math.max(s.minSeconds, s.maxSeconds));
  // skew in [-1,1] -> exponent in [1/4, 4]; positive pushes ranks up (slower).
  const exponent = Math.pow(4, -clamp(s.skew, -1, 1));
  const r = Math.pow(clamp(rank, 0, 1), exponent);
  return lo * Math.pow(hi / lo, r);
}

/**
 * The settings that cannot blend -- whole numbers and switches -- so they SWITCH
 * from one favorite's value to the next halfway along each leg (path mode) or
 * line (leash mode), in the quick middle of the crossing.
 */
interface Discrete {
  readonly cohorts: number;
  readonly initialConditions: number;
  readonly cohortFences: boolean;
  readonly colorByCohort: boolean;
}

function discreteOf(project: Project): Discrete {
  const c = project.configs[0]!;
  return {
    cohorts: c.cohorts,
    initialConditions: c.initialConditions,
    cohortFences: c.cohortFences,
    colorByCohort: c.colorByCohort,
  };
}

interface GeneState {
  /** Where the gene is. */
  x: number[];
  /** How fast it is moving (units per second) -- carried through every retarget. */
  v: number[];
  /**
   * The wander offset, eased toward `offsetGoal` (re-rolled per line) so a
   * new line never makes the target jump.
   */
  offset: number[];
  offsetGoal: number[];
  /** The pair this gene follows, when it is not following the shared one. */
  own: { a: Attractor; b: Attractor } | null;
}

/** Color genes never run faster than this rank: hue sweeps read as flicker. */
const COLOR_MIN_RANK = 0.85;
/** Critical damping: no overshoot of a still target, and no sloshing. */
const DAMPING_RATIO = 1;

/** Euclidean distance between two rules, each float scaled by the pool spread. */
export function ruleDistance(
  a: readonly number[],
  b: readonly number[],
  spread: readonly number[],
): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = ((a[i] ?? 0) - (b[i] ?? 0)) / (spread[i] ?? 1);
    sum += d * d;
  }
  return Math.sqrt(sum / Math.max(1, a.length));
}

export interface EvolveView {
  readonly running: boolean;
  /** Measured motion relative to this run's recent peak, and whether it is cold. */
  readonly temperature: number;
  readonly cold: boolean;
  /** `chill`: learned seconds of cold near this favorite this session. */
  readonly attractors: readonly { key: number; name: string; likes: number; chill: number }[];
  /** The favorite the drift is currently centred on. */
  readonly focusKey: number;
  readonly focusName: string;
  /** What a thumb would be about now: a creature's name, or the transition. Empty when it is just this moment. */
  readonly about: string;
  /** True while the current line is a deliberate hop between physics families. */
  readonly hopping: boolean;
  /** Nearest attractor to the live rule, and how far (in pool-spread units). */
  readonly nearestName: string;
  readonly nearestDistance: number;
  /** Per gene: rank (0 fast .. 1 slow) and progress through its current move. */
  readonly ranks: readonly number[];
  readonly progress: readonly number[];
  readonly settings: Readonly<EvolveSettings>;
  readonly ready: boolean;
  /** The exploration map (Breathe mode), by reference -- read it, never write it. */
  readonly map: Readonly<ExploreMapData>;
  /** Breath peak, the map's natural unit of distance. */
  readonly mapPeak: number;
}

/**
 * The evolver. The Orchestrator owns one, feeds it the attractor pool, and
 * calls `step(dt)` each frame while running.
 */
/**
 * THE EXPLORATION MAP (Breathe mode). Every center breathed on is a dot; the
 * live state's whole journey around each is a path. It only grows, for the
 * session. Units are MUTATION STRENGTH: a point's distance from its center is
 * the real mutation scale at that moment, exactly. Each roll (seed) is its own
 * direction in the real space, roughly perpendicular to every other, which no
 * flat picture can keep -- so each gets its own direction on screen instead,
 * stepping round by the golden angle. While two breaths overlap (Orbit) the
 * point is the sum of both, so the shape IS the orbit: spokes at 0, a curved
 * star in between, chords at 1.
 */
export interface ExploreMapData {
  readonly centers: { x: number; y: number; name: string }[];
  /** Every place the live state has been, as flat x,y pairs. */
  readonly trail: number[];
  /** Point indices where the trail jumps: a fresh start rather than a like. */
  readonly breaks: number[];
  at: { x: number; y: number } | null;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export class Evolver {
  private pool: Attractor[] = [];
  private nextKey = 1;
  private readonly exploreMap: ExploreMapData = { centers: [], trail: [], breaks: [], at: null };
  private rollCount = 0;
  private rehoming = false;
  private genes: GeneState[] = [];
  private base: Project | null = null;
  private focus: Attractor | null = null;
  private focusClock = 0;
  /** The shared line the target point glides along, and where on it it is. */
  private pair: { a: Attractor; b: Attractor } | null = null;
  /** True when the current line crosses physics families (a deliberate hop). */
  private hopping = false;
  private w = 0;
  private direction = 1;
  /**
   * Path mode's current leg: from where the creature WAS when the leg began
   * (per gene) to the favorite `to`, `u` of the way along.
   */
  private leg: {
    from: number[][];
    mode: MotionMode;
    path: Tour22Path | null;
    frame: Project | null;
    fromBoundary: number;
    fromDiscrete: Discrete;
    /** How much cohort colour was showing when the leg began (see `cohortColor`). */
    fromCohortColor: number;
    to: Attractor;
    u: number;
    /** Path 27: the creature as saved, while `to` holds its stand-in. */
    saved: Project;
    /** At the destination with no other eligible creature yet. */
    waiting?: Attractor;
    /** Where this leg set out from, as saved. */
    origin: Attractor | null;
    /** Path 27: the rehearsal's answer, whenever it lands. */
    answer: Turn | null;
    /** Path 27: the answer in force. Null until the turn begins, then fixed. */
    turn: Turn | null;
    /** Path 27: this creature is born from the core. The ride is not used. */
    core: Core | null;
    /** The previous birth owns only the outgoing playback envelope. */
    departure: Core | null;
    departingSeconds: number;
    /** What was on screen as the leg began. */
    here: Project;
  } | null = null;
  /** Path 27: the stand-in under the creature last arrived at. */
  private standIn: Project | null = null;
  /** Path 27: the way it was turned into, to be undone on departure. */
  private lastOrder = 0;
  /** Path 27: who picks the creatures. */
  guide: Guide | null = null;
  /** Path 27: the guide's answer for the leg about to start. */
  private planned: NextStop | null = null;
  /** Newborns visited or on the way, by key. They are not in the pool unless he keeps them. */
  private readonly newborns = new Map<number, Newborn>();
  /** Path 27: ask this about each creature ahead. Null keeps every stand-in. */
  rehearsal: Rehearsal | null = null;
  // A single fence can span consecutive favorites. Time it from engagement,
  // independently of the route clock, and release it immediately on exit.
  private circleAge: number | null = null;

  /** What the Orchestrator knows that the core needs. Set before every step. */
  readonly coreView: CoreView = { steps: 1, sqrtWorldSize: 1, gathered: null };
  private readonly pace = new Pace();
  /** Ticks the physics ran in the last frame, as far as this side asked for them. */
  private ran = 1;
  /** Legs since the last core birth. */
  private sinceCore = 9;
  private unfinished: Project | null = null;

  /** The core at work right now, if any. */
  get core(): Core | null {
    return this.running ? this.leg?.core ?? null : null;
  }

  /** How far into a transition the music should sound. Follow the actual
   * crossing, including the brief unfurling of a new creature. */
  get transition(): number {
    const leg = this.leg;
    if (!this.running || !leg) return 0;
    if (leg.core) return leg.core.phase === 'fall' ? Math.min(1, leg.core.clock / 2)
      : leg.core.phase === 'emerge' ? Math.max(0, 1 - leg.core.clock / 3) : 0;
    const t = clamp(Math.min(leg.u - .12, .9 - leg.u) / .25, 0, 1);
    return t * t * (3 - 2 * t);
  }

  private leashTravel = 0;

  /** One unit per creature change. A rest, gathering phase or ordinary
   * breath advances nothing. Arrivals join the two ends of a crossing. */
  get crossing(): number {
    const mode = this.settings.motion;
    if (mode === 'leash') return this.leashTravel;
    if (mode === 'breathe') {
      const b = this.breath;
      return this.arrivals + (b.next ? clamp(2 * b.t - 1, 0, 1) : 0);
    }
    const leg = this.leg;
    if (!leg || leg.mode !== mode || leg.waiting) return this.arrivals;
    return this.arrivals + (leg.core ? leg.core.unfold
      : clamp((leg.u - STILL_HERE) / (ALREADY_THERE - STILL_HERE), 0, 1));
  }

  get steps(): number { return this.stepsFor(this.coreView.steps); }

  /** Keep the speed of the outgoing creature separate from the active field. */
  stepsFor(own: number): number {
    const playback = this.running ? this.leg?.departure ?? this.leg?.core : null;
    return this.ran = playback ? playback.steps(own, this.pace.fast) : own;
  }

  /** Stopped in the middle of a fall: the creature as it was, to be shown without the pull. Once. */
  release(): Project | null {
    const p = this.unfinished;
    this.unfinished = null;
    return p;
  }

  /** 0 = manual/inactive, 2 = just outside the corners, 1 = final radius. */
  get pathCircle(): number {
    if (!this.running || !current(this.settings.motion) || this.circleAge === null) return 0;
    const t = Math.min(1, this.circleAge / 5);
    return 1 + (1 - t) ** 3 * (1 + 3 * t);
  }

  /** The cohort count, layout and cohort switches in force right now. */
  private discrete: Discrete = { cohorts: 1, initialConditions: 2, cohortFences: false, colorByCohort: false };
  /**
   * KEEP THE COHORTS YOU STARTED WITH. Steady twists (a negative seed) are
   * drawn differently from a save's own, so switching to them on the first
   * frame changed every cohort the moment Evolve began. Instead, while
   * `legacyTwists` is set the save's own seed stays in force, and the six rule
   * floats its twist seed is hashed from (`HASH_LANES`) are HELD at their
   * starting values (`hashHold`), so that seed -- and every cohort's twist --
   * holds steady while the rest of the rule moves. The first leg melts the
   * twists (as a cohort-count change does); at its midpoint, with every cohort
   * on the same rule, the switch to steady twists is invisible, and the held
   * floats are released over the leg's second half.
   */
  private legacyTwists = false;
  private hashHold: number[] | null = null;
  /** 0..1: how much of colour-by-cohort is showing (see `cohortColorMix`). */
  private cohortColor = 0;
  /** Breathe mode: the favorite being breathed on. */
  private home: Attractor | null = null;
  /**
   * The world's edge behaviour in force (path and breathe modes). Each
   * favorite's own at rest; RESET while travelling between favorites, because
   * particles respawned into the middle take up the incoming behaviour and
   * help it form (Jensen's find, from Eggs). In path mode only the middle
   * `PATH_RESET_SPAN` of each leg resets (see `stepPath`).
   */
  private boundary: number = BC.WRAP;
  /**
   * Breathe mode's state. `t` runs 0..1 through one breath (mutation 0 at both
   * ends). `seed` is this breath's roll (steady twists, written negative);
   * `legacy` keeps the starting state's own seed until the first zero, so
   * pressing Evolve changes nothing. `next`/`from` are the glide of a hop;
   * `pending` the cohort count and layout that wait for the next zero, when
   * every cohort is identical and the re-deal is unseen; `colorIn` marks the
   * breath whose start fades cohort colour back in after such a change.
   */
  private breath = {
    t: 0,
    count: 0,
    big: false,
    seed: 0.5,
    legacy: false,
    next: null as Attractor | null,
    from: null as number[][] | null,
    pending: null as Discrete | null,
    colorIn: false,
    /** 0..1 through that fade-in, on its own clock (a breath's phase can jump). */
    colorInT: 0,
    /** A big breath that topped out early descends from here, not the peak. */
    descentPeak: null as number | null,
    /**
     * Orbit: the breath before this one, still on its way down while this one
     * rises -- its own seed, phase and peak. Rendered as the second mutation
     * voice (`mutationScale2`/`mutationSeed2`). Null when nothing overlaps.
     */
    prev: null as { seed: number; t: number; peak: number; angle: number } | null,
    /** Colour spread when this breath set out; the colour floor only bites if it began above it. */
    startSpread: -1,
    /** Map: the on-screen direction of this breath's roll. */
    angle: 0,
  };

  /**
   * How much of colour-by-cohort the camera should show, 0..1: the evolver
   * fades it rather than switching it, so cohort colours never pop.
   */
  get cohortColorMix(): number {
    return this.cohortColor;
  }
  private lastSpread: number[] = [];
  /** Measured motion, from the Orchestrator's temperature probe. */
  private temperature = { relative: 1, cold: false, coldFor: 0, colorSpread: 1 };
  private arrivalCount = 0;
  private incomingSpeeds?: readonly number[];

  /** Only supplied when the user has enabled readback probes. */
  setIncomingSpeeds(speeds?: readonly number[]): void {
    this.incomingSpeeds = speeds;
  }

  /**
   * How many favorites have been arrived at. The orchestrator watches it to
   * give the stillness sensor a FRESH START at each new favorite, so a calm
   * one (Indigo Flame Society) is judged on its own motion, not against the
   * racing of the big breath it just came out of.
   */
  /** Numeric target for opt-in motion feedback. The pool remains private. */
  get destination(): Project | undefined {
    return this.running ? this.leg?.to.project : undefined;
  }

  get arrivals(): number {
    return this.arrivalCount;
  }

  /** The guide, while its opinion counts. */
  private get guiding(): Guide | null {
    return this.settings.motion === 'path27' ? this.guide : null;
  }

  /** The creature on screen as itself, or null on the road between two. */
  get subject(): Subject | null {
    const leg = this.leg;
    if (!this.running || leg?.mode !== 'path27') return null;
    const a = leg.u >= ALREADY_THERE ? { ...leg.to, project: leg.saved } : leg.u <= STILL_HERE ? leg.origin : null;
    return a && { key: a.key, name: a.name, project: a.project, born: this.newborns.get(a.key) ?? null };
  }

  /** Bring a newborn into the pool, so it comes back and can have children. */
  keep(subject: Subject): void {
    if (this.byKey(subject.key) !== null) return;
    this.pool.push({ key: subject.key, name: subject.name, project: subject.project, likes: 1 });
  }

  private arrived(): void {
    this.arrivalCount += 1;
    // Warm until the sensor's fresh reading arrives.
    this.temperature = { relative: 1, cold: false, coldFor: 0, colorSpread: 1 };
  }
  /** Whether this cold spell has already turned the drift around / abandoned the line. */
  private turnedThisSpell = false;
  private abandonedThisSpell = false;
  /** Learned cold, in seconds, attributed to each favorite (by key). */
  private readonly chill = new Map<number, number>();
  /** The favorite the drift was last near while clearly warm. */
  private warmAnchor: Attractor | null = null;
  readonly settings: EvolveSettings = { ...DEFAULT_SETTINGS };
  ranks: number[] = layeredRanks();
  running = false;
  /** False until the pool has been loaded and baked. */
  ready = false;
  private readonly rng: Rng;

  constructor(rng: Rng = Math.random) {
    this.rng = rng;
  }

  get attractors(): readonly Attractor[] {
    return this.pool;
  }

  setPool(entries: readonly { name: string; project: Project; likes: number }[]): void {
    this.pool = entries.map((e) => ({ ...e, key: this.nextKey++ }));
    if (this.focus !== null && !this.pool.some((a) => a.key === this.focus!.key)) this.focus = null;
  }

  add(name: string, project: Project, likes = 1): Attractor {
    const a: Attractor = { key: this.nextKey++, name, project, likes };
    this.pool.push(a);
    return a;
  }

  remove(key: number): void {
    this.pool = this.pool.filter((a) => a.key !== key);
    if (this.focus?.key === key) this.focus = null;
    if (this.pool.length === 0) this.running = false;
  }

  setLikes(key: number, likes: number): void {
    this.pool = this.pool.map((a) =>
      a.key === key ? { ...a, likes: Math.max(0, Math.round(likes)) } : a,
    );
  }

  rename(key: number, name: string): void {
    this.pool = this.pool.map((a) => (a.key === key ? { ...a, name } : a));
  }

  byKey(key: number): Attractor | null {
    return this.pool.find((a) => a.key === key) ?? null;
  }

  shuffleRanks(): void {
    this.ranks = this.ranks.map(() => this.rng());
  }

  resetRanks(): void {
    this.ranks = layeredRanks();
  }

  /** The per-float spread of the rule across the pool -- the leash's unit length. */
  private ruleSpread(): number[] {
    const rules = this.pool.map((a) => a.project.configs[0]!.rule);
    const n = rules.length;
    return Array.from({ length: RULE_GENES * FLOATS_PER_CENTER }, (_, j) => {
      if (n < 2) return 0.05;
      const mean = rules.reduce((s, r) => s + (r[j] ?? 0), 0) / n;
      const variance = rules.reduce((s, r) => s + ((r[j] ?? 0) - mean) ** 2, 0) / (n - 1);
      return Math.max(0.01, Math.sqrt(variance));
    });
  }

  /** The range the target point may roam along a line, from `exploration`. */
  private span(): { lo: number; hi: number } {
    const e = clamp(this.settings.exploration, 0, 1);
    // e=0: pinned to the focus favorite. e=0.5: the whole line A..B.
    // e=1: half as far again past both ends.
    return { lo: -Math.max(0, e - 0.5), hi: Math.min(1, 2 * e) + Math.max(0, e - 0.5) };
  }

  /** Another favorite -- in `a`'s physics family when there is one to be had. */
  private otherThan(a: Attractor, sameFamily = true): Attractor {
    const fam = familyOf(a.project);
    const kin = sameFamily
      ? this.pool.filter((x) => x.key !== a.key && familyOf(x.project) === fam)
      : [];
    if (kin.length > 0) {
      return pickWeighted(kin, this.rng, (x) => this.weight(x)) ?? kin[0]!;
    }
    let b = this.pick() ?? a;
    for (let tries = 0; tries < 8 && this.pool.length > 1 && b.key === a.key; tries++) {
      b = this.pick() ?? a;
    }
    return b;
  }

  /**
   * Start a new line and give genes fresh offsets. Without `from`, it runs
   * from the focus favorite to another. With `from` -- the favorite the point
   * just reached -- the journey CHAINS: it carries on from there toward the
   * focus (or, if it is already at the focus, toward someone new), so one trip
   * flows into the next instead of jumping back to a start.
   */
  private newLine(spread: readonly number[], from?: Attractor): void {
    let a: Attractor | null;
    let b: Attractor;
    if (from === undefined) {
      a = this.focus ?? this.pick();
      if (a === null) return;
      b = this.otherThan(a);
      this.w = this.span().lo;
    } else {
      a = from;
      b = this.focus !== null && this.focus.key !== from.key ? this.focus : this.otherThan(from);
      this.w = 0;
    }
    this.pair = { a, b };
    this.hopping = familyOf(a.project) !== familyOf(b.project);
    this.direction = 1;
    this.genes.forEach((g, i) => {
      // Low coherence: some genes follow a line of their own (recombination).
      g.own =
        this.rng() < this.settings.coherence
          ? null
          : (() => {
              const oa = this.pick() ?? a;
              return { a: oa, b: this.otherThan(oa) };
            })();
      g.offsetGoal = this.offsetFor(i, spread);
    });
  }

  private offsetFor(i: number, spread: readonly number[]): number[] {
    const gene = GENES[i]!;
    if (gene.ruleStart !== null) {
      const start = gene.ruleStart;
      return Array.from(
        { length: FLOATS_PER_CENTER },
        (_, k) => this.settings.ruleWander * spread[start + k]! * gaussian(this.rng),
      );
    }
    // One draw for the whole group, scaled per setting: the group shifts as a
    // piece rather than each setting jittering its own way.
    const n = gaussian(this.rng);
    // Mutation does not wander: a favorite with no twist should never grow one.
    return gene.fields.map((spec) =>
      spec.family === 'mutation' ? 0 : this.settings.settingWander * (spec.hi - spec.lo) * n,
    );
  }

  /** Feed in the latest measured temperature (see `telemetry/temperature.ts`). */
  setTemperature(t: { relative: number; cold: boolean; coldFor: number; colorSpread?: number }): void {
    this.temperature = { relative: t.relative, cold: t.cold, coldFor: t.coldFor, colorSpread: t.colorSpread ?? 1 };
    if (!t.cold) {
      this.turnedThisSpell = false;
      this.abandonedThisSpell = false;
    }
  }

  /** Learned chill discounts a favorite, and the judge has its say. */
  private weight(a: Attractor): number {
    const chill = this.chill.get(a.key) ?? 0;
    return Math.pow(0.5, chill / CHILL_HALF_SECONDS) * (this.guiding?.pull(a.project) ?? 1);
  }

  private pick(): Attractor | null {
    return pickWeighted(this.pool, this.rng, (a) => this.weight(a));
  }

  /** The endpoint of the current line the target point is nearer to. */
  private nearerEnd(): Attractor | null {
    if (this.pair === null) return null;
    return this.w < 0.5 ? this.pair.a : this.pair.b;
  }

  /** Where gene `i` is being pulled right now. */
  private targetOf(i: number, g: GeneState): number[] {
    // COLOR follows the focus favorite alone, not the line between two.
    if (GENES[i]!.family === 'color' && this.focus !== null) {
      const t = geneOf(this.focus.project, i).map((v, k) => v + (g.offset[k] ?? 0));
      clampGene(i, t);
      return t;
    }
    const pair = g.own ?? this.pair;
    if (pair === null) return g.x;
    // ON A HOP, PHYSICS DOES NOT BLEND: it heads straight for the new family
    // (and gets there in HOP_SECONDS -- see the spring below).
    if (this.hopping && g.own === null && GENES[i]!.family === 'physics') {
      const t = geneOf(pair.b.project, i).map((v, k) => v + (g.offset[k] ?? 0));
      clampGene(i, t);
      return t;
    }
    const ga = geneOf(pair.a.project, i);
    const gb = geneOf(pair.b.project, i);
    // EXPLORATION PAST THE ENDS IS FOR THE RULE ONLY. Physics settings stay
    // within the range the two favorites actually use: extrapolating drag or
    // force past a preset's value is how the particles were driven into a dead
    // stop (drag toward 0 keeps no velocity; force toward 0 pushes nothing).
    const w = GENES[i]!.ruleStart !== null ? this.w : clamp(this.w, 0, 1);
    const t = ga.map((v, k) => v + w * (gb[k]! - v) + (g.offset[k] ?? 0));
    clampGene(i, t);
    return t;
  }

  /** Effective speed rank for gene `i` (color is held slow). */
  private rankOf(i: number): number {
    const r = this.ranks[i]!;
    return geneFamily(i) === 'color' ? Math.max(r, COLOR_MIN_RANK) : r;
  }

  /** Start from `project` (or a favorite) and begin drifting. */
  start(from: Project | null, name?: string): boolean {
    if (this.pool.length === 0) return false;
    const origin = from ?? this.pick()!.project;
    this.base = origin;
    this.discrete = discreteOf(origin);
    this.cohortColor = this.discrete.colorByCohort ? 1 : 0;
    {
      const c0 = origin.configs[0]!;
      const peak = Math.max(1e-6, this.settings.breathPeak);
      this.home = { key: -1, name: '(start)', project: origin, likes: 0 };
      this.boundary = origin.world.boundaryConditions;
      this.breath = {
        // Start the breath where the starting state's mutation already is.
        t: Math.asin(Math.sqrt(clamp(c0.mutationScale / peak, 0, 1))) / Math.PI,
        count: 0,
        big: false,
        seed: Math.max(1e-3, Math.abs(c0.mutationSeed)),
        legacy: c0.mutationScale !== 0 && c0.mutationSeed >= 0,
        next: null,
        from: null,
        pending: null,
        colorIn: false,
        colorInT: 0,
        descentPeak: null,
        prev: null,
        angle: this.nextAngle(),
        startSpread: -1,
      };
    }
    {
      const c = origin.configs[0]!;
      this.legacyTwists =
        (PLANNED.includes(this.settings.motion) || this.settings.motion === 'classic') &&
        c.cohorts > 1 && c.mutationScale !== 0 && c.mutationSeed >= 0;
      this.hashHold = this.legacyTwists ? HASH_LANES.map(([gi, k]) => geneOf(origin, gi)[k]!) : null;
    }
    this.genes = Array.from({ length: GENE_COUNT }, (_, i) => {
      const x = geneOf(origin, i);
      return { x, v: x.map(() => 0), offset: x.map(() => 0), offsetGoal: x.map(() => 0), own: null };
    });
    this.focus = null;
    this.nextFocus();
    this.newLine(this.ruleSpread());
    this.leg = null;
    this.standIn = null;
    this.planned = null;
    this.circleAge = null;
    if (this.settings.motion === 'breathe') this.placeCenter(name ?? origin.name);
    this.running = true;
    return true;
  }

  /** Take the guide's choice, if it has one and that creature is still in the pool. */
  private guided(reached: Attractor): boolean {
    const stop = this.planned = this.guiding?.take(this.standIn) ?? null;
    const known = stop?.key === undefined ? null : this.byKey(stop.key);
    // The guide may be late, or the user may have edited the pool mid-trip.
    const proposed = stop?.born?.newborn.project ?? known?.project;
    if (known?.key === reached.key || (proposed && sameCreature(proposed, reached.project))) {
      this.planned = null;
      return false;
    }
    if (stop?.born) {
      const { name, newborn } = stop.born;
      this.focus = { key: this.nextKey++, name, project: newborn.project, likes: 1 };
      this.newborns.set(this.focus.key, newborn);
    } else if (known !== null && known.likes > 0) this.focus = known;
    else {
      this.planned = null;
      return false;
    }
    this.focusClock = 0;
    return true;
  }

  /**
   * Turn the drift toward another favorite (never the same one twice running).
   * Usually one in the CURRENT physics family; with chance `familyHop`, one in
   * another -- which makes the next line a deliberate hop.
   */
  private nextFocus(reached?: Attractor): void {
    const previous = reached ?? this.focus;
    // Where the drift is now: the end of the line it is heading for, or -- at
    // the very start -- the family of whatever was on screen.
    const here =
      this.pair !== null
        ? familyOf((this.direction > 0 ? this.pair.b : this.pair.a).project)
        : this.base !== null
          ? familyOf(this.base)
          : null;
    const hop = here === null || this.rng() < this.settings.familyHop;
    // Widen the family before allowing any repeat. In Path 27 use the
    // original save even when the current frame is a stand-in.
    const leaving = this.settings.motion === 'path27' ? reached?.project ?? this.base : null;
    const allMuted = !this.pool.some(x => x.likes > 0);
    const choices = leaving ? this.pool.filter(x => (allMuted || x.likes > 0) &&
      x.key !== previous?.key && !sameCreature(x.project, leaving)) : this.pool;
    const candidates = choices.filter(
      x => x.key !== previous?.key && (hop || familyOf(x.project) === here),
    );
    this.focus = pickWeighted(candidates.length ? candidates : choices, this.rng, x => this.weight(x));
    this.focusClock = 0;
  }

  stop(): void {
    if (this.core?.phase === 'fall') this.unfinished = this.leg!.here;
    this.running = false;
  }

  /**
   * MAKE `a` THE NEW CENTER, right where things are: the ♥ in Breathe mode.
   * `a` is the liked state, baked (its mutation folded into its rule), so
   * breathing restarts from zero on it with a fresh count -- the next big
   * breath is a full `bigEvery` away. Starts over exactly as `start` does,
   * except that home is the attractor itself rather than an anonymous start.
   */
  rehome(a: Attractor): boolean {
    this.rehoming = true;
    const ok = this.start(a.project, a.name);
    this.rehoming = false;
    if (!ok) return false;
    this.home = a;
    this.hopping = false;
    this.arrived();
    return true;
  }

  /** The exploration map, by reference. */
  get map(): Readonly<ExploreMapData> {
    return this.exploreMap;
  }

  /**
   * Wipe the exploration map: a save loaded from the menu starts a new map
   * (Jensen, Oct 30). If still breathing, the current favorite is its first dot.
   */
  clearMap(): void {
    const m = this.exploreMap;
    m.centers.length = 0;
    m.trail.length = 0;
    m.breaks.length = 0;
    m.at = null;
    if (this.running && this.settings.motion === 'breathe') this.placeCenter(this.home?.name ?? 'start');
  }

  private nextAngle(): number {
    return this.rollCount++ * GOLDEN_ANGLE;
  }

  /**
   * A new center on the map. A like (rehome) puts it exactly where the live
   * state is on the path -- the liked state IS that point. A fresh start sits
   * clear of everything so far, and the trail breaks to it.
   */
  private placeCenter(name: string): void {
    const m = this.exploreMap;
    let x = 0;
    const y = 0;
    if (this.rehoming && m.at !== null) {
      m.centers.push({ x: m.at.x, y: m.at.y, name });
      m.trail.push(m.at.x, m.at.y);
      return;
    }
    if (m.centers.length > 0) {
      let maxX = -Infinity;
      for (const c of m.centers) maxX = Math.max(maxX, c.x);
      for (let i = 0; i < m.trail.length; i += 2) maxX = Math.max(maxX, m.trail[i]!);
      x = maxX + 3 * Math.max(0.5, this.settings.breathPeak);
      m.breaks.push(m.trail.length / 2);
    }
    m.centers.push({ x, y, name });
    m.trail.push(x, y);
    m.at = { x, y };
  }

  /** Where the live state is on the map now: see `ExploreMapData`. */
  private recordMap(): void {
    const m = this.exploreMap;
    const c = m.centers[m.centers.length - 1];
    if (c === undefined) return;
    const b = this.breath;
    const a = this.genes[MUTATION_GENE]?.x[0] ?? 0;
    let x = c.x + a * Math.cos(b.angle);
    let y = c.y + a * Math.sin(b.angle);
    if (b.prev !== null) {
      const s = Math.max(0, b.prev.peak * Math.sin(Math.PI * b.prev.t) ** 2);
      x += s * Math.cos(b.prev.angle);
      y += s * Math.sin(b.prev.angle);
    }
    const t = m.trail;
    const n = t.length;
    const step = Math.max(1e-3, this.settings.breathPeak * 0.01);
    if (n < 2 || Math.hypot(x - t[n - 2]!, y - t[n - 1]!) >= step) t.push(x, y);
    m.at = { x, y };
  }

  /** Breathe mode's frame -- see `MotionMode`. */
  private stepBreathe(dt: number): Project | null {
    const s = this.settings;
    const b = this.breath;
    if (this.home === null) return null;
    const peak = b.big ? s.bigPeak : s.breathPeak;
    b.t += dt / (Math.max(5, s.breathSeconds) * (b.big ? BIG_BREATH_STRETCH : 1));
    // The fading voice (Orbit) keeps its own clock down to its zero.
    if (b.prev !== null) {
      b.prev.t += dt / Math.max(5, s.breathSeconds);
      if (b.prev.t >= 1) b.prev = null;
    }

    // The colour spread as this breath sets out (the first reading it sees).
    if (b.startSpread < 0) b.startSpread = this.temperature.colorSpread;

    // TOP OUT EARLY. If the particles go still on the way up, this breath has
    // gone as far as it should: turn around now and breathe down as if from
    // the top. An ordinary breath mirrors its phase (the same curve, back down
    // from exactly where it is); a big breath starts its descent -- the path to
    // the next favorite -- from the mutation it reached.
    if (
      b.t < 0.5 &&
      b.t * Math.max(5, s.breathSeconds) * (b.big ? BIG_BREATH_STRETCH : 1) >= BREATH_MIN_CLIMB_SECONDS &&
      ((this.temperature.cold && this.temperature.coldFor >= BREATH_TOPOUT_COLD_SECONDS) ||
        // COLOUR COLLAPSE: one hue comes before stillness, so turn back on it.
        (s.colorFloor > 0 && b.startSpread >= s.colorFloor && this.temperature.colorSpread < s.colorFloor))
    ) {
      if (b.big) {
        b.descentPeak = this.genes[MUTATION_GENE]!.x[0] ?? peak;
        b.t = 0.5;
      } else {
        b.t = 1 - b.t;
      }
    }

    // THE TOP OF A BIG BREATH: choose the next favorite. The way up stays on
    // this one; THE WAY DOWN IS A PATH -- every gene slides from where it is to
    // the next favorite along the same S-curve as a path leg, while the
    // mutation comes down along it from the peak to 0, so the new favorite
    // arrives as the noise clears instead of emerging from under it.
    if (b.big && b.next === null && b.from === null && b.t >= 0.5) {
      this.nextFocus();
      const next = this.focus !== null && this.focus !== this.home ? this.focus : this.otherThan(this.home);
      b.next = next;
      b.from = this.genes.map((g) => [...g.x]);
      this.hopping = familyOf(this.home.project) !== familyOf(next.project);
    }
    let descent: number | null = null;
    if (b.next !== null && b.from !== null && b.t < 1) {
      const u = clamp((b.t - 0.5) / 0.5, 0, 1);
      const e = lingerEase(u, s.linger);
      descent = e;
      const from = b.from;
      const next = b.next;
      this.genes.forEach((g, i) => {
        if (i === MUTATION_GENE) return;
        const to = geneOf(next.project, i);
        const ee = this.hopping && GENES[i]!.family === 'physics' ? hopEase(u) : e;
        g.x = from[i]!.map((a, j) => a + ee * ((to[j] ?? a) - a));
        clampPath(i, g.x, from[i]!, to);
      });
    }

    // ORBIT: set out on the next breath BEFORE this one is back at zero, with a
    // fresh roll, while this one carries on down as the second voice. The way
    // from this mutation to the next then swings past the favorite instead of
    // through it. Only between ordinary breaths on one favorite: a big breath
    // and the breaths either side of it still meet at zero, where the hop, the
    // cohort re-deal and the colour fades are hidden.
    {
      const orbit = clamp(s.orbit, 0, 1);
      const nextBig = s.bigEvery > 0 && (b.count + 2) % Math.round(s.bigEvery) === 0;
      if (
        orbit > 0 &&
        !b.big &&
        !nextBig &&
        !b.legacy &&
        b.next === null &&
        b.prev === null &&
        b.t >= 1 - orbit / 2 &&
        b.t < 1
      ) {
        b.prev = { seed: b.seed, t: b.t, peak, angle: b.angle };
        b.t = 0;
        b.count += 1;
        b.seed = 1e-3 + this.rng() * 0.998;
        b.angle = this.nextAngle();
        b.startSpread = -1;
        b.descentPeak = null;
      }
    }

    // ZERO: every cohort is identical, so re-roll and land any new favorite's
    // cohort count and layout -- both unseen.
    if (b.t >= 1) {
      b.t = Math.min(0.5, b.t - 1);
      b.count += 1;
      // The Nth breath is the big one: after N-1 zeros.
      b.big = s.bigEvery > 0 && (b.count + 1) % Math.round(s.bigEvery) === 0;
      b.seed = 1e-3 + this.rng() * 0.998;
      b.angle = this.nextAngle();
      b.startSpread = -1;
      b.legacy = false;
      b.descentPeak = null;
      if (b.next !== null) {
        const next = b.next;
        this.genes.forEach((g, i) => {
          if (i !== MUTATION_GENE) g.x = geneOf(next.project, i);
        });
        this.home = next;
        this.arrived();
        const d = discreteOf(next.project);
        b.colorIn = d.cohorts !== this.discrete.cohorts || d.colorByCohort !== this.discrete.colorByCohort;
        b.colorInT = 0;
        this.discrete = d;
        b.next = null;
        b.from = null;
        this.hopping = false;
      }
    }

    const m = this.genes[MUTATION_GENE]!;
    m.x = [Math.max(0, descent !== null ? (b.descentPeak ?? peak) * (1 - descent) : peak * Math.sin(Math.PI * b.t) ** 2)];

    // Cohort colour fades out before a change of count or colour mode lands
    // at the zero, and back in after it.
    const target = this.discrete.colorByCohort ? 1 : 0;
    let cc = target;
    const p = b.next !== null ? discreteOf(b.next.project) : null;
    if (p !== null && (p.cohorts !== this.discrete.cohorts || p.colorByCohort !== this.discrete.colorByCohort)) {
      cc *= clamp((1 - b.t) / BREATH_COLOR_FADE, 0, 1);
    }
    if (b.colorIn) {
      // ITS OWN CLOCK, not the breath's phase: a breath that tops out early
      // jumps its phase to the top, which snapped the colours in at once.
      b.colorInT += dt / Math.max(0.5, BREATH_COLOR_FADE * Math.max(5, s.breathSeconds));
      cc = Math.min(cc, target * clamp(b.colorInT, 0, 1));
      if (b.colorInT >= 1) b.colorIn = false;
    }
    this.cohortColor = cc;

    // Edges RESET for the whole way down to a new favorite; its own otherwise.
    this.boundary = descent !== null ? BC.RESET : this.home.project.world.boundaryConditions;
    this.pair = { a: this.home, b: b.next ?? this.home };
    this.w = b.t;
    this.recordMap();
    return this.current();
  }

  /**
   * Begin a path-mode leg toward `to`, starting EXACTLY where every gene is
   * now -- so a new leg, however it begins, never makes anything jump.
   */
  private startLeg(to: Attractor, origin: Attractor | null): void {
    const here = origin?.project ?? this.current()!;
    const mode = this.settings.motion;
    const saved = to.project;
    let path: Tour22Path | Path27 | null = null;
    let trip: Trip | null = null;
    let core: Core | null = null;
    const born = mode === 'path27' && this.settings.cores > 0 ? coreBorn(saved) : null;
    if (born && origin && (born.only || this.planned?.core)) {
      // No crossing at all. The next leg still sets out from the stand-in.
      core = new Core(born.ticks, CORE_STAY * this.settings.strideSeconds, gathering[born.name], this.arrivals);
      to = { ...to, project: ride27(saved, this.base!.configs[0]!.mutationSeed, this.incomingSpeeds) };
      path = { code: '27-core', via: null, arrives: true, at: () => saved, mutation: () => saved.configs[0]!.mutationScale };
      this.sinceCore = 0;
    } else if (mode === 'path27') {
      this.sinceCore += 1;
      try {
        const seed = this.base!.configs[0]!.mutationSeed;
        const from = origin && this.standIn ? this.standIn : here;
        const ride = ride27(saved, seed, this.incomingSpeeds);
        path = planPath27(from, here, ride, saved, this.incomingSpeeds, this.lastOrder);
        if (path) {
          to = { ...to, project: ride };
          if (ride !== saved) trip = { from, shown: here, to: ride, saved, seed, starts: this.incomingSpeeds, departure: this.lastOrder };
        }
      } catch (error) {
        path = null;
        console.warn('Path 27 unavailable for this leg, using Classic', error);
      }
    } else if (PLANNED.includes(mode)) {
      try {
        const plan = mode === 'path' ? planPath26 : mode === 'path25' ? planPath25 : mode === 'path24' ? planPath24
          : mode === 'path23' ? planPath23 : planTour22;
        const target = here === to.project ? to.project
          : mode === 'path' ? target26(to.project, this.base!.configs[0]!.mutationSeed, this.incomingSpeeds)
          : mode === 'path25' ? passingTarget(to.project, this.incomingSpeeds) : to.project;
        path = plan(here, target, this.incomingSpeeds);
        if (path && target !== to.project) to = { ...to, project: target };
      } catch (error) {
        // A bad imported controller must not stop the animation loop.
        console.warn('Neural route unavailable for this leg, using Classic', error);
      }
    }
    // Once steady twists are in force, held hash floats are just where they
    // are; a new leg starts from there like everything else.
    if (!this.legacyTwists) this.hashHold = null;
    this.leg = {
      mode, path, frame: null,
      fromBoundary: here.world.boundaryConditions,
      from: this.genes.map((g) => [...g.x]),
      fromDiscrete: this.discrete,
      fromCohortColor: this.cohortColor,
      to,
      u: 0,
      saved,
      origin,
      answer: null,
      turn: core ? { share: 1, order: 0 } : null,
      core,
      departure: this.leg?.core?.phase === 'done' ? this.leg.core : null,
      departingSeconds: 0,
      here,
    };
    if (core) this.leg.answer = this.leg.turn;
    else if (this.planned?.turn) this.leg.answer = this.planned.turn;
    else if (trip && this.rehearsal) {
      const leg = this.leg, answer = this.rehearsal(trip);
      if ('share' in answer) leg.answer = answer;
      else void answer.then((turn) => { leg.answer = turn; }, () => {});
    }
    this.genes.forEach((g, i) => {
      g.own = null;
      g.offsetGoal = path ? g.x.map(() => 0) : this.offsetFor(i, this.lastSpread);
      g.offset = [...g.offsetGoal];
    });
    // For the telemetry log and the panel, which read the line as a pair.
    this.pair = { a: origin ?? to, b: to };
    this.hopping = familyOf(here) !== familyOf(to.project);
    this.direction = 1;
    this.w = 0;
    if (path) this.lookAhead(this.leg);
  }

  /** Have the guide work out the stop after this leg's while there is a whole leg to do it in. */
  private lookAhead(leg: { to: Attractor; saved: Project }): void {
    this.guiding?.prepare({
      ahead: leg.saved, leaving: leg.to.key, from: leg.to.project,
      seed: this.base!.configs[0]!.mutationSeed, starts: this.incomingSpeeds,
      family: familyOf(leg.saved), hop: this.rng() < this.settings.familyHop, core: this.settings.cores > 0 ? this.sinceCore > 0 && this.rng() < this.settings.cores / Math.max(0.01, 1 - this.settings.cores) : undefined,
      fresh: this.rng() < this.settings.newCreatures, wild: this.rng() < this.settings.risk,
      pool: this.pool.map(({ key, name, project, likes }) => ({ key, name, project, likes, family: familyOf(project) })),
    });
  }

  /** The studio's automatic detours must not steer a second time. */
  get usingNeuralPath(): boolean {
    return this.running && this.leg?.path != null;
  }

  private leave(leg: NonNullable<Evolver['leg']>, arrived: Attractor): boolean {
    const reached = { ...leg.to, project: leg.saved };
    if (!this.guided(reached)) this.nextFocus(reached);
    if (!this.focus) {
      // Keep this creature alive while the pool contains only copies of it.
      // Retrying does not register a second arrival or start another birth.
      leg.waiting = arrived;
      leg.frame = arrived.project;
      leg.u = this.w = 1;
      return false;
    }
    this.startLeg(this.focus, arrived);
    this.leg!.origin = reached;
    return true;
  }

  /** Travel one leg. Carry any remaining frame time into the next one. */
  private stepPath(dt: number, pathRate: number): Project | null {
    const s = this.settings;
    if (this.leg === null) {
      const first = this.focus ?? this.pick();
      if (first === null) return null;
      this.startLeg(first, null);
    }
    let leg = this.leg!;
    if (leg.waiting) {
      if (!this.leave(leg, leg.waiting)) return this.current();
      leg = this.leg!;
    }
    // COLD: the particles have gone still. Path mode's whole answer is to
    // hurry on to the favorite ahead (the speed-up below). It never turns
    // back, never abandons the leg, and blames no favorite for the cold.
    const cold = this.temperature.cold;
    const stride = (cold ? COLD_SPEEDUP : 1) * dt * pathRate / Math.max(1, s.strideSeconds);
    if (leg.departure) {
      leg.departingSeconds += dt;
      const progress = leg.core ? 0 : leg.u + stride;
      if (leg.departure.depart(leg.departingSeconds, progress, this.coreView.steps, this.pace.fast))
        leg.departure = null;
    }

    const prev = this.genes.map((g) => [...g.x]);
    if (leg.core) {
      this.stepCore(leg, leg.core, dt, pathRate);
      if (leg.core.phase !== 'done') return this.current();
    }
    const u = leg.core ? 1 : leg.u + stride;
    if (u >= 1) {
      // ARRIVED: every gene on the planned target, then straight on.
      let arrived = leg.to;
      this.guiding?.saw(leg.saved);
      if (leg.mode === 'path27' && leg.path) {
        this.standIn = leg.to.project;
        this.lastOrder = leg.turn?.order ?? 0;
        arrived = { ...arrived, project: leg.core ? leg.saved : toward(leg.to.project, leg.saved, leg.turn?.share ?? 0) };
      } else this.standIn = null;
      this.arrived();
      this.legacyTwists = false;
      this.hashHold = null;
      this.genes.forEach((g, i) => {
        g.x = geneOf(arrived.project, i);
      });
      this.discrete = discreteOf(arrived.project);
      this.cohortColor = this.discrete.colorByCohort ? 1 : 0;
      if (!this.leave(leg, arrived)) return this.current();
      leg = this.leg!;
      leg.u = Math.min(0.5, u - 1);
      if (leg.core) {
        this.stepCore(leg, leg.core, 0);
        return this.current();
      }
    } else {
      leg.u = u;
    }
    this.w = leg.u;
    // Legacy modes can reset in the middle of a leg. Paths 25 and 26 opt out.
    // HALVED Dec 13 2026 at Jensen's ask ("happening too often"): the reset
    // window was the middle 80% of every leg (0.1..0.9) and is now the middle
    // 40%, still centred on the leg's midpoint where the behaviour turns over.
    // Tour 22 keeps a wrapping world continuous throughout the crossing.
    const destBoundary = leg.to.project.world.boundaryConditions;
    const wrap = leg.path && leg.fromBoundary === BC.WRAP && destBoundary === BC.WRAP;
    if (current(leg.mode) || leg.mode === 'path25') {
      // Do not insert a center respawn between two working boundaries.
      // Only visit a saved reset mode very close to its own endpoint.
      const switchAt = destBoundary === BC.RESET ? 0.94 : leg.fromBoundary === BC.RESET ? 0.06 : 0.5;
      this.boundary = leg.u < switchAt ? leg.fromBoundary : destBoundary;
    } else {
      this.boundary = !wrap && Math.abs(leg.u - 0.5) < PATH_RESET_SPAN / 2
        ? BC.RESET : leg.u < 0.5 ? leg.fromBoundary : destBoundary;
    }

    const e = lingerEase(leg.u, leg.path ? s.tourLinger : s.linger);
    const path27 = leg.mode === 'path27' ? leg.path as Path27 | null : null;
    // One answer per arrival. It never changes under a turn in progress.
    if (path27 && leg.turn === null && e > 1 - SPAN) leg.turn = leg.answer ?? NONE;
    const turn = leg.turn ?? NONE;
    const frame = (path27 ? path27.at(e, turn) : leg.path?.at(e)) ?? null;
    leg.frame = frame;
    const bump = Math.sin(Math.PI * e);
    this.discrete = e < 0.5 ? leg.fromDiscrete : discreteOf(leg.to.project);
    const circle = current(leg.mode) && this.discrete.cohorts === 1 &&
      this.discrete.cohortFences && this.discrete.initialConditions === IC.GRID;
    this.circleAge = circle ? (this.circleAge === null ? 0 : this.circleAge + dt) : null;
    this.genes.forEach((g, i) => {
      // The net already planned the rule, physics, trails and hue together.
      // Retain the studio's separate mutation envelope for multi-cohort saves.
      if (frame && i !== MUTATION_GENE) {
        g.x = geneOf(frame, i);
        g.v = g.x.map((x, k) => dt > 0 ? (x - (prev[i]![k] ?? x)) / dt : 0);
        return;
      }
      if (path27 && i === MUTATION_GENE) {
        g.x = [path27.mutation(e, turn)];
        g.v = g.x.map((x, k) => dt > 0 ? (x - (prev[i]![k] ?? x)) / dt : 0);
        return;
      }
      const from = leg.from[i]!;
      const to = geneOf(leg.to.project, i);
      // A HOP BETWEEN PHYSICS FAMILIES: physics jumps across around the middle
      // of the leg instead of lingering in the in-between physics.
      const ee = this.hopping && GENES[i]!.family === 'physics' ? hopEase(leg.u) : e;
      // A rule center keeps its strength along the line (`ruleBlend.ts`), so
      // two unrelated favorites don't cancel into a weak rule in the middle.
      const line =
        GENES[i]!.ruleStart !== null
          ? blendCenter(from, to, ee)
          : from.map((a, k) => a + ee * ((to[k] ?? a) - a));
      g.x = line.map((v, k) => v + bump * (g.offset[k] ?? 0));
      clampPath(i, g.x, from, to);
      g.v = g.x.map((x, k) => (dt > 0 ? (x - (prev[i]![k] ?? x)) / dt : 0));
    });
    // MELT, SWAP, SEPARATE. A change of cohort count reassigns almost every
    // particle to a new cohort in one frame (`get_cohort`), which pops. So when
    // this leg changes the count, the cohorts' twists fade to nothing around
    // the midpoint -- every cohort briefly obeys the same rule -- the count
    // switches there, invisibly, and the twists fade back in.
    if (this.hashHold !== null) {
      const r = this.legacyTwists ? 0 : clamp((e - 0.5) * 2, 0, 1);
      HASH_LANES.forEach(([gi, k], j) => {
        const g = this.genes[gi]!;
        g.x[k] = this.hashHold![j]! * (1 - r) + g.x[k]! * r;
      });
    }
    if (this.legacyTwists || leg.fromDiscrete.cohorts !== discreteOf(leg.to.project).cohorts) {
      const d = clamp(Math.abs(leg.u - 0.5) / COHORT_MELT_HALF_WIDTH, 0, 1);
      const k = d * d * (3 - 2 * d);
      const m = this.genes[MUTATION_GENE]!;
      m.x = m.x.map((v) => v * k);
    }
    // COLOR BY COHORT FADES rather than switching: it blends between the two
    // favorites' settings along the leg, and when the cohort count changes --
    // which re-deals every particle's cohort colour -- it fades out to the
    // behaviour colours around the midpoint and back, like the twists do.
    {
      const toD = discreteOf(leg.to.project);
      // FROM WHERE IT ACTUALLY WAS, not from the setting it started with: a
      // leg can begin mid-fade (cold turn-back or abandon), and starting from
      // the setting made the cohort colours pop back in all at once.
      const fromC = leg.fromCohortColor;
      let cc = fromC + ((toD.colorByCohort ? 1 : 0) - fromC) * e;
      if (leg.fromDiscrete.cohorts !== toD.cohorts) {
        const d = clamp(Math.abs(leg.u - 0.5) / COHORT_MELT_HALF_WIDTH, 0, 1);
        cc *= d * d * (3 - 2 * d);
      }
      this.cohortColor = cc;
    }
    // Past the first melt's midpoint: every cohort is (all but) on the same
    // rule, so steady twists can take over unseen.
    if (this.legacyTwists && leg.u >= 0.5) this.legacyTwists = false;
    return this.current();
  }

  /** One frame of a leg through the core: the old creature falling in, or the new one as saved. */
  private stepCore(leg: NonNullable<Evolver['leg']>, core: Core, dt: number, pathRate = 1): void {
    if (dt > 0) {
      if (core.phase !== 'fall' && this.ran > this.coreView.steps) this.pace.next(dt);
      if (core.step(dt, this.ran, this.coreView, this.pace.fast, leg.departure, pathRate)) {
        leg.departure = null;
        this.legacyTwists = false;
        this.hashHold = null;
      }
    }
    // Gravity ends on the first sufficient reading. Keep the incoming rule,
    // colour and momentum continuous while the new controller takes over.
    const t = core.unfold, target = discreteOf(leg.saved);
    const changing = leg.fromDiscrete.cohorts !== target.cohorts;
    const melt = changing ? Math.min(1, Math.abs(2 * t - 1) * 2) : 1;
    const mix = (a: number, b: number) => a + t * (b - a);
    leg.u = this.w = core.u;
    leg.frame = t < .5 ? leg.here : leg.saved;
    if (t > 0 && t < 1) {
      const a = leg.here.configs[0]!, b = leg.saved.configs[0]!;
      const config = { ...leg.frame.configs[0]! };
      for (const key of ['sensorAngleJitter', 'sensorDistanceJitter', 'trailWeight',
          'gravityForce', 'gravityTrails', 'hazardRate'] as const) config[key] = mix(a[key], b[key]);
      config.gravityStrafe = t * b.gravityStrafe;
      leg.frame = makeProject({ ...leg.frame, configs: [config] });
    }
    this.genes.forEach((g, i) => {
      if (t === 0 || t === 1) g.x = geneOf(leg.frame!, i);
      else {
        const a = geneOf(leg.here, i), b = geneOf(leg.saved, i);
        if (GENES[i]!.label === 'hue') b[0]! -= Math.round(b[0]! - a[0]!);
        g.x = GENES[i]!.ruleStart !== null ? blendCenter(a, b, t)
          : a.map((v, k) => mix(v, b[k]!));
        if (i === MUTATION_GENE) g.x[0]! *= melt;
      }
      g.v = g.x.map(() => 0);
    });
    this.discrete = t < .5 ? leg.fromDiscrete : target;
    this.cohortColor = mix(leg.fromCohortColor, target.colorByCohort ? 1 : 0) * melt;
    this.boundary = t < .5 ? leg.fromBoundary : leg.saved.world.boundaryConditions;
    this.circleAge = null;
  }

  /** Advance the target point and every spring by `dt` seconds; return the project to show. */
  step(dt: number, pathRate = 1): Project | null {
    if (!this.running || this.base === null || this.pool.length === 0) return null;
    const s = this.settings;
    const spread = this.ruleSpread();
    this.lastSpread = spread;

    this.focusClock += dt;
    let focusChanged = false;
    // In path mode the next favorite is chosen on ARRIVAL, not on a clock.
    if (s.motion === 'leash' && this.focusClock >= s.focusSeconds) {
      this.nextFocus();
      focusChanged = true;
    }

    // Fluid mode: every rank random-walks (mean-reverting, reflecting at 0/1).
    if (s.mode === 'fluid' && s.fluidSeconds > 0) {
      const k = dt / s.fluidSeconds;
      this.ranks = this.ranks.map((r) => {
        let next = r + 0.3 * (0.5 - r) * k + Math.sqrt(k) * 0.35 * gaussian(this.rng);
        if (next < 0) next = -next;
        if (next > 1) next = 2 - next;
        return clamp(next, 0, 1);
      });
    }

    if (this.leg && this.leg.mode !== s.motion) {
      // Re-enter from the visible frame, never resume a stale route.
      this.base = this.current()!;
      this.leg = null;
      this.standIn = null;
      this.planned = null;
      this.circleAge = null;
    }
    if (PLANNED.includes(s.motion) || s.motion === 'classic') return this.stepPath(dt, pathRate);
    dt *= pathRate;
    if (s.motion === 'breathe') return this.stepBreathe(dt);

    // THE TARGET POINT glides at a steady pace along its line. At an end it
    // either turns back (momentum kept, direction flipped) or -- if the focus
    // has moved on, or by chance -- sets off along a new line.
    const { lo, hi } = this.span();
    if (this.pair === null) this.newLine(spread);
    // COLD: the particles have gone still. Hurry through rather than linger,
    // and if it stays cold, turn back toward where it was alive.
    const cold = this.temperature.cold;
    const end = this.nearerEnd();
    if (cold && end !== null) {
      // LEARN: blame the nearer endpoint for this cold.
      this.chill.set(end.key, (this.chill.get(end.key) ?? 0) + dt);
    } else if (this.temperature.relative > 0.5 && end !== null) {
      this.warmAnchor = end;
    }
    if (cold && this.temperature.coldFor > COLD_ABANDON_SECONDS && !this.abandonedThisSpell) {
      // ABANDON: start over from where it was last alive.
      const anchor =
        this.warmAnchor !== null && this.pool.includes(this.warmAnchor) ? this.warmAnchor : undefined;
      this.newLine(spread, anchor);
      this.abandonedThisSpell = true;
      this.turnedThisSpell = true;
    } else if (cold && this.temperature.coldFor > COLD_TURN_SECONDS && !this.turnedThisSpell) {
      this.direction = -this.direction;
      this.turnedThisSpell = true;
    }
    const pace = cold ? COLD_SPEEDUP : 1;
    if (hi > lo) {
      const distance = pace * dt / Math.max(1, s.strideSeconds);
      if (this.pair && this.pair.a !== this.pair.b) this.leashTravel += distance;
      this.w += this.direction * (hi - lo) * distance;
      if (this.w > hi || this.w < lo) {
        // A hop line never turns back: its physics already lives in the new
        // family, so it always carries on from where it arrived.
        if (focusChanged || this.hopping || this.rng() < 0.5) {
          const reached = this.pair === null ? undefined : this.direction > 0 ? this.pair.b : this.pair.a;
          this.newLine(spread, reached);
        } else {
          this.w = clamp(this.w, lo, hi);
          this.direction = -this.direction;
        }
      }
    } else {
      this.w = lo;
      if (focusChanged) this.newLine(spread);
    }

    if (this.pair !== null) this.discrete = discreteOf((this.w < 0.5 ? this.pair.a : this.pair.b).project);
    this.cohortColor = this.discrete.colorByCohort ? 1 : 0;

    // EVERY GENE IS A SPRING chasing the point. Critically damped, so a still
    // target is reached without overshoot; velocity carries through every move
    // of the target, so the creature never stops to think.
    // Offsets glide toward their goals over about half a stride.
    const ease = 1 - Math.exp(-dt / Math.max(0.5, s.strideSeconds * 0.5));
    this.genes.forEach((g, i) => {
      for (let k = 0; k < g.offset.length; k++) {
        g.offset[k] = g.offset[k]! + ((g.offsetGoal[k] ?? 0) - g.offset[k]!) * ease;
      }
      const target = this.targetOf(i, g);
      const family = GENES[i]!.family;
      const omega =
        family === 'color'
          ? 3 / Math.max(5, s.colorSeconds)
          : family === 'physics' && this.hopping && g.own === null
            ? 3 / HOP_SECONDS
            : (3 / durationFor(this.rankOf(i), s)) * (cold ? COLD_SPEEDUP : 1);
      const steps = Math.max(1, Math.ceil((omega * dt) / 0.2));
      const h = dt / steps;
      for (let n = 0; n < steps; n++) {
        for (let k = 0; k < g.x.length; k++) {
          const a = omega * omega * (target[k]! - g.x[k]!) - 2 * DAMPING_RATIO * omega * g.v[k]!;
          g.v[k] = g.v[k]! + a * h;
          g.x[k] = g.x[k]! + g.v[k]! * h;
        }
      }
      clampGene(i, g.x, g.v);
    });
    return this.current();
  }

  /** The blended project right now, built on the base's discrete settings. */
  current(): Project | null {
    if (this.base === null) return null;
    const baseConfig = this.base.configs[0]!;
    const rule = baseConfig.rule.slice();
    // Jitter, gravity, trail weight and hazard rate are outside the gene
    // chart but still part of the planner's interpolated controller.
    const config: Record<string, unknown> = { ...(this.leg?.frame?.configs[0] ?? baseConfig) };
    const world: Record<string, unknown> = { ...this.base.world };
    if (this.settings.motion !== 'leash') world['boundaryConditions'] = this.boundary;
    this.genes.forEach((g, i) => {
      const gene = GENES[i]!;
      if (gene.ruleStart !== null) {
        const start = gene.ruleStart;
        g.x.forEach((v, k) => {
          rule[start + k] = v;
        });
      } else {
        gene.fields.forEach((spec, k) => {
          (spec.source === 'config' ? config : world)[spec.field] = g.x[k]!;
        });
      }
    });
    config['rule'] = rule;
    if (this.legacyTwists && this.hashHold !== null) {
      HASH_LANES.forEach(([gi, k], j) => {
        rule[GENES[gi]!.ruleStart! + k] = this.hashHold![j]!;
      });
    }
    // COHORTS ARE CARRIED: the count, layout and cohort switches of the
    // favorite in force, and mutation scale as a gene (above). The seed is
    // written NEGATIVE, which tells the shader to use steady per-cohort twists
    // rather than ones re-drawn from the moving rule (`rule.wgsl`). A baked
    // favorite has mutation 0, so it shows exactly as it did.
    config['cohorts'] = this.discrete.cohorts;
    config['initialConditions'] = this.discrete.initialConditions;
    config['cohortFences'] = this.discrete.cohortFences &&
      (!current(this.settings.motion) || this.discrete.cohorts === 1);
    config['colorByCohort'] = this.cohortColor > 0;
    config['mutationSeed'] =
      this.settings.motion === 'breathe'
        ? this.breath.legacy
          ? baseConfig.mutationSeed
          : -this.breath.seed
        : this.legacyTwists
          ? baseConfig.mutationSeed
          : -Math.max(1e-6, Math.abs(baseConfig.mutationSeed));
    const core = this.leg?.core;
    if (core?.phase === 'emerge' && core.unfold === 0) config['gravityStrafe'] = 0;
    if (core?.phase === 'fall') {
      config['radialGravity'] = true;
      config['gravityStrafe'] = core.pull;
      // The shader eases down only the particles within reach of the moving source.
    }
    // THE SECOND VOICE (Orbit): the breath still fading out. Always written,
    // so a base that carried one never leaks it into what is shown now.
    const fading = this.settings.motion === 'breathe' ? this.breath.prev : null;
    config['mutationScale2'] = fading !== null ? Math.max(0, fading.peak * Math.sin(Math.PI * fading.t) ** 2) : 0;
    config['mutationSeed2'] = fading !== null ? -fading.seed : 0;
    return makeProject({
      configs: [config as unknown as SimulationConfig],
      world: world as unknown as WorldSettings,
      name: 'Evolving',
    });
  }

  /** The attractor whose rule is closest to the live one. */
  private nearest(): { nearestName: string; nearestDistance: number } {
    const live = this.current();
    if (live === null || this.pool.length === 0) return { nearestName: '', nearestDistance: 0 };
    const spread = this.lastSpread.length > 0 ? this.lastSpread : this.ruleSpread();
    const rule = live.configs[0]!.rule;
    let best = { nearestName: '', nearestDistance: Infinity };
    for (const a of this.pool) {
      const d = ruleDistance(rule, a.project.configs[0]!.rule, spread);
      if (d < best.nearestDistance) best = { nearestName: a.name, nearestDistance: d };
    }
    return best;
  }

  /** The drift's internal position, for the telemetry log. */
  debug() {
    return {
      planner: this.leg?.path ? (this.leg.mode === 'path' ? 'path26' : this.leg.mode) : this.leg ? 'classic' : null,
      route: this.leg?.path?.code ?? null,
      share: this.leg?.mode === 'path27' ? this.leg.turn?.share ?? null : null,
      core: this.leg?.core?.phase,
      newborn: this.leg !== null && this.newborns.has(this.leg.to.key),
      ahead: this.planned !== null,
      passedOver: this.planned?.passedOver ?? [],
      hop: this.hopping,
      fam: this.pair === null ? '' : `${familyOf(this.pair.a.project)}>${familyOf(this.pair.b.project)}`,
      a: this.pair?.a.name ?? '',
      b: this.pair?.b.name ?? '',
      w: this.w,
      dir: this.direction,
      focus: this.focus?.name ?? '',
    };
  }

  view(): EvolveView {
    return {
      running: this.running,
      map: this.exploreMap,
      mapPeak: this.settings.breathPeak,
      temperature: this.temperature.relative,
      cold: this.temperature.cold,
      ready: this.ready,
      attractors: this.pool.map(({ key, name, likes }) => ({
        key,
        name,
        likes,
        chill: Math.round(this.chill.get(key) ?? 0),
      })),
      focusKey: this.focus?.key ?? -1,
      focusName: this.focus?.name ?? '',
      about: !this.running || this.leg?.mode !== 'path27' ? '' : this.subject?.name ?? 'this transition',
      hopping: this.hopping,
      ...this.nearest(),
      ranks: this.ranks,
      // Per gene: how hard it is moving right now, as a fraction of its pace.
      progress:
        this.genes.length === GENE_COUNT
          ? this.genes.map((g, i) => {
              const gene = GENES[i]!;
              const speed = Math.sqrt(
                g.v.reduce((acc, v, k) => {
                  const range = gene.ruleStart !== null ? 1 : gene.fields[k]!.hi - gene.fields[k]!.lo;
                  return acc + (v / range) ** 2;
                }, 0),
              );
              const scale = 1;
              return clamp((speed * durationFor(this.rankOf(i), this.settings)) / scale, 0, 1);
            })
          : [],
      settings: { ...this.settings },
    };
  }
}
