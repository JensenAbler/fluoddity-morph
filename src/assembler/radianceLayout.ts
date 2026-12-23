/**
 * Radiance cascades: the pure layout math, kept apart from the GPU code so it
 * runs under `node --test`.
 *
 * ## What the cascades are
 *
 * 2D global illumination by cascaded radiance probes (Sannikov's radiance
 * cascades). The picture is shrunk into a small SCENE texture whose colour is
 * the light each texel gives off and whose alpha is how much it blocks. Then a
 * stack of cascades measures the light arriving at a grid of probes:
 *
 *     cascade n   probes every 2^(n+1) texels, 4^(n+1) ray directions,
 *                 each ray covering one distance band [start_n, end_n)
 *
 * Each cascade has a quarter as many probes as the one below and four times
 * as many directions, so every cascade costs the same: one texel per (probe,
 * direction), the same size as the scene. Near light is resolved finely in
 * position, far light finely in angle, which is what makes it cheap.
 *
 * The bands grow by 4x: cascade 0 covers [0, b), cascade 1 [b, 5b), cascade 2
 * [5b, 21b) and so on, until the top band reaches across the whole scene.
 *
 * ## The texture layout is DIRECTION-FIRST
 *
 * A cascade texture is split into D x D blocks (D = 2^(n+1)), one per
 * direction, and inside a block the probes sit in their spatial order. So the
 * same direction at neighbouring probes is a neighbouring texel, and the
 * hardware's bilinear filter interpolates between probes for free -- which is
 * the step the merge uses to read the cascade above. That only works if every
 * block holds a whole number of probes, so both sides are rounded up to a
 * multiple of the TOP cascade's block count.
 */

/** Scene long side, in texels, for each quality step (index = quality). */
export const RADIANCE_LONG_SIDE = [0, 192, 256, 384, 512, 768] as const;

/** The quality range the setting accepts. */
export const RADIANCE_QUALITY_MIN = 1;
export const RADIANCE_QUALITY_MAX = RADIANCE_LONG_SIDE.length - 1;

/**
 * Ray steps per band. Cascade 0's band is only `BASE_INTERVAL` long, so it
 * takes fewer; the cap is what bounds the cost of the far cascades, which
 * read the scene's blurrier mips to make each long step stand for its length.
 */
export const RADIANCE_MAX_STEPS = [0, 6, 8, 8, 10, 12] as const;

/**
 * Cascade 0's band length, in scene texels. Equal to cascade 0's probe
 * spacing (2), the usual choice: shorter leaves gaps between probes that show
 * as a grid, longer blurs near contact shadows.
 */
export const BASE_INTERVAL = 2;

export interface RadianceLayout {
  /** Scene and cascade texture size, in texels. Multiples of 2^cascades. */
  readonly width: number;
  readonly height: number;
  /** How many cascades. The top one's band reaches past the scene diagonal. */
  readonly cascades: number;
  /** The quality step this was built for, after clamping. */
  readonly quality: number;
}

/** Clamp a stored quality to a step this module knows. */
export function clampQuality(quality: number): number {
  if (!Number.isFinite(quality)) return 2;
  return Math.min(RADIANCE_QUALITY_MAX, Math.max(RADIANCE_QUALITY_MIN, Math.round(quality)));
}

/** Where cascade `n`'s band starts and ends, in scene texels. */
export function cascadeInterval(n: number): readonly [number, number] {
  const start = (BASE_INTERVAL * (4 ** n - 1)) / 3;
  const end = (BASE_INTERVAL * (4 ** (n + 1) - 1)) / 3;
  return [start, end];
}

/** Steps a ray takes across cascade `n`'s band. */
export function cascadeSteps(n: number, quality: number): number {
  const [start, end] = cascadeInterval(n);
  const cap = RADIANCE_MAX_STEPS[clampQuality(quality)]!;
  return Math.max(1, Math.min(cap, Math.ceil(end - start)));
}

/**
 * The layout for a source frame of `width` x `height`, or null for a frame
 * with no area.
 */
export function radianceLayout(
  width: number,
  height: number,
  quality: number,
): RadianceLayout | null {
  if (!(width > 0) || !(height > 0)) return null;
  const q = clampQuality(quality);
  const long = RADIANCE_LONG_SIDE[q]!;
  // Never ABOVE the source: upsizing would only cost more for the same light.
  const scale = Math.min(1, long / Math.max(width, height));
  const w0 = Math.max(2, Math.round(width * scale));
  const h0 = Math.max(2, Math.round(height * scale));

  // Enough cascades that the top band reaches across the whole scene, so
  // light from one corner can arrive in the other. Measured on the ROUNDED
  // size, which grows with the cascade count, hence the loop.
  let cascades = 1;
  for (;;) {
    const blocks = 2 ** cascades;
    const w = Math.ceil(w0 / blocks) * blocks;
    const h = Math.ceil(h0 / blocks) * blocks;
    if (cascadeInterval(cascades - 1)[1] >= Math.hypot(w, h) || cascades >= 8) {
      return { width: w, height: h, cascades, quality: q };
    }
    cascades++;
  }
}
