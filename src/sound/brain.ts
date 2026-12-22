/**
 * A creature's brain, read as an instrument.
 *
 * Every particle steers with ten Fourier neurons. Each one takes the four
 * numbers its two sensors report, forms `phase = dot(senses, frequency)`, and
 * adds `amplitude * [sin, cos, sin 2x, cos 2x]` of that phase to the steering.
 *
 * THAT IS ALREADY A SYNTHESIZER. Swing the senses round a loop at an audible
 * rate and `sin(a cos wt + b sin wt + c)` is phase modulation, the operator an
 * FM synth is made of. Ten neurons are ten operators; the rule's weights are the
 * patch. So nothing here invents a timbre for a creature. It asks its own
 * network what it would do as its senses go once round, and plays the answer.
 *
 * WHICH LOOP is the other half, and it is measured rather than chosen: the
 * ellipse that a group of real particles' senses are spread over right now. A
 * group that feels many different things traces a wide loop and speaks in rich,
 * busy waves. A group that all feels the same traces none, and falls silent.
 * That is Jensen's "0 kelvin", and it needs no detector here.
 *
 * TWO EARS, because the network is evaluated twice per particle -- once as is,
 * once with left and right sensors swapped -- to cancel any preference for
 * turning one way. The physics averages the two. The left ear hears the first
 * and the right ear hears the second.
 *
 * Pure: no GPU, no audio. The shader this mirrors is `fourier_term` in
 * entityUpdate.wgsl; `sound.test.ts` pins the arithmetic.
 */

import { STEPS, type Timbre } from './synthEvolve.ts';

/** Floats in one rule: ten centers of (frequency xyzw, amplitude xyzw). */
export const RULE_FLOATS = 80;
/** Samples in one voice's single-cycle wave. */
export const WAVE = 256;
const HARMONICS = 20;

// One turn of the loop, and the partials it is analysed into.
const COS = Float32Array.from({ length: STEPS }, (_, k) => Math.cos((2 * Math.PI * k) / STEPS));
const SIN = Float32Array.from({ length: STEPS }, (_, k) => Math.sin((2 * Math.PI * k) / STEPS));
const WAVE_COS = Float32Array.from({ length: WAVE }, (_, k) => Math.cos((2 * Math.PI * k) / WAVE));

/** One evaluation of a rule: what this brain answers to these four senses. */
export function think(rule: ArrayLike<number>, at: number, s: ArrayLike<number>, out: Float32Array): void {
  let x = 0, y = 0, z = 0, w = 0;
  for (let i = 0; i < 10; i++) {
    const c = at + i * 8;
    const phase = s[0]! * rule[c]! + s[1]! * rule[c + 1]! + s[2]! * rule[c + 2]! + s[3]! * rule[c + 3]!;
    const amp = rule[c + 7]!;
    const offset = 2 * i * 0.6283 + amp * 3.14159;
    x += rule[c + 4]! * Math.sin(phase + offset);
    y += rule[c + 5]! * Math.cos(phase + offset * 0.7);
    z += rule[c + 6]! * Math.sin(phase * 2 + offset * 1.3);
    w += amp * Math.cos(phase * 2 + offset * 0.5);
  }
  out[0] = x; out[1] = y; out[2] = z; out[3] = w;
}

/** The ellipse a group's senses are spread over. */
export interface Loop {
  readonly center: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
}

export function makeLoop(): Loop {
  return {
    center: new Float32Array(4),
    a: Float32Array.of(0.5, 0.1, 0.5, -0.1),
    b: Float32Array.of(0.1, 0.5, -0.1, 0.5),
  };
}

/**
 * Fit the loop to `n` sensor readings (four floats each), easing toward it by
 * `ease`. The axes are the two widest directions of the spread, found by power
 * iteration started from the previous answer. Starting there is what keeps an
 * axis from flipping sign between readings, which would click.
 */
export function fitLoop(loop: Loop, senses: Float32Array, n: number, ease: number): void {
  if (n < 3) return;
  const mean = [0, 0, 0, 0];
  for (let k = 0; k < n; k++) for (let d = 0; d < 4; d++) mean[d]! += senses[k * 4 + d]! / n;
  const cov = new Float32Array(16);
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < 4; i++) {
      const di = senses[k * 4 + i]! - mean[i]!;
      for (let j = i; j < 4; j++) cov[i * 4 + j]! += (di * (senses[k * 4 + j]! - mean[j]!)) / n;
    }
  }
  for (let i = 0; i < 4; i++) for (let j = 0; j < i; j++) cov[i * 4 + j] = cov[j * 4 + i]!;

  const first = widest(cov, loop.a, null);
  const second = widest(cov, loop.b, first.dir);
  for (let d = 0; d < 4; d++) {
    loop.center[d]! += (mean[d]! - loop.center[d]!) * ease;
    // sqrt 2 so the loop's own spread equals the particles'.
    loop.a[d]! += (first.dir[d]! * first.sd * Math.SQRT2 - loop.a[d]!) * ease;
    loop.b[d]! += (second.dir[d]! * second.sd * Math.SQRT2 - loop.b[d]!) * ease;
  }
}

function widest(cov: Float32Array, from: Float32Array, avoid: number[] | null): { dir: number[]; sd: number } {
  let v = [from[0]! + 1e-6, from[1]! + 2e-6, from[2]! - 1e-6, from[3]! + 1e-6];
  let size = 0;
  for (let round = 0; round < 5; round++) {
    if (avoid !== null) {
      const along = v[0]! * avoid[0]! + v[1]! * avoid[1]! + v[2]! * avoid[2]! + v[3]! * avoid[3]!;
      v = v.map((x, d) => x - along * avoid[d]!);
    }
    const len = Math.hypot(v[0]!, v[1]!, v[2]!, v[3]!);
    if (len < 1e-12) v = avoid === null ? [1, 0, 0, 0] : [avoid[1]!, -avoid[0]!, avoid[3]!, -avoid[2]!];
    else v = v.map((x) => x / len);
    const next = [0, 1, 2, 3].map(
      (i) => cov[i * 4]! * v[0]! + cov[i * 4 + 1]! * v[1]! + cov[i * 4 + 2]! * v[2]! + cov[i * 4 + 3]! * v[3]!,
    );
    size = next[0]! * v[0]! + next[1]! * v[1]! + next[2]! * v[2]! + next[3]! * v[3]!;
    if (round === 4 || Math.hypot(next[0]!, next[1]!, next[2]!, next[3]!) < 1e-12) break;
    v = next;
  }
  return { dir: v, sd: Math.sqrt(Math.max(0, size)) };
}

/** How far one lap swings the neurons' phases, in radians: the FM index. */
export function swing(rule: ArrayLike<number>, at: number, loop: Loop): number {
  let sum = 0, weight = 0;
  for (let i = 0; i < 10; i++) {
    const c = at + i * 8;
    let pa = 0, pb = 0, w = 0;
    for (let d = 0; d < 4; d++) {
      pa += rule[c + d]! * loop.a[d]!;
      pb += rule[c + d]! * loop.b[d]!;
      w += rule[c + 4 + d]! ** 2;
    }
    sum += w * (pa * pa + pb * pb);
    weight += w;
  }
  return weight > 0 ? Math.sqrt(sum / weight) : 0;
}

/** A gentle tilt, then a floor well under the band where a steady tone hurts. */
export function safe(hz: number): number {
  if (hz > 2600) return 0;
  return 1 / (1 + (hz / 620) ** 2) * Math.min(1, (2600 - hz) / 800);
}

const ears = [new Float32Array(STEPS), new Float32Array(STEPS)] as const;
const sense = new Float32Array(4);
const answer = new Float32Array(4);

/**
 * One lap, as one cycle of a wave for each ear, written to `waves` at `at`
 * (left then right, `WAVE` samples each). Returns how strongly the brain
 * answered, before any levelling: 0 is a group that feels nothing change.
 *
 * Only partials that `safe` allows at this pitch survive, so the result can
 * neither alias nor whistle, however violently the rule folds the loop.
 */
export function brainWave(
  rule: ArrayLike<number>, ruleAt: number, loop: Loop, hz: number, waves: Float32Array, at: number,
  timbre?: Timbre,
): number {
  const { center: c, a, b } = loop;
  for (let k = 0; k < STEPS; k++) {
    // Warp the path in the group's own sensor plane. If both measured axes
    // collapse, every path still visits just one point and makes no note.
    const u = timbre ? timbre.u[k]! : COS[k]!;
    const v = timbre ? timbre.v[k]! : SIN[k]!;
    const s0 = c[0]! + a[0]! * u + b[0]! * v, s1 = c[1]! + a[1]! * u + b[1]! * v;
    const s2 = c[2]! + a[2]! * u + b[2]! * v, s3 = c[3]! + a[3]! * u + b[3]! * v;
    sense[0] = s0; sense[1] = s1; sense[2] = s2; sense[3] = s3;
    think(rule, ruleAt, sense, answer);
    ears[0][k] = answer[0]! + 0.7 * answer[1]! + 0.4 * (answer[2]! + answer[3]!);
    // The mirror: sensors swapped, sideways reversed, then the answer turned back.
    sense[0] = s2; sense[1] = -s3; sense[2] = s0; sense[3] = -s1;
    think(rule, ruleAt, sense, answer);
    ears[1][k] = answer[0]! - 0.7 * answer[1]! + 0.4 * (answer[2]! - answer[3]!);
  }
  let strength = 0;
  for (let e = 0; e < 2; e++) {
    const x = ears[e as 0 | 1];
    let mean = 0;
    for (let k = 0; k < STEPS; k++) mean += x[k]! / STEPS;
    let power = 0;
    for (let k = 0; k < STEPS; k++) power += (x[k]! - mean) ** 2 / STEPS;
    strength += power / 2;
    const out = at + e * WAVE;
    waves.fill(0, out, out + WAVE);
    for (let h = 1; h <= HARMONICS; h++) {
      // Reserve room for the worklet's quiver and vibrato. The evolving
      // low pass can only attenuate partials that passed the ear guard.
      let keep = safe(h * hz * (timbre ? 1.04 : 1));
      if (keep === 0) break;
      if (timbre) {
        keep *= Math.exp(-timbre.rolloff * h) / Math.sqrt(1 + (h * hz / timbre.cutoff) ** 4);
      }
      let re = 0, im = 0;
      for (let k = 0; k < STEPS; k++) {
        const p = (h * k) % STEPS;
        re += x[k]! * COS[p]!;
        im += x[k]! * SIN[p]!;
      }
      re *= (2 * keep) / STEPS;
      im *= (2 * keep) / STEPS;
      for (let k = 0; k < WAVE; k++) {
        const p = (h * k) % WAVE;
        waves[out + k]! += re * WAVE_COS[p]! + im * WAVE_COS[(p + WAVE * 0.75) % WAVE]!;
      }
    }
  }
  strength = Math.sqrt(strength);
  // Level comes from `strength`; the wave itself is evened out so a dense rule
  // is not simply a louder one. The floor keeps silence silent.
  let power = 0;
  for (let k = 0; k < 2 * WAVE; k++) power += waves[at + k]! ** 2 / (2 * WAVE);
  const gain = 1 / Math.max(0.12, Math.sqrt(power));
  for (let k = 0; k < 2 * WAVE; k++) waves[at + k]! *= gain;
  return strength;
}
