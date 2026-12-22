import type { Project } from '../project/project.ts';
import type { Turn } from '../evolve/path27.js';
import type { Judge, Vote } from './judge.js';
import type { Portrait } from './predictor.js';
/** A creature nobody has seen before, and how it came to be. */
export interface Newborn {
  readonly project: Project;
  readonly how: 'mutation' | 'cross' | 'blend' | 'transplant';
  readonly amount: number;
  readonly parents: readonly string[];
  /** Its portrait as grown, and as the predictor expected it. */
  readonly z: Portrait;
  readonly forecast: Portrait;
  /** How much of it the path planner could let arrive, and which way around. */
  readonly turn: Turn;
  readonly score: number;
  readonly taste: number;
  readonly doubt: number;
  readonly familiar: number;
  /** Share of the brood that was lively and new, how many trips were rehearsed, how many children were grown, and how long it all took. */
  readonly passed: number;
  readonly tried: number;
  readonly grown: number;
  readonly ms: number;
}
/** A creature in the pool, as the worker keeps it. */
export interface Member {
  readonly key: number;
  readonly name: string;
  readonly project: Project;
  readonly likes: number;
  readonly family: string;
  readonly z: Portrait;
}
/** Where the trip leaves from, and what the choice should know. */
export interface Ask {
  readonly pool: readonly Member[];
  readonly family: string;
  /** This one may cross into another physics family. */
  readonly hop: boolean;
  /** This one should be a creature nobody has seen. */
  readonly fresh: boolean;
  readonly votes: readonly Vote[];
  readonly seen: readonly Portrait[];
  /** Key of the creature the trip leaves, and the stand-in it leaves as. */
  readonly leaving: number;
  readonly from: Project;
  readonly seed: number;
  readonly starts?: readonly number[] | undefined;
}
export interface Stop {
  readonly born?: Newborn;
  readonly key?: number;
  readonly turn: Turn;
  /** Creatures the judge picked first, whose trip went still in rehearsal. */
  readonly passedOver: readonly string[];
}
export type Grow = (config: object, options?: { seed?: number; limit?: number; ticks?: number }) => number[] | null;
export function lively(z: Portrait): boolean;
export function appeal(judge: Judge, z: Portrait, library: readonly Portrait[], mood?: readonly number[]): number | null;
export function breed(ask: Ask, judge: Judge, grow: Grow, rng?: () => number, brood?: number): Newborn | null;
export function nextStop(ask: Ask, grow: Grow | null, rng?: () => number): Stop | null;
