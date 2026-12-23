/**
 * The soundscape, checked on numbers: the brain arithmetic against the shader's
 * own formula, silence where nothing is felt, stripes where there are stripes,
 * and -- because it was the first thing wrong with the first version -- no
 * steady tone up where nails meet chalkboard.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { SynthEvolve } from './synthEvolve.ts';
import { RULE_FLOATS, WAVE, brainWave, fitLoop, makeLoop, safe, swing, think } from './brain.ts';
import { BANDS, RED_HZ, VIOLET_HZ, addToBands, lightHz } from './light.ts';
import { projectFlat, projectGlobe } from './place.ts';
import { BODIES_AT, BODY, EVENTS, LINE, LINES_AT, PER_VOICE, READING, Scene, VOICES, type Look, type Sound } from './scene.ts';

/** Repeatable 0..1. */
function dice(seed = 7): () => number {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
const roll = dice();
const rule = Float32Array.from({ length: RULE_FLOATS }, () => roll() * 3 - 1.5);

// --- colour as frequency ----------------------------------------------------

test('the rainbow keeps its order and proportions, and magenta picks an end', () => {
  let last = 0;
  for (let deg = 0; deg <= 270; deg += 5) {
    const hz = lightHz(deg / 360, 0);
    assert.ok(hz > last, `${deg} degrees rises`);
    last = hz;
  }
  assert.ok(Math.abs(VIOLET_HZ / RED_HZ - 725 / 440) < 0.01);
  assert.equal(lightHz(300 / 360, 0), RED_HZ);
  assert.equal(lightHz(300 / 360, 1), VIOLET_HZ);
  assert.ok(Math.abs(lightHz(1.25, 0) - lightHz(0.25, 0)) < 1e-9, 'hue is periodic');
});

test('a hue is shared out in full, whatever it is', () => {
  for (let h = -1; h < 2; h += 0.037) {
    const bands = new Float32Array(BANDS);
    addToBands(bands, h, 1);
    assert.ok(Math.abs(bands.reduce((a, b) => a + b, 0) - 1) < 1e-5);
  }
});

// --- the brain --------------------------------------------------------------

test('think is the shader\'s fourier_term, summed', () => {
  const s = [0.4, -0.7, 0.2, 1.1];
  const want = [0, 0, 0, 0];
  for (let i = 0; i < 10; i++) {
    const f = rule.slice(i * 8, i * 8 + 4), a = rule.slice(i * 8 + 4, i * 8 + 8);
    const phase = s.reduce((sum, x, d) => sum + x * f[d]!, 0);
    const off = 2 * i * 0.6283 + a[3]! * 3.14159;
    const basis = [Math.sin(phase + off), Math.cos(phase + off * 0.7), Math.sin(phase * 2 + off * 1.3), Math.cos(phase * 2 + off * 0.5)];
    for (let d = 0; d < 4; d++) want[d]! += a[d]! * basis[d]!;
  }
  const got = new Float32Array(4);
  think(rule, 0, s, got);
  for (let d = 0; d < 4; d++) assert.ok(Math.abs(got[d]! - want[d]!) < 1e-4);
  // And that formula is still the shader's.
  const wgsl = readFileSync(new URL('../particleSystem/shaders/entityUpdate.wgsl', import.meta.url), 'utf8');
  for (const line of [
    'let phase_offset = 2.0 * f32(i) * 0.6283 + center.amplitude.w * 3.14159;',
    'cos(phase + phase_offset * 0.7),', 'sin(phase * 2.0 + phase_offset * 1.3),', 'cos(phase * 2.0 + phase_offset * 0.5)',
  ]) assert.ok(wgsl.includes(line), line);
});

test('the loop finds the ellipse the senses lie on, and does not flip', () => {
  const loop = makeLoop();
  const n = 24;
  const senses = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    const t = (2 * Math.PI * k) / n;
    senses.set([1 + 2 * Math.cos(t), 0.5 * Math.sin(t), 0, 0], k * 4);
  }
  for (let i = 0; i < 40; i++) fitLoop(loop, senses, n, 0.4);
  assert.ok(Math.abs(loop.center[0]! - 1) < 0.01);
  assert.ok(Math.abs(Math.hypot(...loop.a) - 2) < 0.05);
  assert.ok(Math.abs(Math.hypot(...loop.b) - 0.5) < 0.05);
  const before = Float32Array.from(loop.a);
  fitLoop(loop, senses, n, 1);
  assert.ok(before[0]! * loop.a[0]! > 0);
});

test('a group that all feels the same falls silent', () => {
  const loop = makeLoop();
  const same = new Float32Array(24 * 4).fill(0.6);
  for (let i = 0; i < 60; i++) fitLoop(loop, same, 24, 0.4);
  const waves = new Float32Array(2 * WAVE);
  const strength = brainWave(rule, 0, loop, 110, waves, 0);
  assert.ok(strength < 1e-3, `strength ${strength}`);
  assert.ok(Math.max(...waves.map(Math.abs)) < 0.05);
});

test('two brains given the same senses do not sound alike', () => {
  const other = Float32Array.from({ length: RULE_FLOATS }, () => roll() * 3 - 1.5);
  const a = new Float32Array(2 * WAVE), b = new Float32Array(2 * WAVE);
  const loop = makeLoop();
  assert.ok(brainWave(rule, 0, loop, 82, a, 0) > 0.05);
  assert.ok(brainWave(other, 0, loop, 82, b, 0) > 0.05);
  assert.ok(swing(rule, 0, loop) > 0);
  let dot = 0, aa = 0, bb = 0;
  for (let k = 0; k < WAVE; k++) { dot += a[k]! * b[k]!; aa += a[k]! ** 2; bb += b[k]! ** 2; }
  assert.ok(Math.abs(dot / Math.sqrt(aa * bb)) < 0.98);
});

test('SynthEvolve also draws its 5:4 flower through the neural voices', () => {
  // 0.7 selects the flower. At rest the other half of the path is the ellipse.
  const synth = new SynthEvolve(() => 0.7);
  synth.advance(0, 0, 0, 0);
  const { timbre } = synth;
  for (let k = 0; k < timbre.u.length; k++) {
    const t = 2 * Math.PI * k / timbre.u.length;
    assert.ok(Math.abs(timbre.u[k]! - (Math.cos(t) + Math.sin(4 * t + Math.PI / 4)) / 2) < 1e-6);
    assert.ok(Math.abs(timbre.v[k]! - (Math.sin(t) + Math.sin(5 * t)) / 2) < 1e-6);
  }
  const loop = makeLoop();
  const old = new Float32Array(2 * WAVE), merged = new Float32Array(2 * WAVE);
  brainWave(rule, 0, loop, 110, old, 0);
  brainWave(rule, 0, loop, 110, merged, 0, timbre);
  assert.ok(merged.some((sample, k) => Math.abs(sample - old[k]!) > 0.25));
  assert.equal(brainWave(new Float32Array(RULE_FLOATS), 0, loop, 110, merged, 0, timbre), 0);
  assert.ok(merged.every(sample => sample === 0));
  loop.a.fill(0);
  loop.b.fill(0);
  assert.ok(brainWave(rule, 0, loop, 110, merged, 0, timbre) < 1e-6);
});

test('movement advances the path, stillness rests and layer boundaries stay smooth', () => {
  const moving = new SynthEvolve(dice(104)), still = new SynthEvolve(dice(104));
  const distance = (a: Float32Array, b: Float32Array): number => {
    let d = 0;
    for (let k = 0; k < a.length; k++) d = Math.max(d, Math.abs(a[k]! - b[k]!));
    return d;
  };
  moving.advance(0, 0, 0, 0);
  const start = moving.timbre.u.slice(), last = start.slice();
  let travel = 0, maxStep = 0, maxRate = 0;
  for (let n = 0; n < 2400; n++) {
    if (n % 400 === 0) moving.arrive();
    moving.advance(0.05, 0.9, 0.7, 0.6);
    still.advance(0.05, 0, 0, 0);
    const step = distance(last, moving.timbre.u);
    maxStep = Math.max(maxStep, step);
    maxRate = Math.max(maxRate, moving.modulation[0]!);
    travel += step;
    last.set(moving.timbre.u);
    assert.ok(moving.timbre.cutoff >= 200 && moving.timbre.cutoff <= 4000);
    assert.ok(moving.accent(220, 3) > 0 && moving.accent(220, 3) < 2.5);
  }
  assert.ok(distance(start, still.timbre.u) < 0.01 && still.modulation[0] === 0);
  assert.ok(travel > 5 && maxStep < 0.08, `travel ${travel}, step ${maxStep}`);
  assert.ok(maxRate > 0 && maxRate <= 8);
});

test('nothing pitched is allowed above 2.6 kHz', () => {
  assert.equal(safe(2601), 0);
  assert.ok(safe(200) > 0.85);
  assert.ok(safe(2000) < 0.1);
});

// --- the scene --------------------------------------------------------------

const look: Look = { sensitivity: 0.2, offset: 0, byCohort: 0, project: projectFlat([0, 0], 1, [1, 1]), pace: 300 };

/** A lively reading whose colour signal is centred on `signal`. */
function reading(signal: number, speed = 0.001, wobble = 1): Float32Array {
  const r = new Float32Array(READING);
  for (let v = 0; v < VOICES; v++) r.set(rule, v * RULE_FLOATS);
  for (let k = 0; k < VOICES * PER_VOICE; k++) {
    const t = roll() * 2 * Math.PI;
    r.set([roll(), roll(), speed * Math.cos(t), speed * Math.sin(t),
      wobble * (roll() - 0.5), wobble * (roll() - 0.5), wobble * (roll() - 0.5), wobble * (roll() - 0.5), signal, 0], BODIES_AT + k * BODY);
  }
  return r;
}

test('a burst gets one spatial grain and rests before the next, even with every particle firing', () => {
  const scene = new Scene(dice(82));
  assert.equal(scene.hear(reading(0), look, 0, .05).grain, null);
  assert.equal(scene.hear(reading(3), look, .05, .05).grain?.rising, true);
  assert.equal(scene.hear(reading(0), look, .1, .05).grain, null);
  assert.equal(scene.hear(reading(3), look, .15, .05).grain, null);
  assert.equal(scene.hear(reading(0), look, 1, .05).grain?.rising, false);
  assert.equal(scene.hear(reading(3, 0), look, 2, .05).grain, null);
});

test('measured travel, encounters and rendered highlights are independent controls', () => {
  function sample(step: number, opposing: boolean, glow = 1, transition = 1) {
    const scene = new Scene(dice(17));
    const frame = reading(0, 0, 0);
    const view = { ...look, glow, transition };
    for (let k = 0; k < VOICES * PER_VOICE; k++) {
      const p = BODIES_AT + k * BODY;
      frame[p] = .15 + .09 * ((k >> 1) % 8);
      frame[p + 1] = .10 + .07 * (k >> 4);
    }
    scene.hear(frame, view, 0, .05);
    for (let k = 0; k < VOICES * PER_VOICE; k++)
      frame[BODIES_AT + k * BODY]! += opposing && (k & 1) ? -step : step;
    return scene.hear(frame, view, .05, .05).nature;
  }
  const glide = sample(.009, false), collide = sample(.009, true);
  assert.ok(Math.abs(glide[5]! - collide[5]!) < .01);
  assert.ok(glide[7]! < .01 && collide[7]! > .95);
  assert.ok(collide[2]! > glide[2]! + .4 && collide[2]! > 2 * collide[1]!);
  assert.ok(collide[1]! > glide[1]! && collide[3]! > glide[3]!);
  assert.ok(sample(.002, true)[6]! < collide[6]! * .55);
  const dim = sample(.009, true, .025);
  assert.ok(dim[6]! < collide[6]! * .7);
  assert.ok(dim.slice(0, 4).every((v, i) => v < collide[i]!));
  assert.ok(sample(.009, true, 1, 0)[3]! < collide[3]! * .5);
  assert.ok(sample(0, false).slice(0, 4).every(x => x === 0));
});

test('a stationary field stays quiet when only the globe camera moves', () => {
  const scene = new Scene(dice(16));
  const frame = reading(1);
  scene.hear(frame, { ...look, globe: true, project: projectGlobe(0, 0) }, 0, .05);
  const m = scene.hear(frame, { ...look, globe: true, project: projectGlobe(.25, .2) }, .05, .05);
  assert.equal(m.lead.level, 0);
  assert.equal(m.nature[5], 0);
  assert.equal(m.nature[6], 0);
});

test('one colour taking over from another is an event, once', () => {
  const scene = new Scene(dice());
  const seen: string[] = [];
  let t = 0;
  const play = (signal: number, seconds: number): void => {
    for (const end = t + seconds; t < end; t += 0.05) {
      const { events } = scene.hear(reading(signal), look, t, 0.05);
      for (let e = 0; e < events.length; e += 4) seen.push(EVENTS[events[e]!]!);
    }
  };
  play(3.33, 6); // hue 0.667: blue
  assert.deepEqual(seen.filter((e) => e === 'ignite' || e === 'line'), []);
  play(0, 6); // hue 0: red
  assert.equal(seen.filter((e) => e === 'ignite').length, 1);
  assert.equal(seen.filter((e) => e === 'line').length, 1);
});

test('stillness is quieter than motion', () => {
  const level = (s: Sound): number => {
    let sum = s.motion;
    for (let v = 0; v < VOICES; v++) sum += s.voices[v * 4 + 1]!;
    return sum;
  };
  const run = (speed: number, wobble: number): number => {
    const scene = new Scene(dice());
    let s!: Sound;
    for (let i = 0; i < 80; i++) s = scene.hear(reading(1, speed, wobble), look, i * 0.05, 0.05);
    return level(s);
  };
  assert.ok(run(0, 0) < 0.1 * run(0.002, 1));
});

test('stripes are heard as stripes, and noise is not', () => {
  const run = (paint: (k: number) => number): Sound => {
    const scene = new Scene(dice());
    let s!: Sound;
    for (let i = 0; i < 60; i++) {
      const r = reading(1);
      for (let k = 0; k < LINE; k++) { r[LINES_AT + k] = paint(k); r[LINES_AT + LINE + k] = 1; }
      s = scene.hear(r, look, i * 0.05, 0.05);
    }
    return s;
  };
  const striped = run((k) => 1 + Math.sin((2 * Math.PI * k * 16) / LINE));
  assert.ok(striped.scan[0]! > 0.4, `striped ${striped.scan[0]}`);
  // Sixteen fronts at six and a half a second.
  assert.ok(Math.abs(striped.scan[1]! - 16 / 6.5) < 0.3, `lap ${striped.scan[1]}`);
  assert.ok(run(() => roll()).scan[0]! < 0.1);
  assert.equal(striped.scan[3], 0, 'a flat line has none');
});

test('places land on screen, and the globe turns them', () => {
  const p = new Float32Array(3);
  projectFlat([0, 0], 1, [1, 1])(1, 0.5, p);
  assert.equal(p[0], 1);
  const front = projectGlobe(0, 0), back = projectGlobe(Math.PI, 0);
  front(0.5, 0.5, p);
  assert.ok(p[2]! > 0.99);
  back(0.5, 0.5, p);
  assert.ok(p[2]! < -0.99);
  front(0, 0, p);
  assert.ok(p[2]! < -0.99, 'the four chart corners meet at the opposite pole');
  front(0.7, 0.4, p);
  assert.ok(Math.abs(Math.hypot(...p) - 1) < 1e-3);
  front(0, 0.2, p);
  const across = p.slice();
  front(0, 0.8, p);
  assert.ok(Math.hypot(...p.map((v, i) => v - across[i]!)) < 1e-5);
});

test('the probe reads the buffers the way they are laid out', () => {
  const common = readFileSync(new URL('../shaders/common.wgsl', import.meta.url), 'utf8');
  const probe = readFileSync(new URL('./soundProbe.ts', import.meta.url), 'utf8');
  const body = /struct ConfigData \{([\s\S]*?)\n\}/.exec(common)![1]!;
  const rows = 20 + (body.match(/^\s+\w+:\s+vec4f/gm) ?? []).length;
  assert.ok(probe.includes(`const MIND = ${rows}u;`), `ConfigData is ${rows} vec4s`);
  assert.match(body, /rule: Rule,[^\n]*\n\s+sensor: vec4f,\s+\/\/ x: gain\s+y: angle\s+z: distance/);
});

// --- the synthesizer --------------------------------------------------------

interface Synth { port: { onmessage: (e: { data: unknown }) => void }; process(i: unknown, o: Float32Array[][]): boolean }

async function synth(): Promise<Synth> {
  let made: (new () => Synth) | null = null;
  const g = globalThis as Record<string, unknown>;
  g['sampleRate'] = 48000;
  g['AudioWorkletProcessor'] = class { port = {}; };
  g['registerProcessor'] = (_: string, c: new () => Synth) => { made = c; };
  await import(new URL(`./processor.js?${roll()}`, import.meta.url).href);
  return new made!();
}

test('SynthEvolve leads both ears during bursts and stays phase locked across arrivals', async () => {
  const machine = await synth();
  const scene = new Scene(dice(59));
  const flower = new SynthEvolve(() => 0.7);
  flower.advance(0, 0, 0, 0);
  // Isolate the sustained 5:4 pair while the background changes.
  const lead = flower.lead(1, 0, 1);
  lead.arp.gate = 0;
  assert.equal(lead.hz, 110);
  const left = new Float32Array(128), right = new Float32Array(128);
  const tones = [5 * lead.hz, 4 * lead.hz];
  const re = [0, 0], im = [0, 0], power = [0, 0];
  for (let block = 0; block < 3 * 375; block++) {
    if (block % 19 === 0) {
      const m = scene.hear(reading(block % 2 ? 3.5 : 0.5, 0.004), look, block / 375, 0.05);
      m.modulation.fill(0);
      m.nature.set([0, 0, 0, 0, 0, 0, 1, 1]);
      machine.port.onmessage({ data: { ...m, lead } });
    }
    if (block === 850) machine.port.onmessage({ data: { hits: scene.arrived(2.3) } });
    machine.process(null, [[left, right]]);
    if (block < 750) continue;
    for (let ear = 0; ear < 2; ear++) {
      const channel = ear === 0 ? left : right;
      for (let k = 0; k < 128; k++) {
        const angle = 2 * Math.PI * tones[ear]! * (block * 128 + k) / 48000;
        re[ear]! += channel[k]! * Math.cos(angle);
        im[ear]! += channel[k]! * Math.sin(angle);
        power[ear]! += channel[k]! ** 2;
      }
    }
  }
  for (let ear = 0; ear < 2; ear++) {
    const fraction = 2 * (re[ear]! ** 2 + im[ear]! ** 2) / (48000 * power[ear]!);
    assert.ok(fraction > 0.8, `ear ${ear}: lead tone holds ${fraction} of output power`);
  }
});

test('the audio output plays distinct gated octaves on both axes, without waiting for screen updates', async () => {
  const machine = await synth();
  const scene = new Scene(dice(11));
  const m = scene.hear(reading(1), look, 0, .05);
  const flower = new SynthEvolve(() => .7);
  flower.advance(0, 0, 0, 0);
  m.lead = flower.lead(1, 0, 1);
  m.modulation.fill(0);
  m.nature.set([0, 0, 0, 0, 0, 0, 1, 1]);
  const channels = [new Float32Array(128), new Float32Array(128)];
  // 110 Hz root, 5:4 shape. Over one up/down cycle the upper notes
  // should be audible for 200 ms each, with a gap before the next note.
  m.lead.arp = { pattern: 'updown', octaves: 3, division: 8, gate: .8 };
  const signal = [new Float32Array(96000), new Float32Array(96000)];
  for (let block = 0; block < 750; block++) {
    if (block % 133 === 0) machine.port.onmessage({ data: m });
    machine.process(null, [channels]);
    for (let ear = 0; ear < 2; ear++) signal[ear]!.set(channels[ear]!, block * 128);
  }
  for (const [ear, root] of [550, 440].entries()) {
    const tone = (step: number, hz: number, start: number, count: number): number => {
      let re = 0, im = 0;
      for (let i = 0; i < count; i++) {
        const v = signal[ear]![48000 + step * 12000 + start + i]!;
        const a = 2 * Math.PI * hz * i / 48000;
        re += v * Math.cos(a); im += v * Math.sin(a);
      }
      return 2 * Math.hypot(re, im) / count;
    };
    for (const [step, multiple] of [1, 2, 4, 2].entries()) {
      const hz = root * multiple;
      const amplitude = tone(step, hz, 2400, 4800);
      // Keep the quiet arpeggio distinct from its root and check both
      // the level during the note and the space between notes.
      assert.ok(amplitude > .0025 && amplitude < .016, `ear ${ear}, step ${step}, ${hz} Hz = ${amplitude}`);
      if (multiple > 1) {
        assert.ok(tone(step, hz, 10080, 1920) < .45 * amplitude);
        const base = tone(step, root, 2400, 4800);
        assert.ok(base > .003 && amplitude > .45 * base);
      }
    }
  }
});

/** Play `seconds` of one repeated reading and return the last `keep` seconds, left ear. */
async function play(make: () => Float32Array, seconds: number, keep: number): Promise<Float32Array> {
  const machine = await synth();
  const scene = new Scene(dice());
  const out = new Float32Array(keep * 48000);
  const l = new Float32Array(128), r = new Float32Array(128);
  const total = seconds * 48000;
  let next = 0;
  for (let n = 0; n + 128 <= total; n += 128) {
    if (n >= next) {
      machine.port.onmessage({ data: scene.hear(make(), look, n / 48000, 0.05) });
      next += 2400;
    }
    machine.process(null, [[l, r]]);
    const at = n - (total - out.length);
    if (at >= 0 && at + 128 <= out.length) out.set(l, at);
  }
  return out;
}

test('the synth is audible, bounded, and has no whistle in it', async () => {
  for (const signal of [0, 1.67, 3.3, 4.2]) {
    const x = await play(() => reading(signal), 7, 4);
    let power = 0, peak = 0;
    for (const v of x) { assert.ok(Number.isFinite(v)); power += v * v / x.length; peak = Math.max(peak, Math.abs(v)); }
    assert.ok(Math.sqrt(power) > .0025 && Math.sqrt(power) < .012, `hue ${signal}: rms ${Math.sqrt(power)}`);
    assert.ok(peak <= 0.81, `hue ${signal}: peak ${peak}`);
    const worst = whistle(x);
    assert.ok(worst < 2.5, `hue ${signal}: a tone stands ${worst.toFixed(1)}x above its neighbours`);
    // And the check can hear one: the same sound with a faint 3.2 kHz line in it.
    const spoiled = x.map((v, i) => v + 0.004 * Math.sin((2 * Math.PI * 3200 * i) / 48000));
    assert.ok(whistle(spoiled) > 2.5, `hue ${signal}: a planted whistle reads ${whistle(spoiled).toFixed(1)}`);
  }
});

/**
 * How far the strongest steady line between 2.7 and 6 kHz stands above the
 * sound around it, as a ratio of amplitudes. Averaged over overlapping windows:
 * noise evens out, and a tone does not.
 */
function whistle(x: Float32Array): number {
  const N = 4096;
  const power = new Float64Array(N / 2);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let at = 0; at + N <= x.length; at += N / 2) {
    for (let i = 0; i < N; i++) { re[i] = x[at + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < N / 2; k++) power[k]! += re[k]! ** 2 + im[k]! ** 2;
  }
  let worst = 0;
  const bin = 48000 / N;
  for (let k = Math.ceil(2700 / bin); k < 6000 / bin; k++) {
    const around = [...power.slice(k - 16, k - 3), ...power.slice(k + 4, k + 17)].sort((a, b) => a - b);
    worst = Math.max(worst, Math.sqrt(power[k]! / (around[13]! + 1e-12)));
  }
  return worst;
}

/** In place, radix two. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const c = Math.cos((2 * Math.PI * k) / size), s = -Math.sin((2 * Math.PI * k) / size);
      for (let i = k; i < n; i += size) {
        const r = re[i + half]! * c - im[i + half]! * s, m = re[i + half]! * s + im[i + half]! * c;
        re[i + half] = re[i]! - r; im[i + half] = im[i]! - m;
        re[i]! += r; im[i]! += m;
      }
    }
  }
}

test('it ebbs to nothing when the readings stop, and when switched off', async () => {
  const machine = await synth();
  const scene = new Scene(dice());
  const l = new Float32Array(128), r = new Float32Array(128);
  const run = (seconds: number, feed: boolean): number => {
    let peak = 0;
    for (let n = 0; n < seconds * 375; n++) {
      if (feed && n % 19 === 0) machine.port.onmessage({ data: scene.hear(reading(1), look, n / 375, 0.05) });
      machine.process(null, [[l, r]]);
      if (n > seconds * 375 - 40) for (const v of l) peak = Math.max(peak, Math.abs(v));
    }
    return peak;
  };
  const playing = run(3, true);
  assert.ok(playing > .001 && playing < .01, `quiet scene peak ${playing}`);
  assert.ok(run(6, false) < playing * 0.1);
  machine.port.onmessage({ data: { on: false } });
  assert.ok(run(3, true) < 1e-4);
});
