/**
 * From one probe reading to what the synth should be doing: the ears' half of
 * the soundscape, with no GPU and no audio in it so it can be tested on numbers.
 *
 * Four things are read, each a property of the creature and not of a clock:
 *
 *  - VOICES   eight groups of particles, each speaking through its own brain
 *             (`brain.ts`), pitched by its colour (`light.ts`).
 *  - BANDS    how much of each colour is on screen: fire, embers, glass, wind.
 *  - STRIPES  the trail field along two lines. Evenly spaced fronts are played
 *             as they are crossed, so repeating waves are heard as stripes.
 *  - EVENTS   phase changes, noticed as they happen: a new colour taking over,
 *             a population bolting, everything going still.
 */

import { RULE_FLOATS, WAVE, brainWave, fitLoop, makeLoop, swing, type Loop } from './brain.ts';
import { BANDS, addToBands, lightHz } from './light.ts';
import { Activity } from './activity.ts';
import { SynthEvolve, type Lead } from './synthEvolve.ts';

export const VOICES = 8;
export const PER_VOICE = 24;
export const LINE = 192;
/** u, v, velocity xy, left sensor xy, right sensor xy, colour signal, cohort. */
export const BODY = 10;
export const BODIES_AT = VOICES * RULE_FLOATS;
export const LINES_AT = BODIES_AT + VOICES * PER_VOICE * BODY;
export const READING = LINES_AT + 2 * LINE;

/** Where a point of the 2D world is on screen: x and y in -1..1, z toward us. */
export type Project = (u: number, v: number, out: Float32Array) => void;

export interface Look {
  /** `hue = sensitivity * signal + offset`, exactly as the camera paints it. */
  readonly sensitivity: number;
  readonly offset: number;
  /** 0 = coloured by the brain's signal, 1 = coloured by cohort. */
  readonly byCohort: number;
  readonly project: Project;
  /** World units of travel per second, per unit of step velocity. */
  readonly pace: number;
  readonly layout?: number;
  readonly globe?: boolean;
  readonly transition?: number;
  readonly glow?: number | undefined;
}

export type EventKind = 'line' | 'ignite' | 'freeze' | 'burst' | 'sink' | 'arrive';
/** kind index, pitch in Hz, loudness 0..1, pan -1..1. */
export const EVENTS: readonly EventKind[] = ['line', 'ignite', 'freeze', 'burst', 'sink', 'arrive'];

export interface Sound {
  /** Per voice: Hz, level, pan, air (how much of it is breath). */
  voices: Float32Array;
  waves: Float32Array;
  /** Shared rate in Hz, tremolo depth, vibrato depth. */
  modulation: Float32Array;
  /** Lowest mode of the shared resonating body, in Hz. */
  bodyHz: number;
  /** Which voices have a new wave in this message, as a bit mask. */
  fresh: number;
  /** Per band: level, pan, width. */
  bands: Float32Array;
  /** Two lines, each `LINE` samples of front height 0..1. */
  stripes: Float32Array;
  /** Per line: level, seconds per lap, which way across the stereo field. */
  scan: Float32Array;
  lead: Lead;
  /** Rainstick, bamboo, water, marbles, pan, motion, master activity, interaction. */
  nature: Float32Array;
  /** Strongest nearby firing, when there is room for one. */
  grain: { hz: number; level: number; pan: number; rising: boolean } | null;
  events: number[];
  /** 0 still .. 1 lively. */
  motion: number;
  /** 0 warm .. 1 cold: how much of the picture is blue. */
  cold: number;
}

const turn = (h: number): number => h - Math.floor(h);
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

/** Seconds between two events of the same family. */
const REST = 2.2;

export class Scene {
  private readonly loops: Loop[] = Array.from({ length: VOICES }, makeLoop);
  private readonly octave = new Float32Array(VOICES).fill(2);
  private readonly hue = new Float32Array(VOICES * 2);
  private readonly pan = new Float32Array(VOICES);
  private readonly hues = new Float32Array(VOICES * PER_VOICE);
  private readonly lastSignal = new Float32Array(VOICES * PER_VOICE);
  private readonly lastCohort = new Float32Array(VOICES * PER_VOICE).fill(-1);
  private readonly slow = new Float32Array(BANDS);
  private readonly usualBand = new Float32Array(BANDS);
  private readonly even = new Float32Array(2);
  private readonly senses = new Float32Array(PER_VOICE * 4);
  private readonly spot = new Float32Array(3);
  private readonly order = new Uint16Array(VOICES * PER_VOICE);
  private turnTo = 0;
  private reigning = -1;
  private challenger = -1;
  private challengedAt = 0;
  private pace = 0;
  private habit = 0;
  private quietSince = -1;
  private last = new Map<string, number>();
  private registerAt = -Infinity;
  private started = -1;
  private readonly synth: SynthEvolve;
  private readonly activity: Activity;
  private nextGrain = 0;

  constructor(random: () => number = Math.random) {
    this.synth = new SynthEvolve(random);
    this.activity = new Activity(VOICES * PER_VOICE, random);
  }

  /** `now` in seconds. `dt` since the last reading, for easing. */
  hear(r: Float32Array, look: Look, now: number, dt: number): Sound {
    const opening = this.started < 0;
    if (opening) this.started = now;
    const total = VOICES * PER_VOICE;
    const events: number[] = [];
    const bands = new Float32Array(BANDS);
    const panSum = new Float32Array(BANDS);
    const panSquare = new Float32Array(BANDS);
    const one = new Float32Array(BANDS);

    // --- every sampled particle: colour, place, pace, and whether it just fired
    let speed = 0, fired = 0;
    let grain: Sound['grain'] = null;
    let best = 0;
    let sx = 0, sy = 0;
    for (let k = 0; k < total; k++) {
      const p = BODIES_AT + k * BODY;
      const signal = r[p + 8]!;
      const cohort = r[p + 9]!;
      const byBrain = look.sensitivity * signal + look.offset;
      const byCohort = look.sensitivity * cohort * 0.75 + look.offset;
      const h = turn(look.byCohort > 0.5 ? byCohort : byBrain);
      this.hues[k] = h;
      const v = Math.hypot(r[p + 2]!, r[p + 3]!) * look.pace;
      speed += Math.min(v, 4) / total;
      sx += Math.cos(2 * Math.PI * h) / total;
      sy += Math.sin(2 * Math.PI * h) / total;
      look.project(r[p]!, r[p + 1]!, this.spot);
      const x = this.spot[0]!;
      const near = 0.45 + 0.55 * clamp(this.spot[2]! * 0.5 + 0.5, 0, 1);
      one.fill(0);
      addToBands(one, h, near / total);
      for (let b = 0; b < BANDS; b++) {
        const w = one[b]!;
        if (w === 0) continue;
        bands[b]! += w;
        panSum[b]! += w * x;
        panSquare[b]! += w * x * x;
      }
      // FIRING: the brain's own output jumped since the last reading. The same
      // particle is sampled every time, so this is one neuron-burst, not two
      // different particles being compared.
      const jump = this.lastCohort[k] === cohort ? Math.abs(signal - this.lastSignal[k]!) : 0;
      this.activity.observe(k, r, p, this.spot, look, dt, v, jump);
      const rising = signal > this.lastSignal[k]!;
      this.lastSignal[k] = signal;
      this.lastCohort[k] = cohort;
      if (jump > 0.6 && v > 0.004) {
        fired++;
        const strength = jump * near;
        if (now >= this.nextGrain && strength > best) {
          best = strength;
          grain = { hz: lightHz(h, (k & 1) as 0 | 1), pan: clamp(x, -1, 1),
            level: clamp(strength / 2.5, .35, 1), rising };
        }
      }
    }
    const nature = this.activity.mix(look, now, dt);
    // Whatever it is doing when listening starts is its habit, not an event.
    if (opening) this.pace = this.habit = speed;
    const spread = 1 - Math.hypot(sx, sy);
    const lively = nature[5]!;

    // Keep the uneven spacing of real firings. All of them move the phrase,
    // even during the short rest between audible particles.
    if (grain) {
      grain.level *= (.38 + .62 * nature[7]!) * (.4 + .6 * (look.glow ?? .45));
      grain.level *= .66;
      this.nextGrain = now + .49 + .31 * (1 - nature[7]!) + .14 * Math.abs(grain.pan);
    }
    const synth = this.synth;
    synth.advance(dt, lively, spread, Math.min(1, fired / (total * Math.max(0.01, dt) * 2)));

    // --- voices ---------------------------------------------------------------
    this.arrange(r, total);
    if (now - this.registerAt > 3) {
      this.registerAt = now;
      this.assignRegisters(r);
    }
    const voices = new Float32Array(VOICES * 4);
    const waves = new Float32Array(VOICES * 2 * WAVE);
    let fresh = 0;
    let steering = 0, response = 0;
    const ease = 1 - Math.exp(-dt / 0.16);
    for (let v = 0; v < VOICES; v++) {
      let hx = 0, hy = 0, px = 0, vs = 0;
      for (let j = 0; j < PER_VOICE; j++) {
        const k = this.order[v * PER_VOICE + j]!;
        const p = BODIES_AT + k * BODY;
        for (let d = 0; d < 4; d++) this.senses[j * 4 + d] = clamp(r[p + 4 + d]!, -8, 8);
        const h = this.hues[k]! * 2 * Math.PI;
        hx += Math.cos(h) / PER_VOICE;
        hy += Math.sin(h) / PER_VOICE;
        look.project(r[p]!, r[p + 1]!, this.spot);
        px += this.spot[0]! / PER_VOICE;
        vs += Math.min(4, Math.hypot(r[p + 2]!, r[p + 3]!) * look.pace) / PER_VOICE;
      }
      const loop = this.loops[v]!;
      fitLoop(loop, this.senses, PER_VOICE, ease);
      this.hue[v * 2]! += (hx - this.hue[v * 2]!) * ease;
      this.hue[v * 2 + 1]! += (hy - this.hue[v * 2 + 1]!) * ease;
      this.pan[v]! += (px - this.pan[v]!) * ease;
      const hue = turn(Math.atan2(this.hue[v * 2 + 1]!, this.hue[v * 2]!) / (2 * Math.PI));
      // Leaning: a group sensing more on one side than the other bends its note,
      // up to two and a half semitones, so a turn can be heard as one.
      const { center } = loop;
      const lean = (center[1]! + center[3]!) / (0.3 + Math.hypot(center[0]!, center[1]!, center[2]!, center[3]!));
      const hz = (lightHz(hue, (v & 1) as 0 | 1) / 2 ** this.octave[v]!) * 2 ** ((clamp(lean, -1, 1) * 2.5) / 12);
      // The texture opens or closes a small beating interval within the choir.
      const tuned = hz * 2 ** (((v / (VOICES - 1) - 0.5) * synth.spread) / 1200);
      voices[v * 4] = tuned;
      voices[v * 4 + 2] = clamp(this.pan[v]! * 1.6, -1, 1);
      const index = swing(r, v * RULE_FLOATS, loop);
      // Past a few radians the wave folds over itself and stops being a pitch:
      // hand that part to breath instead of letting it buzz.
      const folded = clamp((index - 1.5) / 5, 0, 1);
      voices[v * 4 + 3] = folded + (1 - folded) * synth.air * 1.8;
      if (v % 2 === this.turnTo) {
        fresh |= 1 << v;
        this.strength[v] = brainWave(r, v * RULE_FLOATS, loop, tuned, waves, v * 2 * WAVE, synth.timbre);
      }
      const s = this.strength[v]!;
      steering += clamp(lean, -1, 1) / VOICES;
      response += (s / (s + 0.55)) / VOICES;
      const level = (s / (s + 0.55)) * (0.25 + 0.75 * clamp(vs / (vs + 0.09), 0, 1));
      voices[v * 4 + 1] = level * this.notice(v, loop, dt) * synth.accent(tuned, v);
    }
    this.turnTo = 1 - this.turnTo;

    // --- bands ----------------------------------------------------------------
    const out = new Float32Array(BANDS * 3);
    let share = 0;
    for (let b = 0; b < BANDS; b++) share += bands[b]!;
    for (let b = 0; b < BANDS; b++) {
      const f = share > 0 ? bands[b]! / share : 0;
      const m = bands[b]! > 1e-6 ? panSum[b]! / bands[b]! : 0;
      const sd = bands[b]! > 1e-6 ? Math.sqrt(Math.max(0, panSquare[b]! / bands[b]! - m * m)) : 0.4;
      // The same habituation the voices have: a colour that has filled the
      // picture for ten seconds steps back, and one that arrives steps forward.
      const news = clamp(Math.abs(f - this.usualBand[b]!) * 4, 0, 1);
      this.usualBand[b]! += (f - this.usualBand[b]!) * (1 - Math.exp(-dt / 7));
      // The same phrase moves through the colour textures, more softly than
      // through the voices. The airy textures spread a little further apart.
      const accent = synth.accent(BAND_HZ[b]! / 4, b);
      const level = clamp((f * 2.1) ** 0.85, 0, 1.2) * (0.22 + 0.78 * lively) * (0.6 + 0.4 * news);
      out[b * 3] = level * (0.5 + 0.32 * accent);
      out[b * 3 + 1] = clamp(m * 1.3, -1, 1);
      out[b * 3 + 2] = clamp(sd * (1 + 2 * synth.air), 0.1, 0.8);
      this.slow[b]! += (f - this.slow[b]!) * (1 - Math.exp(-dt / 0.35));
    }
    const cold = clamp(out[4 * 3]! * 0.5 + out[5 * 3]! + out[6 * 3]!, 0, 1);

    this.watch(events, now, dt, speed, lively, spread);

    const lead = synth.lead(lively, .75 * steering + .25 * sy, response);
    // Leave register space for the upward bend. Let the last tone die
    // away with motion and highlights, including its arpeggio.
    lead.hz *= .79;
    lead.arp.ceiling = 282;
    lead.level *= Math.sqrt(nature[6]!);
    return {
      voices, waves, fresh, bands: out, modulation: synth.modulation.slice(), bodyHz: synth.bodyHz,
      ...this.scan(r, lively, dt),
      lead,
      nature, grain, events, motion: lively, cold,
    };
  }

  private readonly strength = new Float32Array(VOICES);
  private readonly usual = Array.from({ length: VOICES }, () => new Float32Array(12));
  private readonly news = new Float32Array(VOICES).fill(1);

  /**
   * HABITUATION. Real senses stop reporting what does not change, and so does
   * this one: each voice compares what its group feels with what it has been
   * feeling for the last few seconds, and sinks to a murmur when they match.
   * A steady creature hums; a changing one speaks.
   */
  private notice(v: number, loop: Loop, dt: number): number {
    const usual = this.usual[v]!;
    const slowly = 1 - Math.exp(-dt / 3.5);
    let apart = 0, size = 0;
    for (let d = 0; d < 12; d++) {
      const x = (d < 4 ? loop.center : d < 8 ? loop.a : loop.b)[d & 3]!;
      apart += (x - usual[d]!) ** 2;
      size += usual[d]! ** 2;
      usual[d]! += (x - usual[d]!) * slowly;
    }
    const news = clamp((2.4 * Math.sqrt(apart)) / (0.08 + Math.sqrt(size)), 0, 1);
    this.news[v]! += (news - this.news[v]!) * (1 - Math.exp(-dt / (news > this.news[v]! ? 0.08 : 0.7)));
    return 0.28 + 0.72 * this.news[v]!;
  }

  /**
   * Which particles each voice listens to. With eight or more cohorts every
   * voice already has its own. With fewer, voices share a cohort, and the
   * cohort's particles are dealt out IN ORDER OF COLOUR -- otherwise every voice
   * would average the same crowd and the choir would sing in unison.
   */
  private arrange(r: Float32Array, total: number): void {
    const order = this.order;
    for (let k = 0; k < total; k++) order[k] = k;
    const cohort = (k: number): number => r[BODIES_AT + k * BODY + 9]!;
    order.sort((a, b) => cohort(a) - cohort(b) || this.hues[a]! - this.hues[b]! || a - b);
    // Voices are numbered by the probe in cohort order, so sorting keeps slot
    // `v`'s rule beside slot `v`'s particles.
  }

  /**
   * Finer brains sing higher. A rule whose neurons have large frequencies
   * notices smaller differences between its senses; ranking the cohorts by that
   * spreads the choir over three octaves in a way that belongs to the rule.
   */
  private assignRegisters(r: Float32Array): void {
    const fineness = Array.from({ length: VOICES }, (_, v) => {
      let sum = 0;
      for (let i = 0; i < 10; i++) for (let d = 0; d < 4; d++) sum += r[v * RULE_FLOATS + i * 8 + d]! ** 2;
      return { v, sum: sum + v * 1e-6 };
    }).sort((a, b) => a.sum - b.sum);
    const down = [3, 3, 2, 2, 2, 1, 1, 1];
    fineness.forEach(({ v }, rank) => { this.octave[v] = down[rank]!; });
  }

  /** Stripes: fronts at an even spacing along a line, as something to cross. */
  private scan(r: Float32Array, lively: number, dt: number): { stripes: Float32Array; scan: Float32Array } {
    const stripes = new Float32Array(2 * LINE);
    const scan = new Float32Array(6);
    const x = new Float32Array(LINE);
    for (let line = 0; line < 2; line++) {
      const at = LINES_AT + line * LINE;
      let mean = 0;
      for (let k = 0; k < LINE; k++) mean += r[at + k]! / LINE;
      // Evenness has to last: chance spacing in a texture comes and goes in a
      // reading or two, and a real set of stripes does not.
      const settle = 1 - Math.exp(-dt / 0.6);
      this.even[line]! -= this.even[line]! * settle;
      if (!(mean > 1e-6)) continue;
      // Remove what is slower than a stripe, by a window that wraps like the world.
      let sum = 0;
      for (let k = -10; k <= 10; k++) sum += r[at + ((k + LINE) % LINE)]!;
      let power = 0;
      for (let k = 0; k < LINE; k++) {
        x[k] = r[at + k]! - sum / 21;
        sum += r[at + ((k + 11) % LINE)]! - r[at + ((k - 10 + LINE) % LINE)]!;
        power += x[k]! ** 2 / LINE;
      }
      if (power < 1e-12) continue;
      let best = 0, lag = 0;
      let before = 1, here = 1;
      for (let l = 3; l <= 34; l++) {
        let dot = 0;
        for (let k = 0; k < LINE; k++) dot += x[k]! * x[(k + l) % LINE]!;
        const next = dot / (LINE * power);
        // A true peak, not the shoulder of the zero-lag one.
        if (l > 4 && here > before && here >= next && here > best) { best = here; lag = l - 1; }
        before = here;
        here = next;
      }
      if (lag === 0) continue;
      const contrast = Math.sqrt(power) / mean;
      this.even[line]! += best * settle;
      scan[line * 3] = clamp((this.even[line]! - 0.2) / 0.3, 0, 1) * clamp(contrast / 0.5, 0, 1) * (0.3 + 0.7 * lively);
      // Cross about six and a half fronts a second, whatever their spacing.
      scan[line * 3 + 1] = clamp(LINE / lag / 6.5, 1.6, 9);
      scan[line * 3 + 2] = line === 0 ? 1 : 0;
      const top = 2 * Math.sqrt(power);
      for (let k = 0; k < LINE; k++) stripes[line * LINE + k] = clamp(x[k]! / top, 0, 1);
    }
    return { stripes, scan };
  }

  /** Notice phase changes. Each family rests between events. */
  private watch(events: number[], now: number, dt: number, speed: number, lively: number, spread: number): void {
    const fire = (kind: EventKind, hz: number, level: number, pan = 0, rest = REST): void => {
      if (now - this.started < 1.5 || now - (this.last.get(kind) ?? -Infinity) < rest) return;
      this.last.set(kind, now);
      events.push(EVENTS.indexOf(kind), hz, clamp(level, 0, 1), pan);
    };

    // A COLOUR TAKES OVER. It has to lead clearly, and keep leading for a third
    // of a second, so a flicker between two neighbours says nothing.
    let lead = 0;
    for (let b = 1; b < BANDS; b++) if (this.slow[b]! > this.slow[lead]!) lead = b;
    if (this.reigning < 0) this.reigning = lead;
    if (lead !== this.reigning && this.slow[lead]! > this.slow[this.reigning]! * 1.25 && this.slow[lead]! > 0.3) {
      if (this.challenger !== lead) { this.challenger = lead; this.challengedAt = now; }
      if (now - this.challengedAt > 0.33) {
        const old = this.reigning;
        this.reigning = lead;
        this.challenger = -1;
        const size = clamp((this.slow[lead]! - 0.25) * 1.7, 0.2, 1);
        fire('line', BAND_HZ[lead]!, size, 0, 0.5);
        const hot = (b: number): boolean => b <= 2;
        const icy = (b: number): boolean => b >= 4 && b <= 6;
        if (hot(lead) && !hot(old)) fire('ignite', 0, size * (0.4 + 0.6 * lively));
        else if (icy(lead) && !icy(old)) fire('freeze', BAND_HZ[lead]!, size);
        if (lead === 6 && spread < 0.35) fire('sink', 0, size, 0, 6);
      }
    } else this.challenger = -1;

    // A POPULATION BOLTS: far quicker than it has been for the last few seconds.
    this.pace += (speed - this.pace) * (1 - Math.exp(-dt / 0.12));
    const jump = this.pace / (this.habit + 0.02);
    if (jump > 1.9 && this.pace > 0.05) fire('burst', 0, clamp((jump - 1.4) / 2.2, 0.25, 1), 0, 4);
    this.habit += (speed - this.habit) * (1 - Math.exp(-dt / 2.5));

    // IT GOES STILL. Said once, quietly; the voices fall silent on their own.
    if (this.pace < 0.35 * this.habit && this.habit > 0.04) {
      if (this.quietSince < 0) this.quietSince = now;
      if (now - this.quietSince > 0.4) fire('sink', 0, 0.6, 0, 8);
    } else this.quietSince = -1;
  }

  /** A new arrival nudges the same sustained phrase. */
  arrived(now: number): number[] {
    if (now - (this.last.get('arrive') ?? -Infinity) < 5) return [];
    this.last.set('arrive', now);
    this.synth.arrive();
    return [EVENTS.indexOf('arrive'), 0, 0.5, 0];
  }
}

const BAND_HZ = [400.2, 445.7, 470.2, 512.1, 556.6, 580.3, 605.7, 659.4, 400.2] as const;
