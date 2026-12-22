/**
 * Where on screen a point of the 2D world is, for panning. The camera's shaders
 * own the real mappings (`common.wgsl`, `depth.wgsl`, `surface.wgsl`,
 * `sphere.wgsl`); an ear is satisfied with less, so these skip letterboxing,
 * depth relief and perspective.
 */

import type { Project } from './scene.ts';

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

/** The three ways the world is laid on a globe: Wrapped, Equal area, Latitude. */
function onGlobe(u: number, v: number, chart: number, n: Float32Array): void {
  const x = u * 2 - 1, y = v * 2 - 1;
  if (chart === 2) {
    const a = x * Math.PI, b = (y * Math.PI) / 2;
    n[0] = Math.sin(a) * Math.cos(b); n[1] = Math.sin(b); n[2] = Math.cos(a) * Math.cos(b);
  } else if (chart === 1) {
    // Equal-area octahedral square, as `sphere_decode`.
    const p = Math.abs(x), q = Math.abs(y), d = 1 - (p + q), r = 1 - Math.abs(d);
    const phi = ((1 + (r > 1e-9 ? Math.max(-1, Math.min(1, (q - p) / r)) : 0)) * Math.PI) / 4;
    const s = r * Math.sqrt(2 - r * r);
    n[0] = s * Math.cos(phi) * (x < 0 ? -1 : 1); n[1] = s * Math.sin(phi) * (y < 0 ? -1 : 1);
    n[2] = (d >= 0 ? 1 : -1) * (1 - r * r);
  } else {
    const bend = (t: number): number => Math.PI * t + Math.sin(2 * Math.PI * t) * (0.0863 + 0.0037 * Math.cos(2 * Math.PI * t));
    const a = bend(x), b = bend(y);
    const sx = Math.sin(a) * Math.sqrt(1 - 0.5 * Math.sin(b) ** 2), sy = Math.sin(b) * Math.sqrt(1 - 0.5 * Math.sin(a) ** 2);
    n[0] = (sx + sy) * Math.SQRT1_2; n[1] = (sy - sx) * Math.SQRT1_2; n[2] = Math.cos(a) * Math.cos(b);
  }
  const len = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
  n[0]! /= len; n[1]! /= len; n[2]! /= len;
}

/** The globe, turned as `rotate_globe` turns it. z > 0 faces the viewer. */
export function projectGlobe(yaw: number, pitch: number, chart: number): Project {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const n = new Float32Array(3);
  return (u, v, out) => {
    onGlobe(u, v, chart, n);
    const depth = cy * n[2]! - sy * n[0]!;
    out[0] = cy * n[0]! + sy * n[2]!;
    out[1] = cp * n[1]! + sp * depth;
    out[2] = cp * depth - sp * n[1]!;
  };
}
