/**
 * SynthEvolve, played by the moving field. Adapted from Jensen's
 * synth-evolve-src/client/src/lib/{grammar,evolution,audio-engine}.ts.
 *
 * The same evolving shape plays the stereo oscillator pair and traces the
 * two measured directions of a creature's senses. The creature's response
 * in turn shapes the sound of the pair.
 */

export const STEPS = 128;
const TAU = 2 * Math.PI;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const unit = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (t: number): number => t * t * (3 - 2 * t);

// SynthEvolve's single-partial X/Y Fourier shapes. Phase is in turns.
// Y is the cosine axis so a circle follows Fluoddity's original ellipse.
function shape(x: number, y: number, phase: number) {
  return {
    x, y, phase,
    u: Float32Array.from({ length: STEPS }, (_, k) => Math.sin(TAU * (y * k / STEPS + phase))),
    v: Float32Array.from({ length: STEPS }, (_, k) => Math.sin(TAU * x * k / STEPS)),
  };
}

const circle = shape(1, 1, 0.25);
const shapes = [
  circle, shape(1, 2, 0), shape(2, 1, 0), shape(3, 2, 0.125),
  shape(3, 4, 0.125), shape(5, 4, 0.125), shape(5, 3, 0.125), shape(1, 1, 0),
];

/** One period of X on the left and Y on the right, followed at the same
 * phase in the worklet. The root and cutoff have their own smooth glides. */
export interface Lead {
  wave: Float32Array;
  hz: number;
  cutoff: number;
  level: number;
  arp: Arpeggio;
}

const PERIOD = 256;

// SynthEvolve's PeriodicWave convention uses cos(h*t - phase). Interpolate
// both the amplitude and phase of each harmonic, including missing slots.
// Each axis is normalised independently as it is in createPeriodicWave.
function axis(out: Float32Array, at: number, a: number, b: number, phaseA: number,
  phaseB: number, blend: number, rolloff: number): void {
  const angleA = TAU * mix(phaseA, a === b ? phaseB : 0, blend);
  const angleB = TAU * mix(a === b ? phaseA : 0, phaseB, blend);
  const gainA = (1 - blend) * Math.exp(-rolloff * a);
  const gainB = blend * Math.exp(-rolloff * b);
  let peak = 0;
  for (let i = 0; i < PERIOD; i++) {
    const t = TAU * i / PERIOD;
    const value = gainA * Math.cos(a * t - angleA) + gainB * Math.cos(b * t - angleB);
    out[at + i] = value;
    peak = Math.max(peak, Math.abs(value));
  }
  const gain = 1 / Math.max(peak, 0.01);
  for (let i = 0; i < PERIOD; i++) out[at + i]! *= gain;
}

export interface Timbre {
  u: Float32Array;
  v: Float32Array;
  cutoff: number;
  rolloff: number;
}

// Each dimension finishes its own phrase, carrying any overshoot into the
// next one. Sample the grammar only at a boundary, never per frame.
class Layer<T> {
  from: T;
  to: T;
  private duration: number;
  private elapsed = 0;

  private readonly choose: (previous?: T) => T;
  private readonly seconds: () => number;

  constructor(choose: (previous?: T) => T, seconds: () => number) {
    this.choose = choose;
    this.seconds = seconds;
    this.from = choose();
    this.to = choose(this.from);
    this.duration = seconds();
  }

  advance(dt: number): number {
    this.elapsed += dt;
    while (this.elapsed >= this.duration) {
      this.elapsed -= this.duration;
      this.from = this.to;
      this.to = this.choose(this.from);
      this.duration = this.seconds();
    }
    return smooth(this.elapsed / this.duration);
  }
}

// Cutoff and harmonic decay, then air and detune in cents.
const brightness = [[200, 600, 0.3, 0.5], [600, 1500, 0.5, 0.7], [1500, 4000, 0.7, 0.9]] as const;
const textures = [[0, 0.02, 0, 2], [0.03, 0.08, 2, 8], [0.08, 0.15, 8, 20]] as const;
// Still, breathing, tremolo and vibrato. Depth followed by rate in Hz.
const modes = [[0, 0.05, 0.1, 0.3], [0.1, 0.25, 0.2, 0.8], [0.15, 0.35, 2, 6], [0.02, 0.08, 4, 8]] as const;
const registers = [[52, 85], [85, 120], [120, 169], [169, 265]] as const;
type Shape = { path: typeof circle; root: number };
type Colour = { cutoff: number; decay: number; air: number; spread: number };
type Modulation = { rate: number; tremolo: number; vibrato: number };
type Pattern = 'up' | 'down' | 'updown' | 'scatter';
const patterns = ['up', 'down', 'updown', 'scatter'] as const;
interface Arpeggio {
  ceiling?: number;
  pattern: Pattern;
  octaves: number;
  /** Steps per four-beat measure at 120 BPM, and the sounding fraction of a step. */
  division: number;
  gate: number;
}

export class SynthEvolve {
  private readonly shape: Layer<Shape>;
  private readonly colour: Layer<Colour>;
  private readonly mod: Layer<Modulation>;
  private readonly phrase: Layer<Arpeggio>;
  private beat = 0;
  private blend = 0;
  private momentum = 0;
  private activity = 0;
  private root = 110;
  private morph = 0;
  readonly timbre: Timbre = {
    u: new Float32Array(STEPS), v: new Float32Array(STEPS), cutoff: 0, rolloff: 0,
  };
  // Copied to the worklet at probe rate. A continuous phase there keeps the
  // modulation smooth even when the display misses frames.
  readonly modulation = new Float32Array(3);
  air = 0;
  spread = 0;

  constructor(random: () => number) {
    const between = (lo: number, hi: number): number => mix(lo, hi, random());
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    this.shape = new Layer<Shape>((previous) => {
      const path = pick(shapes.filter(s => s !== previous?.path));
      // Enter at SynthEvolve's 110 Hz drone. Avoid consecutive stretches
      // pinned in the same register, especially near the treble ceiling.
      if (!previous) return { path, root: 110 };
      const [lo, hi] = pick(registers.filter(([min, max]) => previous.root < min || previous.root >= max));
      return { path, root: between(lo, hi) };
    }, () => between(60, 90));
    this.colour = new Layer(() => {
      const [lo, hi, dark, bright] = pick(brightness);
      const [dry, wet, narrow, wide] = pick(textures);
      return { cutoff: between(lo, hi), decay: between(dark, bright),
        air: between(dry, wet), spread: between(narrow, wide) };
    }, () => between(30, 50));
    this.mod = new Layer(() => {
      const mode = pick(modes);
      const [min, max, slow, fast] = mode;
      const depth = between(min, max);
      return { rate: between(slow, fast), tremolo: mode === modes[3] ? 0 : depth,
        vibrato: mode === modes[3] ? depth * 0.14 : 0 };
    }, () => between(15, 25));
    // The climb, descent, wave and scatter in SynthEvolve's grammar.
    // Leave enough space between the shortest notes to hear the particles.
    this.phrase = new Layer<Arpeggio>(previous => {
      const pattern = pick(patterns.filter(p => p !== previous?.pattern));
      const octaves = pick([3, 4]);
      const division = pattern === 'scatter' ? between(10, 16)
        : pattern === 'updown' ? between(5, 10) : between(4, 8);
      const gate = pattern === 'scatter' ? between(.4, .62) : between(.58, .88);
      return { pattern, octaves, division, gate };
    }, () => between(6, 12));
  }

  /** A new creature gives evolution momentum without restarting a cycle. */
  arrive(): void { this.momentum = 1; }

  advance(seconds: number, motion: number, diversity: number, firing: number): void {
    const dt = Math.max(0, Math.min(0.5, seconds));
    const drive = unit(motion * (0.66 + 0.24 * diversity) + 0.32 * firing + 0.36 * this.momentum);
    this.momentum *= Math.exp(-dt / 2);
    this.activity += (drive - this.activity) * (1 - Math.exp(-dt / (drive > this.activity ? 0.8 : 1.7)));
    const elapsed = dt * (0.02 + 1.98 * this.activity);

    // Keep a little of the measured ellipse in every path so the original
    // fundamental survives even at 5:4. Interpolate coordinates before the
    // nonlinear neurons, never crossfade recordings of two instruments.
    const s = this.shape;
    const t = s.advance(elapsed * (1 + 7 * this.activity));
    this.morph = t;
    const depth = 0.5 + 0.31 * this.activity;
    this.root = mix(s.from.root, s.to.root, t);
    for (let k = 0; k < STEPS; k++) {
      this.timbre.u[k] = mix(circle.u[k]!, mix(s.from.path.u[k]!, s.to.path.u[k]!, t), depth);
      this.timbre.v[k] = mix(circle.v[k]!, mix(s.from.path.v[k]!, s.to.path.v[k]!, t), depth);
    }

    const c = this.colour;
    const f = c.advance(elapsed);
    this.timbre.cutoff = mix(c.from.cutoff, c.to.cutoff, f);
    this.timbre.rolloff = 0.04 * (1 - mix(c.from.decay, c.to.decay, f)) ** 1.5;
    this.air = mix(c.from.air, c.to.air, f);
    this.spread = mix(c.from.spread, c.to.spread, f);

    const m = this.mod;
    const w = m.advance(elapsed);
    const active = unit((this.activity - 0.2) / 0.8);
    this.modulation[0] = mix(m.from.rate, m.to.rate, w) * active;
    this.modulation[1] = mix(m.from.tremolo, m.to.tremolo, w) * active;
    this.modulation[2] = mix(m.from.vibrato, m.to.vibrato, w) * active;

    this.blend = this.phrase.advance(dt * (.55 + 1.15 * this.activity));
    this.beat = (this.beat + dt * active * (0.12 + 0.32 * this.activity)) % 1;
  }

  /** The field plays the same pair of oscillators as standalone SynthEvolve.
   * Its steering bends the common root and neural activity opens the filter.
   * A soft ceiling on the highest register keeps even the fifth partial warm. */
  lead(motion: number, bend: number, response: number): Lead {
    const a = this.shape.from.path, b = this.shape.to.path;
    const wave = new Float32Array(PERIOD * 2);
    axis(wave, 0, a.x, b.x, 0, 0, this.morph, this.timbre.rolloff);
    axis(wave, PERIOD, a.y, b.y, a.phase, b.phase, this.morph, this.timbre.rolloff);
    const base = this.root * 2 ** (bend / 12);
    const hz = base <= 270 ? base : 270 + 90 * (1 - Math.exp(-(base - 270) / 90));
    const { from, to } = this.phrase;
    return {
      wave, hz,
      arp: {
        pattern: from.pattern, octaves: from.octaves,
        division: Math.round(mix(from.division, to.division, this.blend) * (.82 + .36 * this.activity)),
        gate: mix(from.gate, to.gate, this.blend),
      },
      cutoff: this.timbre.cutoff * (0.85 + 0.65 * response),
      level: Math.sqrt(unit(motion + 0.35 * response)),
    };
  }

  // Compress SynthEvolve's root range into the low register of
  // the hollow body. A 110 Hz root recovers its original 58 Hz resonance.
  get bodyHz(): number { return 58 * (this.root / 110) ** 0.32; }

  /** Arpeggiate the existing voices with overlapping accents. The root
   * favours a register while the hue of each group still sets its pitch. */
  accent(hz: number, voice: number): number {
    const note = unit(Math.log2(hz / 45) / 3);
    const focus = 1 / (1 + 2 * Math.log2(hz / this.root) ** 2);
    const sweep = (pattern: Pattern): number => {
      const offset = pattern === 'scatter' ? voice * 0.382
        : pattern === 'updown' ? 0.5 * note : 0.8 * note;
      const direction = pattern === 'down' ? -1 : 1;
      const phase = pattern === 'updown' ? Math.min(this.beat, 1 - this.beat) : this.beat;
      return (0.5 + 0.5 * Math.cos(TAU * (phase - offset * direction))) ** 5;
    };
    const pulse = mix(sweep(this.phrase.from.pattern), sweep(this.phrase.to.pattern), this.blend);
    return 1 + this.activity * (0.56 * focus + 1.15 * pulse - 0.32);
  }
}
