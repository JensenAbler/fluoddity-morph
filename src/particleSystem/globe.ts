/** Same native octahedral coordinates as sphere_decode in surface.wgsl. */
export function onGlobe(u: number, v: number, n: Float32Array): void {
  const x = u * 2 - 1, y = v * 2 - 1;
  const p = Math.abs(x), q = Math.abs(y), d = 1 - (p + q), r = 1 - Math.abs(d);
  const phi = ((1 + (r > 1e-9 ? Math.max(-1, Math.min(1, (q - p) / r)) : 0)) * Math.PI) / 4;
  const s = r * Math.sqrt(2 - r * r);
  n[0] = s * Math.cos(phi) * (x < 0 ? -1 : 1); n[1] = s * Math.sin(phi) * (y < 0 ? -1 : 1);
  n[2] = (d >= 0 ? 1 : -1) * (1 - r * r);
  const len = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
  n[0]! /= len; n[1]! /= len; n[2]! /= len;
}
