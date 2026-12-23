// Display settings only. No controller inputs, world uniforms or project data.
export const SOURCES = [
  ['Hue', 'The chosen hue moves outward. Its opposite moves inward.'],
  ['Speed', 'Faster particles move outward.'],
  ['Neural color signal', 'Use the raw network output before color settings.'],
  ['Heading', 'Face the selected angle to move outward.'],
  ['Horizontal velocity', 'Rightward motion moves outward.'],
  ['Vertical velocity', 'Upward motion moves outward.'],
  ['Outward motion', 'Separate motion toward and away from the globe’s front pole at its starting orientation.'],
  ['Circulation', 'Separate clockwise and counterclockwise motion around the starting front pole.'],
  ['Cohort', 'Each cohort gets a stable radius.'],
  ['Even / odd cohorts', 'Split alternating cohorts between two shells.'],
  ['Particle identity', 'Give every particle a fixed, scattered depth.'],
  ['Distance from pole', 'Lift particles farther from the starting front pole.'],
  ['Horizontal bands', 'Horizontal waves follow the sphere.'],
  ['Vertical bands', 'Vertical waves follow the sphere.'],
  ['Rings', 'Ripples radiate from the starting front pole.'],
  ['Lattice', 'Alternating peaks and valleys tile the sphere.'],
  ['Trail strength', 'Lift particles in strong local currents.'],
  ['Trail alignment', 'Ride above the surface when moving with the local current.'],
  ['Trail crossing', 'Separate left and right crossings of the current.'],
  ['Trail direction', 'Lift currents pointing toward the selected angle.'],
  ['Luminance', 'Lift brighter colors before bloom and exposure.'],
  ['Red channel', 'Use the red component of particle color.'],
  ['Green channel', 'Use the green component of particle color.'],
  ['Blue channel', 'Use the blue component of particle color.'],
  ['Hue harmonics', 'Repeat the color wheel to create multiple peaks.'],
  ['Spiral', 'Wind three arms around the sphere.'],
] as const;
export const CURVES = ['Linear', 'Soft peaks', 'Sharp peaks', 'Two shells', 'Five shells', 'Fold', 'Wave'] as const;
export interface DepthMix {
  a: number; b: number; amount: number; second: number;
  gain: number; angle: number; curve: number;
  size: number; perspective: number; solid: boolean;
}
export const DEFAULT_DEPTH: DepthMix = {
  a: 0, b: 1, amount: 30, second: 0, gain: 1, angle: 30, curve: 0,
  size: 1, perspective: 0.27, solid: false,
};

interface Preset { id: string; label: string; mix: DepthMix }
function preset(id: string, label: string, a: number, amount: number, extra: Partial<DepthMix> = {}): Preset {
  return { id, label, mix: { ...DEFAULT_DEPTH, a, amount, ...extra } };
}
export const DEPTH_PRESETS = [
  preset('warm', 'Warm outside', 0, 30),
  preset('cool', 'Cool outside', 0, -36),
  preset('surface', 'Single surface', 0, 0),
  preset('speed', 'Fast outside', 1, 37, { b: 0 }),
  preset('signal', 'Neural relief', 2, 36, { curve: 1, gain: 2 }),
  preset('tide', 'Countercurrents', 3, 38, { b: 0, second: 12, angle: 90 }),
  preset('breath', 'Inhale & exhale', 6, 40, { curve: 1 }),
  preset('spin', 'Opposing spins', 7, 32, { b: 1, second: 17 }),
  preset('cohorts', 'Cohort orbits', 8, 48, { b: 0, second: 8 }),
  preset('binary', 'Twin shells', 0, 26, { curve: 3, b: 1, second: 6 }),
  preset('cloud', 'Star cloud', 10, 55, { b: 0, second: 17, perspective: 0.36 }),
  preset('iris', 'Iris', 11, -42, { b: 6, second: 14 }),
  preset('ribbons', 'Ribbons', 12, 28, { b: 13, second: -17, gain: 1.5 }),
  preset('ripple', 'Ripple rings', 14, 27, { b: 0, second: 15 }),
  preset('lattice', 'Crystal lattice', 15, 38, { curve: 4, solid: true, size: 1.25 }),
  preset('trail', 'Trail peaks', 16, 38, { b: 1, second: 10, gain: 2 }),
  preset('current', 'Slipstream', 17, 32, { b: 18, second: 17 }),
  preset('prism', 'Prism', 24, 35, { b: 20, second: 12, curve: 2 }),
  preset('spiral', 'Spiral arms', 25, 26, { b: 7, second: 20 }),
  preset('electric', 'Electric blue', 23, 32, { b: 2, second: 12, curve: 6, solid: true }),
];
/** Copy just the live controls, dropping the old projection and any storage-only fields. */
export function depthFields(m: DepthMix): DepthMix {
  const { a, b, amount, second, gain, angle, curve, size, perspective, solid } = m;
  return { a, b, amount, second, gain, angle, curve, size, perspective, solid };
}

export function validMix(m: unknown): m is DepthMix {
  if (!m || typeof m !== 'object') return false;
  const d = m as DepthMix;
  const within = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max;
  const index = (v: number, n: number) => Number.isInteger(v) && within(v, 0, n - 1);
  return index(d.a, SOURCES.length) && index(d.b, SOURCES.length) &&
    index(d.curve, CURVES.length) &&
    within(d.amount, -75, 75) && within(d.second, -75, 75) && within(d.gain, 0.1, 6) &&
    within(d.size, 0.4, 3) && within(d.perspective, 0, 0.42) && within(d.angle, 0, 360) &&
    typeof d.solid === 'boolean';
}

export function shuffleDepth(previous: DepthMix, random = Math.random): DepthMix {
  const pick = (n: number) => Math.floor(random() * n);
  const a = pick(SOURCES.length);
  const b = (a + 1 + pick(SOURCES.length - 1)) % SOURCES.length;
  const sign = () => pick(2) ? -1 : 1;
  return { ...previous, a, b, amount: sign() * (24 + pick(24)), second: sign() * (9 + pick(16)),
    angle: pick(12) * 30, curve: pick(CURVES.length), gain: (5 + pick(20)) / 10 };
}

export class SphereDepth {
  mix = { ...DEFAULT_DEPTH };
  // Keep the mix ready for Show depth. A fresh sphere starts on its surface.
  bypass = true;
  open = false;

  apply(mix: DepthMix): void {
    this.mix = depthFields(mix);
    this.bypass = false;
  }

  // Three vec4s, shared by every temporal sample and never sent to physics.
  pack(hasTrails: boolean): Float32Array<ArrayBuffer> {
    const m = this.mix;
    return new Float32Array([
      m.a, this.bypass ? 0 : m.amount / 100, m.b, this.bypass ? 0 : m.second / 100,
      m.gain, m.angle / 360, m.curve, 0,
      m.size, m.perspective, Number(m.solid), Number(hasTrails),
    ]);
  }
}
