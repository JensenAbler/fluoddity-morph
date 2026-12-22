import type { Project } from '../project/project.ts';
import type { Tour22Path } from './tour22.js';

/** How much of a saved creature comes back, and which way around. */
export interface Turn { readonly share: number; readonly order: number }
export interface Path27 extends Tour22Path {
  /** Whether the creature ahead differs from its stand-in at all. */
  readonly arrives: boolean;
  at(phase: number, turn?: Turn): Project;
  mutation(phase: number, turn?: Turn): number;
}
export interface Audition { readonly all: number; readonly still: number; readonly stop: number }

export const SPAN: number;
export const SHARES: readonly number[];
export const NONE: Turn;
export function toward(ride: Project, saved: Project, share: number): Project;
export function ride27(p: Project, seed: number, starts?: readonly number[]): Project;
export function planPath27(from: Project, shown: Project, to: Project, saved: Project,
  starts?: readonly number[], departure?: number): Path27 | null;
/** Everything a rehearsal needs to play the end of one leg. */
export interface Trip {
  readonly from: Project;
  readonly shown: Project;
  readonly to: Project;
  readonly saved: Project;
  readonly seed: number;
  readonly starts?: readonly number[] | undefined;
  readonly departure: number;
}
export function audition(trip: Trip, turn?: Turn, limit?: Audition | null): Audition | null;
export function rehearse(trip: Trip): Turn;
/** The same trip, played before anyone commits to it. */
export function foresee(trip: Trip, shares?: readonly number[]): { readonly good: boolean; readonly turn: Turn; readonly cost: number };
