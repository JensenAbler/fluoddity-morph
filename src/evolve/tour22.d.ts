import type { Project } from '../project/project.ts';

export interface Tour22Path {
  readonly code: string;
  readonly via: string | null;
  at(phase: number): Project;
}

export function planTour22(from: Project, to: Project): Tour22Path | null;
