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
  return (seconds: number, nature?: Float32Array | null, tone = false, hold = 0) => {
    if (tone) {
      lead.level = 1;
      for (let i = 0; i < wave.length; i++) wave[i] = Math.cos(2 * Math.PI * i / 256);
    }
    const blocks = Math.ceil(rate * seconds / 128);
    let l = 0, r = 0, diff = 0, prev = 0, peak = 0, samples = 0;
    for (let b = 0; b < blocks; b++) {
      if (nature !== null && b % 17 === 0) machine.port.onmessage({ data: { ...message, nature, hold } });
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
    return { rms: Math.sqrt((l + r) / (2 * samples)), rightShare: r / (l + r), brightness: diff / l, hz: (machine as unknown as { leadHz: number }).leadHz };
  };
}

test('each material reaches the stereo output and the cascade subsides without readings', async () => {
  const results = [];
  for (let voice = 0; voice < 4; voice++) {
    const play = await render(48000);
    const controls = new Float32Array([0, 0, 0, 0, .9, .8, 1]);
    controls[voice] = 1;
    const result = play(2.6, controls);
    assert.ok(result.rms > .008, `material ${voice} has RMS ${result.rms}`);
    assert.ok(result.rightShare > .56, `material ${voice} pans right with the field`);
    results.push(result);
  }
  assert.ok(results[0]!.brightness > 2 * results[2]!.brightness, 'seeds are brighter than bubbles');
  const play = await render(44100);
  const cascade = play(2, new Float32Array([1, 1, 1, 1, -.9, 1, 1]));
  assert.ok(cascade.rms > .02 && cascade.rightShare < .44);
  assert.ok(play(4, null).rms < cascade.rms * .03, 'stale readings must not keep triggering sounds');
});

test('visible motion controls the whole mix even after the leveller settles', async () => {
  const play = await render(48000);
  const controls = new Float32Array([0, 0, .64, 0, 0, 0, 1]);
  const moving = play(3, controls, true).rms;
  controls[6] = 0;
  const still = play(4, controls).rms;
  assert.ok(moving > .03 && still > 0 && still < moving * .14);
  controls[6] = .5;
  const medium = play(2, controls).rms;
  assert.ok(medium > 3 * still && medium < moving * .8);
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
