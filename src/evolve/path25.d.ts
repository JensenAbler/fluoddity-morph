import type { Project } from '../project/project.ts';
import type { Tour22Path } from './tour22.js';

export function planPath25(from: Project, to: Project, starts?: readonly number[]): Tour22Path | null;
export function passingTarget(p: Project, starts?: readonly number[]): Project;
