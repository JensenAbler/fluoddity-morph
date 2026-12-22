import type { Portrait } from './predictor.js';
export type Vote = readonly [Portrait, number];
export function distance(a: Portrait, b: Portrait): number;
export function contrast(a: Portrait, b: Portrait): number;
export function familiarity(z: Portrait, seen: readonly Portrait[]): number;
export function pull(judge: Judge, z: Portrait): number;
export class Judge {
  constructor(memory?: { votes?: readonly Vote[]; seen?: readonly Portrait[] });
  readonly votes: Vote[];
  readonly seen: Portrait[];
  learn(z: Portrait, y: number): void;
  saw(z: Portrait): void;
  taste(z: Portrait, mood?: readonly number[]): number;
  doubt(z: Portrait): number;
  familiarity(z: Portrait): number;
  mood(rng: () => number): number[];
}
