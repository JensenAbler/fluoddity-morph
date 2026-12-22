import type { Project } from '../project/project.ts';
/** A creature that comes to life in a dense clump: see evolve/core.ts. */
export interface CoreBorn {
  readonly name: string;
  /** It lies still when its particles start out scattered, so the core is its only way in. */
  readonly only: boolean;
  /** Ticks of physics it takes to emerge. */
  readonly ticks: number;
  /** What it does once it has, as measured (predictor.js's 20 traits). */
  readonly traits: readonly number[];
}
export function coreBorn(project: Project): CoreBorn | null;
