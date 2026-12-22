/**
 * The synthesizer. Runs on the browser's audio thread, one instance.
 *
 * Plain JavaScript in one file because an AudioWorklet module is fetched by URL
 * and cannot share the app's bundle. It knows nothing about particles: the page
 * posts a `Sound` (scene.ts) some twenty times a second, and everything between
 * two messages is interpolated here, so a dropped reading or a slow frame is
 * never audible.
 *
 * Signal path: voices, bands, stripes, grains and hits each write a dry pair and
 * a send pair. The send goes through an eight-line reverb. The mix loses its
 * harsh top, meets a slow leveller, and leaves through a soft limiter.
 *
 * WHAT KEEPS IT KIND TO EARS. The first soundtrack for this piece had steady
 * tones between 3 and 5 kHz, and Jensen heard fingernails on a chalkboard. So
 * nothing pitched here goes above 2.6 kHz, brightness is only ever noise, and
 * the noise that is allowed up there (embers, stripes) comes and goes.
 *
 * NO ALLOCATION in `process`: everything is a typed array made up front.
 */

const VOICES = 8;
const WAVE = 256;
const LINE = 192;
const BANDS = 9;
const GRAINS = 40;
const HITS = 6;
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
    // grains: kind, age, length, hz, bend, gainL, gainR, send
    this.g = Array.from({ length: GRAINS }, () => ({ on: false, wait: 0, kind: 0, n: 0, len: 0, p: 0, f: 0, bend: 0, l: 0, r: 0, s: 0, a: 0 }));
    this.gi = 0;
    // hits
    this.h = Array.from({ length: HITS }, () => ({ on: false, kind: 0, t: 0, hz: 0, a: 0, l: 0.7, r: 0.7, p: 0, q: 0, f: new Filter(), f2: new Filter() }));
    this.hi = 0;
    this.hush = 0;
    // body: the first modes of a hollow sphere, the shape he put it on
    this.bodyHz = 58; this.bodyTo = 58;
    this.body = BODY_MODES.map(() => [new Filter(), new Filter()]);
    this.stir = new Drift(0.3, 1.2, 0.5, 2.4); this.stirNow = 0;
    this.room = new Room();
    // master
    this.top = [new Filter(), new Filter()]; for (const f of this.top) f.set(3400, 0.6);
    this.dc = new Float32Array(4); this.loud = 0.02; this.lift = 1; this.squeeze = 1;
    this.port.onmessage = (e) => this.take(e.data);
  }

  take(m) {
    if (m.on !== undefined) { this.on = m.on ? 1 : 0; return; }
    if (m.hits !== undefined) { this.strike(m.hits); return; }
    this.age = 0;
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
    const count = m.grains.length / 4;
    for (let k = 0; k < count; k++) this.grain(m.grains[k * 4], m.grains[k * 4 + 1], m.grains[k * 4 + 2], m.grains[k * 4 + 3], chance() * 0.045);
    this.strike(m.events);
  }

  /** One particle's burst. Embers tick, green chirps, glass and ice ring, magenta buzzes. */
  grain(band, hz, a, pan, wait) {
    const g = this.g[this.gi]; this.gi = (this.gi + 1) % GRAINS;
    g.on = true; g.wait = (wait * sampleRate) | 0; g.n = 0; g.p = 0; g.bend = 0;
    let len; let up;
    if (band <= 2) { g.kind = 0; len = 0.006 + 0.022 * chance(); up = [1, 2, 2, 4][(chance() * 4) | 0]; a *= 1.5; }
    else if (band === 3) { g.kind = 1; len = 0.014 + 0.03 * chance(); up = [1, 2, 2][(chance() * 3) | 0]; g.bend = noise() * 0.5; a *= 0.62; }
    else if (band <= 6) { g.kind = 2; len = 0.10 + 0.3 * chance(); up = [0.5, 1, 1, 2][(chance() * 4) | 0]; a *= 0.45; }
    else if (band === 7) { g.kind = 3; len = 0.06 + 0.12 * chance(); up = [0.5, 1, 2][(chance() * 3) | 0]; a *= 0.7; }
    else { g.kind = 4; len = 0.02 + 0.07 * chance(); up = [0.5, 1][(chance() * 2) | 0]; a *= 1; }
    // Keep the 2.6 kHz promise above: a ringing grain's overtone counts too.
    const top = g.kind === 2 ? 1120 : 2600;
    while (hz * up > top) up /= 2;
    g.len = (len * sampleRate) | 0; g.f = (hz * up) / sampleRate;
    const th = (pan * 0.9 + 1) * Math.PI / 4; g.a = a * 0.16; g.l = Math.cos(th); g.r = Math.sin(th); g.s = band <= 2 ? 0.15 : band === 3 ? 0.35 : 0.8;
  }

  strike(events) {
    for (let k = 0; k + 3 < events.length; k += 4) {
      const h = this.h[this.hi]; this.hi = (this.hi + 1) % HITS;
      h.on = true; h.kind = events[k]; h.hz = events[k + 1]; h.a = events[k + 2]; h.t = 0; h.p = 0; h.q = 0;
      const th = (events[k + 3] * 0.8 + 1) * Math.PI / 4; h.l = Math.cos(th); h.r = Math.sin(th);
      if (h.kind === 2) for (let j = 0; j < 14; j++) this.grain(5, h.hz * (1 + 1.6 * chance()), 0.5 + 0.5 * chance(), noise() * 0.8, 0.9 * chance() * chance());
      if (h.kind === 1 || h.kind === 3 || h.kind === 4) this.hush = Math.max(this.hush, 0.55 * h.a);
    }
  }

  process(_, outputs) {
    const out = outputs[0]; const L = out[0]; const R = out[1] ?? out[0]; const N = L.length; const dt = N / sampleRate;
    // The page stopped sending (a hidden tab, a long stall): let everything ebb.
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
    this.hush *= Math.exp(-dt / 0.5);
    this.room.gain = 0.80 + 0.11 * this.cold; this.room.damp = 0.42 - 0.12 * this.cold;
    const room = this.room; const bed = 1 - this.hush;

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
        const x = this.tex[b][0].run() * a * FADER[b]; const y = this.tex[b][1].run() * a * FADER[b];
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

      // --- grains
      for (let k = 0; k < GRAINS; k++) {
        const g = this.g[k]; if (!g.on) continue;
        if (g.wait > 0) { g.wait--; continue; }
        const x = g.n / g.len; g.n++; if (g.n >= g.len) g.on = false;
        g.p += g.f * (1 + g.bend * x);
        const t = g.n / sampleRate; let y;
        if (g.kind === 0) y = sine(g.p) * Math.exp(-t * 210) + noise() * 0.45 * Math.exp(-t * 700);
        else if (g.kind === 1) y = sine(g.p) * sine(x * 0.5);
        else if (g.kind === 2) y = (sine(g.p) + 0.14 * sine(g.p * 2.32)) * Math.min(1, t * 700) * Math.exp(-t * 15) * (1 - x);
        else if (g.kind === 3) y = sine(g.p) * x * x * Math.min(1, (1 - x) * 12) * (0.65 + 0.35 * sine(t * 61));
        else y = (sine(g.p) + sine(g.p * 1.648)) * 0.6 * Math.min(1, t * 1500) * Math.exp(-t * 48) * (1 - x);
        y *= g.a; l += y * g.l; r += y * g.r; sl += y * g.l * g.s; sr += y * g.r * g.s;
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

      l *= bed; r *= bed; sl *= bed; sr *= bed;

      // --- hits
      for (let k = 0; k < HITS; k++) {
        const h = this.h[k]; if (!h.on) continue;
        const t = h.t; h.t += 1 / sampleRate; let y = 0; let send = 0.4;
        const tick = (((t * sampleRate) | 0) & 31) === 0;
        if (h.kind === 0) { // a hue takes over: its own frequency, at three octaves
          const e = t < 0.5 ? t * 2 : Math.exp(-(t - 0.5) * 2.2); const f = h.hz / sampleRate; h.p += f;
          if (tick) h.f.set(h.hz * 1.5, 5); h.f.run(noise());
          y = (sine(h.p * 0.5) * 0.5 + sine(h.p) * 0.4 + sine(h.p * 2.003) * 0.12 + h.f.band * 0.5) * e * e * 0.18; send = 1.2; if (t > 3) h.on = false;
        } else if (h.kind === 1) { // ignition: a flame front opening, then lapping
          const e = Math.min(1, t / 0.16) * Math.exp(-Math.max(0, t - 0.16) * 1.5);
          if (tick) { const c = t < 0.2 ? 90 * 26 ** (t / 0.2) : 160 + 2200 * Math.exp(-(t - 0.2) * 3); h.f.set(c, 0.7); h.f2.set(c * 2, 0.8); }
          const w = noise(); h.f.run(w); h.f2.run(w); h.p += (44 + 60 * Math.exp(-t * 18)) / sampleRate;
          y = Math.tanh((h.f.low * 2.2 + h.f2.band * 0.35) * e * 1.4) * 0.46 + sine(h.p) * Math.exp(-t * 4.5) * Math.min(1, t * 200) * 0.42; if (t > 4) h.on = false;
        } else if (h.kind === 2) { // freeze: air drawn off; the ice is in the grains
          const e = Math.min(1, t / 0.35) * Math.exp(-Math.max(0, t - 0.35) * 2.6);
          if (tick) h.f.set(2100 * Math.exp(-t * 1.1) + 260, 1.6); h.f.run(noise()); y = h.f.band * e * 0.32; send = 0.8; if (t > 3) h.on = false;
        } else if (h.kind === 3) { // a population bolts: impact, body, air
          h.p += (40 + 88 * Math.exp(-t * 22)) / sampleRate; if (tick) h.f.set(300 + 3200 * Math.exp(-t * 9), 0.7); h.f.run(noise());
          y = Math.tanh(sine(h.p) * 1.5) * Math.exp(-t * 2.4) * Math.min(1, t * 220) * 0.6 + h.f.low * Math.exp(-t * 7) * 0.7; if (t > 3.5) h.on = false;
        } else if (h.kind === 4) { // everything sinks: three modes of the sphere, falling
          const f = 38 + 200 * Math.exp(-t * 1.35); h.p += f / sampleRate; const e = Math.min(1, t / 0.4) * Math.exp(-Math.max(0, t - 0.8) * 1.1);
          y = (sine(h.p) * 0.6 + sine(h.p * 1.605) * 0.3 + sine(h.p * 2.158) * 0.2) * e * 0.26; send = 0.6; if (t > 6) h.on = false;
        } else { // arrival: a low soft bell in the sphere's own ratios
          h.p += 116 / sampleRate; const a = Math.min(1, t * 90);
          y = (sine(h.p) * Math.exp(-t * 1.8) * 0.5 + sine(h.p * 1.605) * Math.exp(-t * 2.6) * 0.35 + sine(h.p * 2.158) * Math.exp(-t * 3.4) * 0.25) * a * 0.27; send = 1; if (t > 4) h.on = false;
        }
        y *= h.a; kl += y * h.l; kr += y * h.r; sl += y * h.l * send; sr += y * h.r * send;
      }

      // --- master. The kind side of the mix gets its top turned down; flames,
      // stripes and hits keep theirs, because they come and go.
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
      const g = this.lift * this.open; l *= g; r *= g;
      const peak = Math.max(Math.abs(l), Math.abs(r)) * this.squeeze;
      if (peak > 0.8) this.squeeze *= 0.8 / peak; else this.squeeze += (1 - this.squeeze) * (1 / (0.25 * sampleRate));
      l *= this.squeeze; r *= this.squeeze;
      L[n] = l; R[n] = r;
    }
    return true;
  }
}

registerProcessor('fluoddity-soundscape', Soundscape);
