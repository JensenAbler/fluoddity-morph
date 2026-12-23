import assert from 'node:assert/strict';
import { test } from 'node:test';

interface Synth {
  port: { onmessage(event: { data: unknown }): void };
  process(inputs: unknown, outputs: Float32Array[][]): boolean;
}

let instance = 0;
async function render(rate: number, loaded = true) {
  const g = globalThis as Record<string, unknown>;
  g['sampleRate'] = rate;
  g['AudioWorkletProcessor'] = class { port = {}; };
  let made: (new () => Synth) | null = null;
  g['registerProcessor'] = (_: string, c: new () => Synth) => { made = c; };
  await import(new URL(`./processor.js?nature=${instance++}`, import.meta.url).href);
  const machine = new made!();
  // Fixed stereo PCM fixtures isolate phrase playback from MP3 codecs.
  // The browser test separately exercises the real recordings and decoder.
  if (loaded) for (let slot = 0; slot < 8; slot++) {
    const freq = [3100, 600, 240, 870][slot >> 1]!;
    const pcm = Float32Array.from({ length: 4 * rate }, (_, i) => .13 * Math.sin(i * freq * Math.PI * 2 / rate));
    machine.port.onmessage({ data: { slot, left: pcm, right: pcm } });
  }
  const left = new Float32Array(128), right = new Float32Array(128);
  const wave = new Float32Array(512);
  const lead = { hz: 110, cutoff: 800, level: 0, wave };
  const message = {
    lead, modulation: new Float32Array(3), bodyHz: 58, voices: new Float32Array(32),
    bands: new Float32Array(27), stripes: new Float32Array(384), scan: new Float32Array(6),
    motion: 0, cold: 0, events: [], fresh: 0,
  };

  // Silent neural and lead voices isolate each material at the final output.
  // A null control simulates lost readings. Undefined is an older sender.
  const play = (seconds: number, nature?: Float32Array | null, tone = false, hold = 0, ascent = 0, hz = 110,
    fieldLevel = 1, shape = 0, held = hold > 0) => {
    lead.hz = hz;
    if (tone) {
      lead.level = fieldLevel;
      for (let i = 0; i < wave.length; i++) {
        const phase = 2 * Math.PI * i / 256;
        wave[i] = shape ? .4 * Math.cos(2 * phase) + .6 * Math.sin(5 * phase) : Math.cos(phase);
      }
    }
    const blocks = Math.ceil(rate * seconds / 128);
    let l = 0, r = 0, diff = 0, prev = 0, peak = 0, samples = 0;
    for (let b = 0; b < blocks; b++) {
      if (nature !== null && b % 17 === 0) {
        machine.port.onmessage({ data: { ...message, nature } });
        machine.port.onmessage({ data: { held, hold, ascent } });
      }
      machine.process(null, [[left, right]]);
      for (let k = 0; k < left.length; k++) {
        const x = left[k]!, y = right[k]!;
        peak = Math.max(peak, Math.abs(x), Math.abs(y));
        if (b >= blocks / 2) {
          l += x * x; r += y * y; diff += (x - prev) ** 2; samples++;
        }
        prev = x;
      }
    }
    assert.ok(peak <= .801, `invalid output peak ${peak}`);
    const { leadHz, shepard } = machine as unknown as {
      leadHz: number; shepard: { amount: number; step: Float64Array; weight: Float64Array };
    };
    return {
      rms: Math.sqrt((l + r) / (2 * samples)), rightShare: r / (l + r), brightness: diff / l, hz: leadHz,
      ascent: shepard.amount, partials: Array.from(shepard.step, x => x * rate), weights: Array.from(shepard.weight),
    };
  };
  return Object.assign(play, {
    send: (data: unknown) => machine.port.onmessage({ data }),
    field: () => machine.port.onmessage({ data: message }),
  });
}

test('each material reaches the stereo output and the cascade subsides without readings', async () => {
  const results = [];
  for (let voice = 0; voice < 4; voice++) {
    const play = await render(48000);
    const controls = new Float32Array([0, 0, 0, 0, .9, .8, 1]);
    controls[voice] = 1;
    const result = play(2.6, controls);
    assert.ok(result.rms > .0004 && result.rms < .004, `material ${voice} has RMS ${result.rms}`);
    assert.ok(result.rightShare > .56, `material ${voice} pans right with the field`);
    results.push(result);
  }
  assert.ok(results[0]!.brightness > 2 * results[2]!.brightness, 'seeds are brighter than bubbles');
  const play = await render(44100);
  const cascade = play(2, new Float32Array([1, 1, 1, 1, -.9, 1, 1]));
  assert.ok(cascade.rms > .001 && cascade.rms < .008 && cascade.rightShare < .44);
  assert.ok(play(4, null).rms < cascade.rms * .03, 'stale readings must not keep triggering sounds');
});

test('visible motion controls the unheld mix even after the leveller settles', async () => {
  const play = await render(48000);
  const controls = new Float32Array([0, 0, .64, 0, 0, 0, 1]);
  const moving = play(3, controls, true).rms;
  controls[6] = 0;
  const still = play(4, controls).rms;
  assert.ok(moving > .003 && moving < .012 && still > 0 && still < moving * .14);
  controls[6] = .5;
  // Match the phase of the sample and the leveller across motion levels.
  const medium = (await render(48000))(3, controls, true).rms;
  assert.ok(medium > 3 * still && medium < moving * .8, [moving, medium, still].join());
  assert.ok(play(4).rms < medium * .08, 'the lead recedes after the accompaniment stops');
});

test('more interactions bring the recorded marble run forward at the same motion', async () => {
  const controls = new Float32Array([0, 0, 0, 1, 0, .7, 1, 0]);
  const roll = (await render(48000))(2.6, controls);
  controls[7] = 1;
  const clatter = (await render(48000))(2.6, controls);
  assert.ok(clatter.rms > 1.2 * roll.rms);
});

test('missing recordings add no imitation sounds and a hold lifts only the live lead', async () => {
  const play = await render(48000, false);
  const c = new Float32Array([1, 1, 1, 1, 0, 1, 1, 1]);
  assert.ok(play(1, c).rms < .002);
  assert.ok(play(1, c, true).rms < .005, 'a lead cannot keep playing alone');
  assert.ok(Math.abs(play(1, c, true).hz - 110) < .1);
  assert.ok(Math.abs(play(1, c, true, 1).hz - 165) < .1);
  assert.ok(Math.abs(play(1, c, true).hz - 110) < .1);
});

test('holding keeps a high note across root changes and glides to the new root on release', async () => {
  const play = await render(48000, false);
  const c = new Float32Array([0, 0, 0, 0, 0, 1, 1, 1]);
  assert.ok(Math.abs(play(1, c, true, 1, 0, 180).hz - 270) < .1);
  const low = play(2, c, true, 1, 1, 65);
  assert.ok(Math.abs(low.hz - 270) < .1);
  assert.ok(low.rms > .055 && low.rms < .085, 'the held tone stays present in a quiet scene');
  const half = play(1, c, true, .5, .5, 65);
  assert.ok(Math.abs(half.hz - Math.sqrt(65 * 270)) < .1);
  const released = play(1, c, true, 0, 0, 65);
  assert.ok(Math.abs(released.hz - 65) < .1 && released.ascent === 0);
});

test('Shepard octaves keep rising through a wrap and fade on stale input', async () => {
  const play = await render(44100);
  const c = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  const a = play(1, c, true, 1, 1);
  const b = play(2, c, true, 1, 1);
  const d = play(2, c, true, 1, 1);
  for (const x of [a, b, d]) {
    assert.ok(x.ascent > .99);
    assert.ok(Math.abs(x.weights.reduce((s, w) => s + w * w, 0) - 1.5) < .001);
    assert.ok(x.partials.every(hz => hz >= 85 && hz < 1360));
  }
  let wraps = 0;
  for (let i = 0; i < 4; i++) {
    const ratio = d.partials[i]! / a.partials[i]!;
    if (ratio < 1) wraps++;
    assert.ok(Math.abs((ratio < 1 ? 16 * ratio : ratio) - 2) < .005);
  }
  assert.equal(wraps, 1);
  const tail = play(3, null);
  assert.ok(tail.ascent === 0 && tail.rms < .002);
});

test('first touch waits for a clip, pans without sensor messages and never replays a backlog', async () => {
  const play = await render(48000, false);
  play.send({ tap: 0 });
  play.send({ tap: 1 });
  assert.ok(play(.15, null).rms < .0001);
  const pcm = Float32Array.from({ length: 48000 * 3 }, (_, i) => .15 * Math.sin(i * .038));
  play.send({ slot: 4, left: pcm, right: pcm });
  const first = play(.35, null);
  assert.ok(first.rms > .025 && first.rightShare > .95);
  assert.ok(play(2.4, null).rms < .0001);
  play.send({ tap: 0 });
  const next = play(.3, null);
  assert.ok(next.rms > .025 && next.rightShare < .05);
  play.send({ on: false });
  play.send({ tap: 1 });
  assert.ok(play(.18, null).rms < .0001);
  play.send({ on: true });
  assert.ok(play(.25, null).rms < .0001);
});

test('muting clears a pending gesture and rapid taps stay within the shared limiter', async () => {
  const play = await render(44100, false);
  play.send({ tap: .5 });
  play.send({ on: false });
  play.send({ on: true });
  const pcm = Float32Array.from({ length: 44100 * 3 }, (_, i) => 2 * Math.sin(i * .043));
  play.send({ slot: 6, left: pcm, right: pcm });
  assert.ok(play(.25, null).rms < .0001);
  for (let i = 0; i < 12; i++) {
    play.send({ tap: (i % 2) });
    assert.ok(play(.03, null).rms > .05);
  }
  assert.ok(play(3, null).rms < .0001);
});

test('the same field gives SynthEvolve much more room on a hold than at rest', async () => {
  const active = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  const idle = (await render(48000))(2.6, active, true).rms;
  const held = (await render(48000))(2.6, active, true, 1).rms;
  assert.ok(idle > .002 && idle < .016 && held > 5 * idle, [idle, held].join());
});

test('a hold sustains the same level through dark scenes, shape changes and the Shepard rise', async () => {
  const play = await render(48000);
  const dark = new Float32Array(8);
  const bright = new Float32Array([1, 1, 1, 1, 0, 1, 1, 1]);
  assert.ok(play(.5, dark, true, 0, 0, 110, 0).rms < .001);
  const levels = [
    play(.5, dark, true, .01, 0, 85, 0).rms,
    play(.8, bright, true, .5, 0, 130).rms,
    play(1, dark, true, 1, 0, 130, 0, 1).rms,
    play(1, bright, true, 1, 1, 160).rms,
    play(1, dark, true, 1, 1, 95, 0, 1).rms,
  ];
  for (const rms of levels) assert.ok(rms > .059 && rms < .081, levels.join());
  const releasing = play(.26, dark, true, .95, .95, 95, 0, 1, false).rms;
  assert.ok(releasing > .01 && releasing < .05);
  assert.ok(play(2, dark, true, 0, 0, 95, 0).rms < .001);
});

test('muting silences the held synth even if the field keeps sending controls', async () => {
  const play = await render(44100, false);
  const dark = new Float32Array(8);
  assert.ok(play(.65, dark, true, .3, 0, 85, 0).rms > .05);
  play.send({ on: false });
  assert.ok(play(.8, dark, true, .5, 0, 85, 0).rms < .001);
});

test('a held note fades if the simulation stops sending both controls and readings', async () => {
  const play = await render(48000);
  assert.ok(play(.75, new Float32Array(8), true, 1, 1).rms > .055);
  assert.ok(play(2.4, null).rms < .001);
});

test('gesture heartbeats sustain the climb through lost readings and late field packets', async () => {
  const play = await render(48000);
  play(.4, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), true);
  for (let i = 0; i < 20; ++i) {
    play.send({ held: true, hold: 1, ascent: 1 });
    if (i === 10) play.field();
    const note = play(.15, null);
    if (i > 5) {
      assert.ok(note.rms > .05 && note.rms < .09, String(note.rms));
      assert.ok(note.ascent > .99 && Math.abs(note.hz - 165) < .1);
    }
  }
  play.send({ held: false, hold: .5, ascent: .5 });
  play.field();
  const release = play(.6, null);
  assert.ok(Math.abs(release.hz - Math.sqrt(110 * 165)) < .2);
  assert.ok(release.rms < .03);
  play.send({ held: false, hold: 0, ascent: 0 });
  assert.ok(play(1.2, null).rms < .001);
});

test('a press before the first reading is audible and stale controls expire even with fresh field data', async () => {
  const play = await render(44100, false);
  play.send({ held: true, hold: .25, ascent: 0 });
  assert.ok(play(.45, null).rms > .05);
  play(.2, new Float32Array(8), true, 1, 1);
  for (let i = 0; i < 12; ++i) {
    play.field();
    const note = play(.15, null);
    if (i > 9) assert.ok(note.rms < .001);
  }
});
