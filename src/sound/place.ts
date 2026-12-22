/**
 * Where on screen a point of the 2D world is, for panning. The camera's shaders
 * own the real mappings (`common.wgsl`, `depth.wgsl`, `surface.wgsl`,
 * `sphere.wgsl`); an ear is satisfied with less, so these skip letterboxing,
 * depth relief and perspective.
 */

import type { Project } from './scene.ts';
import { onGlobe } from '../particleSystem/globe.ts';

const clamp = (x: number): number => Math.max(-1, Math.min(1, x));

/** The flat view: pan and zoom, with the world's own shape. */
export function projectFlat(pan: readonly [number, number], zoom: number, size: readonly [number, number]): Project {
  const wide = Math.sqrt(size[0] / size[1]);
  return (u, v, out) => {
    out[0] = clamp((u * 2 - 1 - pan[0] / wide) * zoom);
    out[1] = clamp((v * 2 - 1 - pan[1] * wide) * zoom);
    out[2] = 1;
  };
}

/** The globe, turned as `rotate_globe` turns it. z > 0 faces the viewer. */
export function projectGlobe(yaw: number, pitch: number): Project {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const n = new Float32Array(3);
  return (u, v, out) => {
    onGlobe(u, v, n);
    const depth = cy * n[2]! - sy * n[0]!;
    out[0] = cy * n[0]! + sy * n[2]!;
    out[1] = cp * n[1]! + sp * depth;
    out[2] = cp * depth - sp * n[1]!;
  };
}
