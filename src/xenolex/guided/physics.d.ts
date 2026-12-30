import type { InspectSnapshot } from '../../particleSystem/inspection.ts';

export interface GuidedPhysics {
  /** 6,000 packed (x, y, vx, vy) records. Coordinates span -1 to 1 with positive y down. */
  readonly p: Float32Array;
  /** One stable [0,1) identity value per particle. Re-read p and tag after reset(). */
  readonly tag: Float32Array;
  /** Four interpolated sRGB triplets in 0..255. The fourth is a highlight color. */
  readonly ramp: Float32Array;
  /** Morph the existing swarm, preserving positions, velocities and trail history. */
  setKey(key: string): void;
  /** Start a new swarm with the most recently selected target. */
  reset(): void;
  /** Advance count neural decisions. timestep is the fraction of one
   * 1/60 s tick per decision, default 1. Spherical mode uses equal-area
   * coordinates for positions and orthonormal tangent velocities. */
  step(count: number, spherical?: boolean, timestep?: number): void;
  /** Read the next force decision without moving the swarm or drawing randomness. */
  inspect(index: number, spherical?: boolean): (Omit<InspectSnapshot, 'size' | 'color'> & { guided:true }) | null;
}
export function createPhysics(key: string): GuidedPhysics;
