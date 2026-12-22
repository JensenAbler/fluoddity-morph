import type { Project } from '../project/project.ts';
/** 20 traits in standard deviations across the library, then 12 numbers for the gait. */
export type Portrait = readonly number[];
export const TRAITS: readonly string[];
export const LENGTH: number;
export function inUnits(trait: string, value: number): number;
export function portrait(traits: readonly number[], config: object): Portrait;
export function forecast(config: object): Portrait;
export function forecastProject(project: Project): Portrait;
