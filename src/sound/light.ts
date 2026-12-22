/**
 * Colour as frequency.
 *
 * Visible light is an oscillation too, about forty octaves above hearing: red
 * near 440 THz, violet near 725. Halve those forty times and the whole rainbow
 * lands between roughly 400 and 660 Hz, still in the same proportions. So a
 * creature's hue IS its pitch here, and nothing in this file was tuned by ear.
 */

/** Light frequency / 2^40 in Hz, every 30 degrees of hue from 0 to 270. */
const HERTZ = [400.2, 445.7, 470.2, 491.1, 512.1, 534.8, 556.6, 580.3, 605.7, 659.4] as const;

export const RED_HZ = HERTZ[0];
export const VIOLET_HZ = HERTZ[9];

const wrap = (h: number): number => h - Math.floor(h);

/**
 * The pitch of a hue in turns [0, 1).
 *
 * MAGENTA HAS NO WAVELENGTH. Nothing in a rainbow is magenta: the eye reports
 * it when red and violet arrive together. So past violet a voice has to pick an
 * end, and `end` says which. Voices are split between the two, which is what
 * makes a magenta creature beat against itself.
 */
export function lightHz(hue: number, end: 0 | 1): number {
  const deg = wrap(hue) * 360;
  if (deg > 270) {
    // Closer to red than to violet at rose, so the violet voices slide home.
    const x = (deg - 270) / 90;
    return end === 0 ? RED_HZ : VIOLET_HZ + (RED_HZ - VIOLET_HZ) * Math.max(0, x - 0.75) * 4;
  }
  const i = Math.min(8, Math.floor(deg / 30));
  const t = (deg - i * 30) / 30;
  return HERTZ[i]! + (HERTZ[i + 1]! - HERTZ[i]!) * t;
}

/** Share one hue between its two nearest bands. Adds `weight` in total. */
export function addToBands(bands: Float32Array, hue: number, weight: number): void {
  const x = wrap(hue) * 12;
  const i = Math.floor(x);
  const t = x - i;
  // Twelve 30-degree steps; the last two (magenta, rose) share the tenth voice.
  bands[slot(i)]! += weight * (1 - t);
  bands[slot(i + 1)]! += weight * t;
}

/** The textures the synth can play, one per named colour. */
export const BAND_NAMES = ['red', 'orange', 'yellow', 'green', 'cyan', 'azure', 'blue', 'violet', 'magenta'] as const;
export const BANDS = BAND_NAMES.length;

/** Twelve 30-degree steps onto nine textures: lime is green, spring is cyan, rose is magenta. */
const SLOT = [0, 1, 2, 3, 3, 4, 4, 5, 6, 7, 8, 8] as const;
function slot(step: number): number {
  return SLOT[step % 12]!;
}
