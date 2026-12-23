/**
 * The synthesizer. Runs on the browser's audio thread, one instance.
 *
 * Plain JavaScript in one file because an AudioWorklet module is fetched by URL
 * and cannot share the app's bundle. It knows nothing about particles: the page
 * posts a `Sound` (scene.ts) some twenty times a second, and everything between
 * two messages is interpolated here, so a dropped reading or a slow frame is
 * never audible.
 *
 * Signal path: SynthEvolve's stereo Fourier pair carries the melody. The
 * neural voices, colour textures and stripes share its room and play behind
 * it. A second gated pair plays octave runs. Individual particle firings
 * punctuate them. The same field sets the pace of rainstick seeds, bamboo,
 * bubbles and rolling marbles at a whisper. A tap plays one recording up
 * front, even when there's no movement in the field.
 *
 * WHAT KEEPS IT KIND TO EARS. The first soundtrack for this piece had steady
 * tones between 3 and 5 kHz, and Jensen heard fingernails on a chalkboard. So
 * nothing pitched here goes above 2.6 kHz, brightness is only ever noise, and
 * the noise that is allowed up there (embers, stripes) comes and goes.
 *
 * All audio state is allocated ahead of the render loop.
 */

const VOICES = 8;
const WAVE = 256;
const LINE = 192;
const BANDS = 9;
// Meter before the faders, so quieting the field doesn't silence a held note.
const METER = 0.15;
const BACKGROUND = METER * .18;
const DETAILS = .045;
const HELD_RMS = .070;
const BODY_MODES = [1, 1.605, 2.158, 2.712, 3.502];
const TAU = 2 * Math.PI;

// --- small tools ------------------------------------------------------------
let seed = 0x2f6e2b1;
/** White noise in -1..1. */
function noise() {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return seed / 2147483648;
}
const chance = () => (noise() + 1) / 2;

const TABLE = 4096;
const SINE = new Float32Array(TABLE + 1);
for (let i = 0; i <= TABLE; i++) SINE[i] = Math.sin((TAU * i) / TABLE);
/** Sine of a phase in turns, any size, non-negative or not. */
function sine(turns) {
  const x = (turns - Math.floor(turns)) * TABLE;
  const i = x | 0;
  return SINE[i] + (SINE[i + 1] - SINE[i]) * (x - i);
}

/** A state-variable filter: `run` then read `low` or `band`. Stable to retune. */
class Filter {
  constructor() { this.low = 0; this.band = 0; this.s1 = 0; this.s2 = 0; this.set(500, 1); }
  set(hz, q) {
    const g = Math.tan(Math.PI * Math.min(hz, sampleRate * 0.45) / sampleRate);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  run(x) {
    const v3 = x - this.s2;
    const v1 = this.a1 * this.s1 + this.a2 * v3;
    const v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1;
    this.s2 = 2 * v2 - this.s2;
    this.low = v2;
    this.band = v1 * this.k;
  }
}

/** Wanders between two values, picking a new target every so often. */
class Drift {
  constructor(lo, hi, slow, fast) {
    this.lo = lo; this.span = hi - lo; this.slow = slow; this.fast = fast;
    this.from = this.to = lo + this.span * chance(); this.t = 1; this.step = 1;
  }
  /** Advance by `dt` seconds. Cosine-eased, so it never has a corner. */
  next(dt) {
    this.t += dt * this.step;
    if (this.t >= 1) {
      this.from = this.to; this.to = this.lo + this.span * chance(); this.t = 0;
      this.step = this.slow + (this.fast - this.slow) * chance();
    }
    return this.from + (this.to - this.from) * (0.5 + 0.5 * sine(this.t * 0.5 - 0.25));
  }
}

// --- the band textures ------------------------------------------------------
// One per colour, each a pair of independent runs so it has real width.
// `tune(dt)` is called once a block; `run()` returns one sample.
const TEXTURES = [
  class Red { // combustion: rumble driven into a soft clip, lapping like flame
    constructor() {
      this.f = [new Filter(), new Filter()]; this.r = [new Filter(), new Filter(), new Filter()];
      this.r[0].set(100.05, 3.8); this.r[1].set(200.1, 4.5); this.r[2].set(400.2, 5.5);
      this.h = new Filter(); this.h.set(1300, 0.9);
      this.lap = new Drift(0.22, 1.35, 3, 11); this.slow = new Drift(0.55, 1.1, 0.3, 1.2); this.g = 0;
    }
    tune(dt, level) {
      this.f[0].set(140 + 260 * level, 0.7); this.f[1].set(260 + 300 * level, 0.7);
      this.to = this.lap.next(dt) * this.slow.next(dt);
    }
    run() {
      this.g += (this.to - this.g) * 0.004;
      const w = noise();
      this.f[0].run(w); this.f[1].run(this.f[0].low);
      const x = Math.tanh(this.f[1].low * 14 * this.g);
      this.r[0].run(x); this.r[1].run(x); this.r[2].run(x); this.h.run(w);
      return x * 0.4 + this.r[0].band * 0.5 + this.r[1].band * 0.45 + this.r[2].band * 0.3 + this.h.band * 0.09 * this.g * this.g;
    }
  },
  class Orange { // embers: crackle through small resonances, over a hiss that licks
    constructor() {
      this.a = new Filter(); this.b = new Filter(); this.s = new Filter(); this.b2 = new Filter();
      this.s.set(3300, 0.6); this.b2.set(891, 3.2); this.lick = new Drift(0.12, 1.2, 4, 17); this.g = 0; this.n = 0;
    }
    tune(dt, level) {
      this.to = this.lick.next(dt);
      this.p1 = (3 + 30 * level * level) / sampleRate; this.p2 = this.p1 * 2.4; this.p3 = (90 + 330 * level) / sampleRate;
      if (--this.n < 0) { this.n = 14; this.a.set(700 + 800 * chance(), 7); this.b.set(1500 + 1700 * chance(), 6); }
    }
    run() {
      this.g += (this.to - this.g) * 0.004;
      const w = noise();
      const u = chance();
      this.a.run(u < this.p1 ? 30 * noise() : 0); this.b.run(u < this.p2 ? 26 * noise() : 0);
      this.s.run(w * 0.10 * this.g * this.g + (u < this.p3 ? 1.6 * noise() : 0)); this.b2.run(w);
      return Math.tanh(this.a.band + this.b.band + this.s.band * 1.1 + this.b2.band * 0.35 * this.g);
    }
  },
  class Yellow { // a sputtering arc: a square-ish wave whose every corner strays
    constructor() {
      this.f = new Filter(); this.f.set(1250, 1); this.x = 0; this.y = 0; this.left = 0; this.gate = 0; this.g = 0; this.n = 0;
    }
    tune() {
      if (--this.n < 0) { this.n = 12 + ((chance() * 40) | 0); this.gate = chance() > 0.5 ? chance() : 0; }
    }
    run() {
      if (--this.left < 0) {
        this.left = sampleRate / (235 + 900 * chance()) / 6;
        this.y = Math.max(-1, Math.min(1, this.y + noise() * 0.9));
      }
      this.x += (this.y - this.x) * 0.25;
      this.g += (this.gate - this.g) * 0.01;
      this.f.run(this.x);
      return Math.tanh(this.f.band * 2.2) * this.g;
    }
  },
  class Green { // living: short formant pulses, in calls and rests, like something in a hedge
    constructor() {
      this.rate = new Drift(7, 31, 0.4, 2.1); this.wander = new Drift(0.78, 1.32, 0.15, 0.7);
      this.c1 = new Drift(-0.5, 1.2, 0.8, 3.2); this.c2 = new Drift(-0.7, 1.1, 1.1, 4.5);
      this.t = 0; this.p = 0; this.age = 1; this.m = new Filter(); this.g1 = this.g2 = 0;
    }
    tune(dt) {
      this.hz = 512.1 * this.wander.next(dt); this.step = this.rate.next(dt) / sampleRate;
      this.t1 = Math.max(0, this.c1.next(dt)); this.t2 = Math.max(0, this.c2.next(dt)); this.m.set(this.hz * 1.25, 3);
    }
    run() {
      this.t += this.step;
      if (this.t >= 1) { this.t -= 1; this.age = 0; this.p = 0; }
      this.age += 1 / sampleRate; this.p += this.hz / sampleRate;
      this.g1 += (this.t1 - this.g1) * 0.003; this.g2 += (this.t2 - this.g2) * 0.003;
      const e = Math.min(1, this.age / 0.003) * Math.exp(-this.age * 62);
      this.m.run(noise());
      return e * (sine(this.p) * this.g1 * 0.62 + sine(this.p * 2.01) * this.g2 * 0.4) + this.m.band * 0.10 + noise() * 0.02 * this.g1;
    }
  },
  class Cyan { // bowed glass: friction noise into the first modes of a wine glass
    constructor() {
      this.r = [new Filter(), new Filter(), new Filter(), new Filter()];
      this.bow = new Drift(-0.2, 1.3, 0.7, 4); this.w = new Drift(0.86, 1.14, 0.08, 0.4); this.g = 0;
      this.m = [new Drift(0.2, 1, 0.2, 1), new Drift(0.1, 1, 0.3, 1.3), new Drift(0, 1, 0.4, 1.9)]; this.k = [1, 1, 1];
    }
    tune(dt) {
      const f = 278.3 * this.w.next(dt); this.to = Math.max(0, this.bow.next(dt));
      this.r[0].set(f, 90); this.r[1].set(f * 2.32, 90); this.r[2].set(f * 4.25, 70); this.r[3].set(2900, 0.7);
      for (let i = 0; i < 3; i++) this.k[i] = this.m[i].next(dt);
    }
    run() {
      this.g += (this.to - this.g) * 0.002;
      const w = noise() * this.g; const r = this.r;
      r[0].run(w); r[1].run(w); r[2].run(w); r[3].run(w);
      return r[0].band * 3.4 * this.k[0] + r[1].band * 2.6 * this.k[1] + r[2].band * 1.2 * this.k[2] + r[3].band * 0.05;
    }
  },
  class Azure { // cold air moving through something hollow
    constructor() {
      this.r = [new Filter(), new Filter(), new Filter()];
      this.c = [new Drift(0.8, 1.3, 0.15, 0.7), new Drift(0.85, 1.25, 0.2, 0.9)]; this.gust = new Drift(0.35, 1.15, 0.4, 2); this.g = 0;
    }
    tune(dt) {
      this.r[0].set(580.3 * this.c[0].next(dt), 6.5); this.r[1].set(1392 * this.c[1].next(dt), 9); this.r[2].set(3200, 0.7);
      this.to = this.gust.next(dt);
    }
    run() {
      this.g += (this.to - this.g) * 0.002;
      const w = noise(); const r = this.r;
      r[0].run(w); r[1].run(w); r[2].run(w);
      return (r[0].band * 1.25 + r[1].band * 0.75 + r[2].band * 0.13) * this.g;
    }
  },
  class Blue { // the deep: slow FM pressure under a film of ice
    constructor() {
      this.bend = new Drift(0.96, 1.04, 0.08, 0.35); this.index = new Drift(0.02, 0.3, 0.15, 0.8); this.swell = new Drift(0.4, 1, 0.2, 0.7);
      this.ice = new Drift(0, 1, 5, 23); this.p = [0, 0, 0, 0]; this.f = new Filter(); this.i = new Filter(); this.i.set(1817, 9); this.f.set(330, 0.7); this.g = 0;
    }
    tune(dt) { this.b = this.bend.next(dt); this.x = this.index.next(dt); this.s = this.swell.next(dt); const c = this.ice.next(dt); this.to = c * c * c; }
    run() {
      this.g += (this.to - this.g) * 0.003;
      const p = this.p; const f = (605.7 / 4) * this.b / sampleRate;
      p[0] += f * 1.414; p[1] += f; p[2] += f * 1.01; p[3] += f * 0.5;
      const w = noise(); this.f.run(w); this.i.run(w);
      return sine(p[1] + this.x * sine(p[0])) * 0.17 * this.s + sine(p[3] + this.x * 0.6 * sine(p[2])) * 0.2 + this.f.low * 0.9 + this.i.band * 0.3 * this.g;
    }
  },
  class Violet { // the quickest light: air, ring-modulated into a shimmer
    constructor() {
      this.r = [new Filter(), new Filter()]; this.c = new Drift(0.94, 1.07, 0.3, 1.6); this.ring = new Drift(50, 260, 0.3, 1.5); this.trem = new Drift(7, 17, 0.5, 2); this.p = 0; this.q = 0;
    }
    tune(dt) { const c = this.c.next(dt); this.r[0].set(989 * c, 11); this.r[1].set(1912 * c, 11); this.a = this.ring.next(dt) / sampleRate; this.b = this.trem.next(dt) / sampleRate; }
    run() {
      this.p += this.a; this.q += this.b;
      const w = noise(); this.r[0].run(w); this.r[1].run(w);
      return (this.r[0].band * 1.7 + this.r[1].band * 0.8) * (0.4 + 0.6 * sine(this.p)) * (0.6 + 0.4 * sine(this.q));
    }
  },
  class Magenta { // no wavelength of its own: red and violet at once, beating
    constructor() {
      this.j = [new Drift(-1, 1, 3, 11), new Drift(-1, 1, 3, 11)]; this.w = [new Drift(0.93, 1.07, 0.1, 0.5), new Drift(0.93, 1.07, 0.1, 0.5)]; this.hunt = new Drift(0, 1, 0.5, 2.4); this.t = new Drift(0.35, 1.1, 5, 14);
      this.p = 0; this.q = 0; this.r = new Filter(); this.r.set(640, 3); this.g = 0;
    }
    tune(dt) {
      this.a = (200.1 * this.w[0].next(dt) * (1 + 0.012 * this.j[0].next(dt))) / sampleRate; this.b = (329.7 * this.w[1].next(dt) * (1 + 0.012 * this.j[1].next(dt))) / sampleRate;
      this.x = this.hunt.next(dt); this.to = this.t.next(dt);
    }
    run() {
      this.g += (this.to - this.g) * 0.004; this.p += this.a; this.q += this.b;
      const red = sine(this.p) - 0.11 * sine(3 * this.p); const vio = sine(this.q) - 0.11 * sine(3 * this.q);
      this.r.run(noise());
      return Math.tanh((red * (1.15 - this.x) * 0.45 + vio * (0.2 + this.x) * 0.35 + sine(this.p) * sine(this.q) * 0.5 * this.g) * 1.4) * 0.5 + this.r.band * 0.5 * this.g;
    }
  },
];
/** Faders for the textures, set by measuring the loudness of each at full level. */
const FADER = [0.35, 0.43, 0.22, 0.58, 1.15, 0.75, 0.40, 0.92, 0.21];
/** How much of each goes to the reverb. Warm colours sit close, cold ones deep. */
const DEEP = [0.12, 0.10, 0.2, 0.35, 0.8, 0.8, 0.7, 0.6, 0.35];

// --- the room ---------------------------------------------------------------
class Room {
  constructor() {
    this.d = [1423, 1637, 1871, 2053, 2287, 2539, 2861, 3109].map((n) => new Float32Array(Math.round((n * sampleRate) / 48000)));
    this.i = new Int32Array(8); this.lp = new Float32Array(8); this.o = new Float32Array(8);
    this.gain = 0.8; this.damp = 0.35; this.l = 0; this.r = 0; this.hl = 0; this.hr = 0;
  }
  run(l, r) {
    // Keep rumble out of the room, or it turns to mud.
    this.hl += (l - this.hl) * 0.018; this.hr += (r - this.hr) * 0.018;
    l -= this.hl; r -= this.hr;
    const { d, i, lp, o } = this; let sum = 0;
    for (let k = 0; k < 8; k++) {
      const x = d[k][i[k]];
      lp[k] += (x - lp[k]) * this.damp; o[k] = lp[k]; sum += lp[k];
    }
    sum *= 0.25;
    for (let k = 0; k < 8; k++) {
      d[k][i[k]] = (o[k] - sum) * this.gain + (k & 1 ? r : l) * 0.5;
      if (++i[k] >= d[k].length) i[k] = 0;
    }
    this.l = o[0] - o[2] + o[4] - o[6]; this.r = o[1] - o[3] + o[5] - o[7];
  }
}

// Both oscillator pairs read the same evolving stereo shape.
function waveAt(old, next, fade, phase, offset) {
  const pos = phase * WAVE, i = pos | 0, j = (i + 1) % WAVE, frac = pos - i;
  const a = old[offset + i] + (old[offset + j] - old[offset + i]) * frac;
  const b = next[offset + i] + (next[offset + j] - next[offset + i]) * frac;
  return a + (b - a) * fade;
}

// Clock the notes on the audio thread. A new probe can bend a sounding
// pitch, but it cannot retrigger a step or cut its gate short.
class Arpeggio {
  constructor() {
    this.control = null;
    this.pattern = ''; this.index = 0; this.octaves = 0;
    this.phase = 0; this.ratio = 1; this.age = 0; this.length = 0; this.gate = 0;
  }

  next(hz, phase) {
    const { pattern, octaves, division, gate } = this.control;
    if (pattern !== this.pattern || octaves !== this.octaves) {
      this.index = 0;
      this.pattern = pattern; this.octaves = octaves;
    }
    const period = pattern === 'updown' ? 2 * (octaves - 1) : octaves;
    if (pattern === 'scatter') {
      // Choose a different octave on every step.
      this.index = (this.index + 1 + Math.floor(chance() * (octaves - 1))) % octaves;
    }
    const note = pattern === 'down' ? octaves - 1 - this.index
      : pattern === 'updown' ? Math.min(this.index, period - this.index) : this.index;
    if (pattern !== 'scatter') this.index = (this.index + 1) % period;
    // Shift the whole run by octaves to leave space for the fifth harmonic.
    const top = Math.floor(Math.log2(this.ceiling / hz));
    this.ratio = 2 ** (top + note - octaves + 1);
    this.phase = phase;
    this.age = 0;
    this.length = Math.round(2 * sampleRate / division);
    this.gate = Math.round(this.length * gate);
  }

  run(hz, step, phase) {
    if (!this.control || !hz) return 0;
    if (this.age >= this.length) this.next(hz, phase);
    this.phase = (this.phase + Math.min(500 / sampleRate, step * this.ratio)) % 1;
    const n = this.age++;
    if (n >= this.gate) return 0;
    const edge = Math.min(1, n / (.012 * sampleRate), (this.gate - n) / (.024 * sampleRate));
    return edge * edge * (3 - 2 * edge);
  }
}

// Shepard–Risset glissando. Four octaves glide through a fixed register.
// The Hann window has zero gain and slope where each partial wraps from
// 1360 to 85 Hz. The other three keep climbing, with continuous phase.
class Shepard {
  constructor() {
    this.phase = new Float64Array(4);
    this.step = new Float64Array(4);
    this.weight = new Float64Array(4);
    this.octave = 0;
    this.amount = 0;
    this.target = 0;
  }

  tune(dt, hz, heard) {
    const was = this.amount;
    this.amount += (heard * this.target - was) * (1 - Math.exp(-dt / .08));
    if (this.amount < .0001) { this.amount = 0; return false; }
    // Match the lifted note on entry. A later change of creature must
    // never restart the climb or change the phase of a sounding partial.
    if (!was) this.octave = Math.log2(Math.max(1, hz) / 85) % 1 + 1;
    this.octave = (this.octave + dt * (.125 + .125 * this.amount)) % 4;
    for (let k = 0; k < 4; k++) {
      const p = (this.octave + k) % 4;
      this.step[k] = 85 * 2 ** p / sampleRate;
      this.weight[k] = .5 - .5 * sine(.25 + p * .25);
    }
    return true;
  }

  run() {
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const p = this.phase[k] + this.step[k];
      this.phase[k] = p >= 1 ? p - 1 : p;
      sum += this.weight[k] * sine(p);
    }
    return sum * this.amount * .55;
  }
}

// --- Field recordings -------------------------------------------------------
// Decoded on the page at the output sample rate and transferred once. Each
// player reads a phrase from one of two real takes. Movement changes the
// speed of the recording a little. Leave the pitch of the materials alone
// when the user bends the synth. No allocations in the render loop.
class Phrase {
  constructor(index) {
    this.index = index;
    this.clip = null;
    this.cursor = 0; this.end = 0; this.begin = 0; this.speed = 1;
    this.wait = 0; this.last = -1; this.level = 0; this.lean = 0;
    this.l = 0; this.r = 0;
  }

  advance(dt, bank, desired, pan, motion, contact) {
    const k = this.index;
    this.level += (desired - this.level) * (1 - Math.exp(-dt / (desired > this.level ? .06 : .16)));
    this.wait -= dt;
    if (!this.clip && this.level > .065 && this.wait <= 0) {
      // The first marble take rolls over wood, the second rattles in a bowl.
      let take = chance() < (k === 3 ? .15 + .65 * contact : .5) ? 1 : 0;
      if (take === this.last && chance() < .8) take ^= 1;
      if (!bank[2 * k + take]) take ^= 1;
      const clip = bank[2 * k + take];
      if (!clip) return false;
      this.clip = clip;
      this.last = take;
      const length = clip.left.length - 2;
      const seconds = k === 1 ? .65 + 1.65 * chance() : 1.45 + 1.95 * chance();
      this.speed = .82 + .18 * motion + .13 * noise();
      const span = Math.min(length, seconds * sampleRate * this.speed);
      this.begin = this.cursor = chance() * (length - span);
      this.end = this.begin + span;
      this.lean = .18 * noise();
    }
    if (!this.clip) return false;
    // More meetings close the spaces between knocks. Each swell still has
    // room to decay, even over a very long transition.
    if (this.cursor >= this.end || this.level < .002) {
      this.clip = null;
      this.wait = (.10 + chance() * .65 + 1.25 * (1 - desired)) *
        (k === 1 || k === 3 ? 1.35 - contact : 1);
      return false;
    }
    const angle = Math.max(.08, Math.min(.92, .5 + .35 * pan + this.lean)) * Math.PI / 2;
    const strength = k === 0 ? .59 : k === 1 ? 1.08 : k === 2 ? .84 : 1.65 * (.68 + .45 * contact);
    const gain = this.level * strength;
    this.l = gain * Math.cos(angle); this.r = gain * Math.sin(angle);
    return true;
  }
}

class Materials {
  constructor() {
    this.bank = new Array(8).fill(null);
    this.players = [new Phrase(0), new Phrase(1), new Phrase(2), new Phrase(3)];
    this.l = 0; this.r = 0; this.pan = 0; this.target = null;
  }

  advance(dt, heard) {
    const c = this.target;
    this.pan += ((c?.[4] ?? 0) - this.pan) * (1 - Math.exp(-dt / .14));
    let any = false;
    for (let k = 0; k < 4; k++) {
      if (this.players[k].advance(dt, this.bank, heard * (c?.[k] ?? 0),
        this.pan, c?.[5] ?? 0, c?.[7] ?? 0)) any = true;
    }
    return any;
  }

  run() {
    let l = 0, r = 0;
    for (let k = 0; k < 4; k++) {
      const p = this.players[k], clip = p.clip;
      if (!clip || p.cursor >= p.end) continue;
      const x = p.cursor, i = x | 0, f = x - i;
      const edge = Math.min(1, (x - p.begin) / (.032 * sampleRate), (p.end - x) / (.14 * sampleRate));
      const fade = edge * edge * (3 - 2 * edge);
      l += (clip.left[i] + f * (clip.left[i + 1] - clip.left[i])) * p.l * fade;
      r += (clip.right[i] + f * (clip.right[i + 1] - clip.right[i])) * p.r * fade;
      p.cursor += p.speed;
    }
    this.l = l; this.r = r;
  }
}

// A touch has its own short, dry response. Use only decoded field recordings.
// Keep just the latest position while loading, never a backlog of notes.
class TapSounds {
  constructor(bank) {
    this.bank = bank;
    this.pending = null;
    this.wait = 0;
    this.last = -1;
    this.shots = Array.from({ length: 4 }, () => ({
      clip: null, release: Infinity, start: 0, pos: 0, end: 0, left: 0, right: 0,
    }));
    this.l = 0; this.r = 0;
  }

  tap(x) {
    this.pending = x;
    this.wait = 0;
  }

  mute() {
    this.pending = null;
    for (const v of this.shots) v.release = Math.min(v.release, v.pos + .018 * sampleRate);
  }

  advance(dt) {
    let active = 0, free = null, oldest = null;
    for (const v of this.shots) {
      if (v.pos >= v.end || v.pos >= v.release) { free = v; continue; }
      active++;
      if (!oldest || v.pos - v.start > oldest.pos - oldest.start) oldest = v;
    }
    if (this.pending === null) return active > 0;
    this.wait += dt;
    if (this.wait > 2) { this.pending = null; return active > 0; }
    if (!free) return true;
    // Water and marbles take priority. Give them a brief head start on
    // the first gesture if the smaller bamboo or seed clips arrive first.
    const bank = this.bank;
    if (!bank[4] && !bank[5] && !bank[6] && !bank[7] && this.wait < .09) return active > 0;
    const p = chance();
    const pair = p < .57 ? 4 : p < .90 ? 6 : p < .96 ? 0 : 2;
    let slot = pair + Number(chance() > .72);
    if (slot === this.last || !bank[slot]) slot ^= 1;
    if (!bank[slot]) slot ^= 1;
    if (!bank[slot]) {
      for (let i = 0; i < 8; ++i) {
        const option = (4 + i) % 8;
        if (bank[option]) { slot = option; break; }
      }
    }
    const clip = bank[slot];
    if (!clip) return active > 0;
    // Leave a spare voice by shortening the oldest tail, without cutting it.
    if (active === 3) oldest.release = Math.min(oldest.release, oldest.pos + .018 * sampleRate);
    const length = Math.min(clip.left.length, clip.right.length);
    const span = Math.min(length, Math.floor(sampleRate * (.72 + .65 * chance())));
    const pan = (.09 + .82 * this.pending) * Math.PI / 2;
    const level = slot >= 6 ? .64 : .53;
    free.start = free.pos = Math.floor((length - span) * chance());
    free.end = free.start + span;
    free.release = Infinity;
    free.clip = clip;
    free.left = level * Math.cos(pan); free.right = level * Math.sin(pan);
    this.last = slot;
    this.pending = null;
    return true;
  }

  run() {
    let l = 0, r = 0;
    for (let k = 0; k < this.shots.length; k++) {
      const v = this.shots[k];
      if (v.pos >= v.end || v.pos >= v.release) continue;
      const i = v.pos++;
      const x = Math.min(1, (i - v.start) / (.009 * sampleRate), (v.end - i) / (.19 * sampleRate),
        (v.release - i) / (.018 * sampleRate));
      const gain = x * x * (3 - 2 * x);
      l += v.clip.left[i] * v.left * gain; r += v.clip.right[i] * v.right * gain;
    }
    this.l = l; this.r = r;
  }
}

class Soundscape extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = 1; this.open = 0;
    this.motion = 0; this.cold = 0; this.motionTo = 0; this.coldTo = 0; this.age = 0;
    // One continuous modulation phase for the existing voices.
    this.modPhase = 0;
    this.mod = new Float32Array(3);
    this.modTo = new Float32Array(3);
    // voices
    this.step = new Float32Array(VOICES);
    this.phase = new Float32Array(VOICES); this.hz = new Float32Array(VOICES).fill(100); this.hzTo = new Float32Array(VOICES).fill(100);
    this.level = new Float32Array(VOICES); this.levelTo = new Float32Array(VOICES);
    this.vpan = new Float32Array(VOICES); this.vpanTo = new Float32Array(VOICES);
    this.breath = new Float32Array(VOICES); this.breathTo = new Float32Array(VOICES);
    this.old = new Float32Array(VOICES * 2 * WAVE); this.new = new Float32Array(VOICES * 2 * WAVE); this.fade = new Float32Array(VOICES).fill(1);
    this.sway = Array.from({ length: VOICES }, () => new Drift(-0.45, 1, 0.12, 0.6)); this.swayNow = new Float32Array(VOICES).fill(0.6);
    this.quiver = Array.from({ length: VOICES }, () => new Drift(-1, 1, 0.4, 5));
    this.airF = Array.from({ length: VOICES }, () => new Filter());
    // bands
    this.tex = TEXTURES.map((T) => [new T(), new T()]);
    this.bl = new Float32Array(BANDS); this.blTo = new Float32Array(BANDS); this.bp = new Float32Array(BANDS); this.bpTo = new Float32Array(BANDS);
    this.bw = new Float32Array(BANDS).fill(0.4); this.bwTo = new Float32Array(BANDS).fill(0.4);
    // stripes
    this.stripe = new Float32Array(2 * LINE); this.stripeTo = new Float32Array(2 * LINE); this.head = new Float32Array(2);
    this.lap = new Float32Array(2).fill(4); this.lapTo = new Float32Array(2).fill(4); this.scanL = new Float32Array(2); this.scanTo = new Float32Array(2);
    this.sf = [new Filter(), new Filter(), new Filter(), new Filter()]; this.sg = new Float32Array(2);
    // A single phase keeps the X and Y harmonics locked through every morph.
    this.leadPhase = 0; this.leadHz = 0; this.leadTo = 0;
    this.leadGain = 0; this.leadLevel = 0;
    this.leadOld = new Float32Array(2 * WAVE);
    this.leadNew = new Float32Array(2 * WAVE);
    this.leadFade = 1; this.cutoff = 1000; this.cutoffTo = 1000;
    this.leadL = new Filter(); this.leadR = new Filter();
    this.arp = new Arpeggio();
    this.hold = 0; this.shepard = new Shepard();
    this.pressed = false; this.heldMix = 0;
    this.root = 0; this.gestureAge = Infinity;
    this.synthPower = .5; this.heldGain = HELD_RMS / Math.sqrt(this.synthPower);
    this.grainPhase = 0; this.grainAge = 1; this.grainStep = 0;
    this.grainL = 0; this.grainR = 0; this.rising = false;
    this.swell = 0; this.impulse = 0;
    // body: the first modes of a hollow sphere, the shape he put it on
    this.bodyHz = 58; this.bodyTo = 58;
    this.body = BODY_MODES.map(() => [new Filter(), new Filter()]);
    this.stir = new Drift(0.3, 1.2, 0.5, 2.4); this.stirNow = 0;
    this.room = new Room();
    this.materials = new Materials(); this.motionGain = 1;
    this.taps = new TapSounds(this.materials.bank);
    this.accompaniment = 0;
    // master
    this.top = [new Filter(), new Filter()]; for (const f of this.top) f.set(3400, 0.6);
    this.dc = new Float32Array(4); this.loud = 0.02; this.lift = 1; this.squeeze = 1;
    this.untilPulse = 0;
    this.port.onmessage = (e) => this.take(e.data);
  }

  // Only the fast gesture channel controls the envelope. Later scene packets
  // may retune the root or reshape the wave but cannot end a live press.
  tuneHold(hold) {
    const root = this.root;
    if (!hold) this.leadTo = root;
    else if (hold < this.hold && this.leadTo > 0) {
      this.leadTo *= (root / this.leadTo) ** (1 - hold / this.hold);
    } else if (this.pressed || !this.leadTo && root > 0) {
      const top = Math.min(465, Math.max(165, root * 1.5));
      this.leadTo = Math.max(this.leadTo, root * (top / root) ** hold);
    }
    this.hold = hold;
    this.arp.ceiling = Math.min(500, (this.arp.control?.ceiling ?? 440) * 1.5 ** hold);
  }

  endHold() {
    this.pressed = false;
    this.shepard.target = 0;
    this.tuneHold(0);
  }

  take(m) {
    if (m.slot !== undefined) {
      this.materials.bank[m.slot] = m;
      return;
    }
    if (m.on !== undefined) {
      this.on = m.on ? 1 : 0;
      if (!this.on) { this.taps.mute(); this.endHold(); }
      return;
    }
    if (m.held !== undefined && !m.lead) {
      if (!this.on) return;
      this.gestureAge = 0;
      this.pressed = m.held;
      // A first press can precede even the first probe. Begin on a simple
      // root and crossfade into the live waveform as soon as it arrives.
      if (!this.root && this.pressed) {
        this.root = this.leadHz = 110;
        for (let i = 0; i < 2 * WAVE; i++) this.leadNew[i] = sine(i / WAVE);
      }
      this.tuneHold(Math.max(0, Math.min(1, m.hold)));
      this.shepard.target = Math.max(0, Math.min(this.hold, m.ascent ?? 0));
      return;
    }
    if (m.tap !== undefined) {
      if (this.on && m.tap >= 0 && m.tap <= 1) this.taps.tap(m.tap);
      return;
    }
    if (m.hits !== undefined) { this.articulate(m.hits); return; }
    this.age = 0;
    this.materials.target = m.nature ?? null;
    const lead = m.lead;
    if (!this.leadHz) this.leadHz = lead.hz;
    this.root = lead.hz;
    this.cutoffTo = lead.cutoff;
    this.leadLevel = lead.level;
    this.arp.control = lead.arp;
    this.tuneHold(this.hold);
    if (m.grain && this.grainAge >= .22) {
      // The original glass grain and bent chirp, at most one at a time.
      const g = m.grain, pan = (.9 * g.pan + 1) * Math.PI / 4;
      this.grainPhase = this.grainAge = 0;
      this.rising = g.rising;
      this.grainStep = g.hz * (g.rising ? 1 : .5) / sampleRate;
      const level = .108 * g.level * (.56 + .44 * (m.nature?.[7] ?? 1));
      this.grainL = level * Math.cos(pan);
      this.grainR = level * Math.sin(pan);
    }
    for (let i = 0; i < 2 * WAVE; i++) {
      this.leadOld[i] += (this.leadNew[i] - this.leadOld[i]) * this.leadFade;
      this.leadNew[i] = lead.wave[i];
    }
    this.leadFade = 0;
    this.modTo.set(m.modulation);
    this.bodyTo = m.bodyHz;
    for (let v = 0; v < VOICES; v++) {
      this.hzTo[v] = m.voices[v * 4]; this.levelTo[v] = m.voices[v * 4 + 1];
      this.vpanTo[v] = m.voices[v * 4 + 2]; this.breathTo[v] = m.voices[v * 4 + 3];
      if (m.fresh & (1 << v)) {
        // Freeze whatever is sounding right now as the wave to fade from.
        const a = v * 2 * WAVE; const x = this.fade[v];
        for (let k = a; k < a + 2 * WAVE; k++) { this.old[k] += (this.new[k] - this.old[k]) * x; this.new[k] = m.waves[k]; }
        this.fade[v] = 0;
      }
    }
    for (let b = 0; b < BANDS; b++) { this.blTo[b] = m.bands[b * 3]; this.bpTo[b] = m.bands[b * 3 + 1]; this.bwTo[b] = m.bands[b * 3 + 2]; }
    this.stripeTo.set(m.stripes);
    for (let s = 0; s < 2; s++) { this.scanTo[s] = m.scan[s * 3]; if (m.scan[s * 3 + 1] > 0) this.lapTo[s] = m.scan[s * 3 + 1]; }
    this.motionTo = m.motion; this.coldTo = m.cold;
    this.articulate(m.events);
  }

  // Many firings at once open one envelope. No retrigger or voice stealing.
  articulate(events) {
    for (let k = 2; k < events.length; k += 4) {
      this.impulse = Math.max(this.impulse, events[k]);
    }
  }

  process(_, outputs) {
    const out = outputs[0]; const L = out[0]; const R = out[1] ?? out[0]; const N = L.length; const dt = N / sampleRate;
    // Let a stale field fade independently of the input heartbeat.
    this.gestureAge += dt;
    const freshGesture = this.gestureAge <= .9;
    if (!freshGesture && (this.pressed || this.hold)) this.endHold();
    this.age += dt;
    const heard = this.age > 0.6 ? 0 : 1;
    const ease = 1 - Math.exp(-dt / 0.06); const slow = 1 - Math.exp(-dt / 0.3);
    this.motion += (this.motionTo * heard - this.motion) * ease; this.cold += (this.coldTo - this.cold) * slow;
    for (let i = 0; i < 3; i++) this.mod[i] += (this.modTo[i] - this.mod[i]) * ease;
    this.modPhase = (this.modPhase + dt * this.mod[0]) % 1;
    for (let v = 0; v < VOICES; v++) {
      this.hz[v] += (this.hzTo[v] * (1 + 0.02 * this.quiver[v].next(dt)) - this.hz[v]) * (1 - Math.exp(-dt / 0.18));
      this.level[v] += (this.levelTo[v] * heard - this.level[v]) * ease; this.vpan[v] += (this.vpanTo[v] - this.vpan[v]) * ease;
      this.breath[v] += (this.breathTo[v] - this.breath[v]) * ease;
      const lfo = sine(this.modPhase + 0.06 * v);
      this.swayNow[v] = (0.1 + 0.9 * Math.max(0, this.sway[v].next(dt))) * (1 + this.mod[1] * lfo);
      this.step[v] = this.hz[v] * (1 + this.mod[2] * lfo) / sampleRate;
      this.airF[v].set(Math.min(1900, this.hz[v] * 3), 2.2);
    }
    for (let b = 0; b < BANDS; b++) {
      this.bl[b] += (this.blTo[b] * heard - this.bl[b]) * ease; this.bp[b] += (this.bpTo[b] - this.bp[b]) * slow; this.bw[b] += (this.bwTo[b] - this.bw[b]) * slow;
      if (this.bl[b] > 0.004) { this.tex[b][0].tune(dt, this.bl[b]); this.tex[b][1].tune(dt, this.bl[b]); }
    }
    for (let k = 0; k < 2 * LINE; k++) this.stripe[k] += (this.stripeTo[k] - this.stripe[k]) * ease;
    for (let s = 0; s < 2; s++) { this.scanL[s] += (this.scanTo[s] * heard - this.scanL[s]) * slow; this.lap[s] += (this.lapTo[s] - this.lap[s]) * slow; }
    this.bodyHz += (this.bodyTo - this.bodyHz) * slow;
    for (let k = 0; k < BODY_MODES.length; k++) {
      const hz = this.bodyHz * BODY_MODES[k];
      this.body[k][0].set(hz * 0.996, 9 + 2 * k);
      this.body[k][1].set(hz * 1.004, 9 + 2 * k);
    }
    this.stirTo = this.stir.next(dt) * Math.sqrt(58 / this.bodyHz);
    this.swell += (this.impulse - this.swell) * (1 - Math.exp(-dt / 0.18));
    this.impulse *= Math.exp(-dt / 1.3);
    const glide = 1 - Math.exp(-dt / 0.1);
    this.leadHz += (this.leadTo - this.leadHz) * glide;
    this.cutoff += (this.cutoffTo - this.cutoff) * glide;
    // Leave the two shape-defining partials audible even for a dark patch.
    const cutoff = Math.max(this.leadHz * 4.5, this.cutoff * (1 + this.swell));
    this.leadL.set(cutoff, 1); this.leadR.set(cutoff, 1);
    const pulse = sine(this.modPhase);
    const step = this.leadHz * (1 + this.mod[2] * pulse) / sampleRate;
    // At rest, keep the melody behind the field and let it fade with it.
    const support = Math.max(0, Math.min(1, (Math.sqrt(this.accompaniment) - .00065) / .00835));
    const gain = heard * this.leadLevel * .012 * support * (1 + this.mod[1] * 2 * pulse) * (1 + 0.24 * this.swell);
    const gainStep = (gain - this.leadGain) * (1 - Math.exp(-dt / 0.055)) / N;
    // A press opens a separate path for the same notes. Level their combined
    // stereo energy, including arpeggios and the Shepard rise, independent of
    // how bright or busy the field is. Never amplify a null or very weak wave.
    const pressed = this.on && this.pressed;
    const tau = pressed ? .055 : !this.on ? .032 : freshGesture ? .26 : .09;
    const mixStep = (Number(pressed) - this.heldMix) * (1 - Math.exp(-dt / tau)) / N;
    const level = HELD_RMS / Math.sqrt(Math.max(.12, this.synthPower));
    const levelStep = (level - this.heldGain) * (1 - Math.exp(-dt / .018)) / N;
    let synthPower = 0;
    const climbing = this.shepard.tune(dt, this.leadHz, freshGesture && this.on);
    this.room.gain = 0.80 + 0.11 * this.cold; this.room.damp = 0.42 - 0.12 * this.cold;
    const room = this.room;
    const materials = this.materials;
    const playing = materials.advance(dt, heard);
    const taps = this.taps, tapped = taps.advance(dt);
    let power = 0;
    // The leveller must not turn quiet scenes back up. Messages from older
    // probes omit this control entirely and retain unity gain.
    const activity = materials.target?.[6];
    const interaction = materials.target?.[7] ?? 1;
    const target = heard * (activity == null ? 1 : .07 + .93 * activity) * (.70 + .30 * interaction);
    const motionStep = (target - this.motionGain) * (1 - Math.exp(-dt / (target > this.motionGain ? .12 : .38))) / N;

    for (let n = 0; n < N; n++) {
      let l = 0, r = 0, sl = 0, sr = 0, kl = 0, kr = 0;

      // --- voices: each brain's own wave, one ear per half of the brain
      for (let v = 0; v < VOICES; v++) {
        const a = this.level[v]; if (a < 0.002) continue;
        let p = this.phase[v] + this.step[v]; if (p >= 1) p -= 1; this.phase[v] = p;
        if (this.fade[v] < 1) this.fade[v] = Math.min(1, this.fade[v] + 1 / (0.085 * sampleRate));
        const x = p * WAVE; const i = x | 0; const f = x - i; const j = (i + 1) % WAVE; const b = v * 2 * WAVE; const c = b + WAVE; const w = this.fade[v];
        const o = this.old, q = this.new;
        const ol = o[b + i] + (o[b + j] - o[b + i]) * f; const nl = q[b + i] + (q[b + j] - q[b + i]) * f;
        const or = o[c + i] + (o[c + j] - o[c + i]) * f; const nr = q[c + i] + (q[c + j] - q[c + i]) * f;
        this.airF[v].run(noise()); const air = this.airF[v].band * 1.6 * this.breath[v]; const tone = 1 - 0.75 * this.breath[v];
        const g = a * this.swayNow[v] * 0.073; const pan = this.vpan[v];
        const vl = ((ol + (nl - ol) * w) * tone + air) * g * (1 - 0.7 * Math.max(0, pan)); const vr = ((or + (nr - or) * w) * tone + air) * g * (1 + 0.7 * Math.min(0, pan));
        l += vl; r += vr; sl += vl * 0.45; sr += vr * 0.45;
      }

      // Only the neural voices excite the resonator alongside the wind.
      // Take the signal here so neither the room nor the body feeds back.
      const driveL = l * 0.36, driveR = r * 0.36;

      // --- bands
      for (let b = 0; b < BANDS; b++) {
        const a = this.bl[b]; if (a <= 0.004) continue;
        const level = a * FADER[b] * (b >= 1 && b <= 4 ? 0.2 : 1);
        const x = this.tex[b][0].run() * level; const y = this.tex[b][1].run() * level;
        const p0 = Math.max(-1, this.bp[b] - this.bw[b]) * 0.5 + 0.5; const p1 = Math.min(1, this.bp[b] + this.bw[b]) * 0.5 + 0.5;
        const xl = x * (1 - p0) + y * (1 - p1); const xr = x * p0 + y * p1;
        if (b < 2) { kl += xl; kr += xr; } else { l += xl; r += xr; }
        sl += xl * DEEP[b]; sr += xr * DEEP[b];
      }

      // --- stripes: the playhead crosses the trail field, and fronts swish by
      for (let s = 0; s < 2; s++) {
        let h = this.head[s] + 1 / (this.lap[s] * sampleRate); if (h >= 1) h -= 1; this.head[s] = h;
        const a = this.scanL[s]; if (a < 0.004) continue;
        const x = h * LINE; const i = x | 0; const j = (i + 1) % LINE; const at = s * LINE;
        const v = this.stripe[at + i] + (this.stripe[at + j] - this.stripe[at + i]) * (x - i);
        this.sg[s] += (v - this.sg[s]) * (v > this.sg[s] ? 0.02 : 0.0016);
        const e = this.sg[s]; const f0 = this.sf[s * 2], f1 = this.sf[s * 2 + 1];
        if ((n & 31) === 0) { f0.set(400.2 * (1.4 + 1.9 * e), 4); f1.set(659.4 * (1.7 + 2.2 * e), 3); }
        const w = noise(); f0.run(w); f1.run(w);
        const y = (f0.band * 1.5 + f1.band * 0.9) * e * e * a * 1.15;
        // Edge to edge along x; the vertical line stays wide and centred.
        const pan = s === 0 ? 0.5 + 0.4 * sine(h - 0.25) : 0.5 + 0.18 * sine(h);
        kl += y * (1 - pan) * 1.4; kr += y * pan * 1.4; sl += y * 0.25; sr += y * 0.25;
      }

      // --- the hollow body, stirred by motion
      if ((n & 15) === 0) this.stirNow += (this.stirTo - this.stirNow) * 0.02;
      const stir = (noise()) * this.stirNow * (0.008 + 0.64 * this.motion); let ml = 0, mr = 0;
      for (let k = 0; k < BODY_MODES.length; k++) {
        const f = this.body[k];
        f[0].run(stir + driveL);
        f[1].run(stir * 0.8 + noise() * this.motion * 0.12 + driveR);
        const w = 0.62 / (1 + k * 0.35);
        ml += f[0].band * w; mr += f[1].band * w;
      }
      l += ml * 4; r += mr * 4;

      const otherL = (l + kl) * METER, otherR = (r + kr) * METER;
      power += otherL * otherL + otherR * otherR;

      // The same evolving shape heard directly, X left and Y right. Glide
      // between tables at the current phase, even across a creature arrival.
      const arp = this.arp;
      const gate = arp.run(this.leadHz, step, this.leadPhase);
      this.leadPhase = (this.leadPhase + step) % 1;
      const old = this.leadOld, next = this.leadNew;
      const fade = this.leadFade = Math.min(1, this.leadFade + 1 / (0.08 * sampleRate));
      this.leadL.run(waveAt(old, next, fade, this.leadPhase, 0));
      this.leadR.run(waveAt(old, next, fade, this.leadPhase, WAVE));
      this.leadGain += gainStep;
      let synthL = this.leadL.low, synthR = this.leadR.low;
      if (climbing) {
        const rise = this.shepard.run();
        synthL += rise; synthR += rise;
      }
      if (gate > 0) {
        synthL += waveAt(old, next, fade, arp.phase, 0) * gate * .88;
        synthR += waveAt(old, next, fade, arp.phase, WAVE) * gate * .88;
      }
      synthPower += synthL * synthL + synthR * synthR;
      this.heldMix += mixStep;
      this.heldGain += levelStep;
      const ambient = this.leadGain * (1 - this.heldMix);
      const x = synthL * ambient, y = synthR * ambient;
      l = l * BACKGROUND + x; r = r * BACKGROUND + y;
      kl *= BACKGROUND; kr *= BACKGROUND;
      sl = sl * BACKGROUND + x * .16; sr = sr * BACKGROUND + y * .16;

      if (this.grainAge < .22) {
        const t = this.grainAge, bend = Math.exp(-t * 42);
        this.grainAge += 1 / sampleRate;
        this.grainPhase += this.grainStep * (this.rising ? 1 : 1 + .52 * bend);
        const p = this.grainPhase;
        const tone = sine(p) + (this.rising ? .14 * sine(2.32 * p) : .18 * sine(2 * p));
        const drop = tone * Math.min(1, t * 500) * Math.exp(-t * (this.rising ? 15 : 24)) * (1 - t / .22);
        const gl = drop * this.grainL, gr = drop * this.grainR;
        l += gl * DETAILS; r += gr * DETAILS; sl += gl * DETAILS * .4; sr += gr * DETAILS * .4;
        power += gl * gl + gr * gr;
      }

      if (playing) {
        materials.run();
        power += materials.l * materials.l + materials.r * materials.r;
        l += materials.l * DETAILS; r += materials.r * DETAILS;
        sl += materials.l * DETAILS * .28; sr += materials.r * DETAILS * .28;
      }

      // --- master
      this.top[0].run(l); this.top[1].run(r);
      room.run(sl, sr);
      l = this.top[0].low * 0.6 + l * 0.4 + kl + room.l * 0.42; r = this.top[1].low * 0.6 + r * 0.4 + kr + room.r * 0.42;
      const dc = this.dc; dc[0] += (l - dc[0]) * 0.0033; dc[1] += (r - dc[1]) * 0.0033; l -= dc[0]; r -= dc[1];

      // A leveller that takes several seconds, so quiet creatures are still
      // audible and loud ones bearable without the breathing of a compressor.
      const e = l * l + r * r; this.loud += (e - this.loud) * (1 / (3.5 * sampleRate));
      if ((n & 63) === 0) {
        const want = Math.max(0.6, Math.min(2.2, 0.15 / Math.sqrt(this.loud + 0.0016)));
        this.lift += (want - this.lift) * (64 / sampleRate / 1.5);
      }
      this.open += (this.on - this.open) * (this.on ? 1 / (0.9 * sampleRate) : 1 / (0.18 * sampleRate));
      this.motionGain += motionStep;
      const g = this.lift * this.open * this.motionGain; l *= g; r *= g;
      // Bypass the field's motion fader and slow leveller for held notes
      // alone. Both gestures still pass through the shared stereo limiter.
      const held = this.heldMix * this.heldGain;
      l += synthL * held; r += synthR * held;
      // Touch feedback doesn't need a fresh reading, an active creature, or
      // the long opening fade. It still shares the stereo peak limiter.
      if (tapped) { taps.run(); l += taps.l; r += taps.r; }
      const peak = Math.max(Math.abs(l), Math.abs(r)) * this.squeeze;
      if (peak > 0.8) this.squeeze *= 0.8 / peak; else this.squeeze += (1 - this.squeeze) * (1 / (0.25 * sampleRate));
      l *= this.squeeze; r *= this.squeeze;
      L[n] = l; R[n] = r;
    }
    this.synthPower += (synthPower / (2 * N) - this.synthPower) * (1 - Math.exp(-dt / .05));
    const energy = power / (2 * N);
    this.accompaniment += (energy - this.accompaniment) *
      (1 - Math.exp(-dt / (energy > this.accompaniment ? .10 : .20)));
    // A liveness signal only. Natural silence still counts as rendering.
    this.untilPulse -= N;
    if (this.untilPulse <= 0) {
      this.untilPulse = sampleRate / 2;
      this.port.postMessage?.({ render: true });
    }
    return true;
  }
}

registerProcessor('fluoddity-soundscape', Soundscape);
