import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Soundscape, type SoundEvent } from './soundscape.ts';
import { SoundProbe } from './soundProbe.ts';
import type { ParticleSystem } from '../particleSystem/particleSystem.ts';

const settle = () => new Promise<void>(done => setImmediate(done));

function environment(t: TestContext) {
  const win = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: false });
  const memory = new Map<string, string>();
  const state = { blocked: false, pending: false, denySession: false, fail: false, resumeCalls: 0, kicks: 0, hangs: false };
  const contexts: Context[] = [], nodes: Node[] = [];
  const modules: Array<() => void> = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  class Context extends EventTarget {
    state = 'suspended';
    destination = {};
    sampleRate = 48000;
    createBuffer() { return {}; }
    createBufferSource() { return { connect() {}, start() { state.kicks++; } }; }
    audioWorklet = { addModule: () => state.pending ? new Promise<void>(r => modules.push(r)) : Promise.resolve() };
    constructor() { super(); if (state.fail) throw Error('unavailable'); contexts.push(this); }
    change(s: string) { this.state = s; this.dispatchEvent(new Event('statechange')); }
    async resume() {
      state.resumeCalls++;
      if (state.hangs) return new Promise<void>(() => {});
      if (state.blocked) throw Error('no activation');
      this.change('running');
    }
    async suspend() { this.change('suspended'); }
    async close() { this.change('closed'); }
  }
  class Node extends EventTarget {
    port = { onmessage: null as null | ((e: unknown) => void), postMessage() {}, close() {} };
    constructor() { super(); nodes.push(this); }
    connect() {}
    disconnect() {}
    beat() { this.port.onmessage?.({ data: { render: true } }); }
  }
  function stub(key: string, value: unknown) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  stub('window', win);
  stub('document', doc);
  stub('Element', class {});
  stub('KeyboardEvent', class extends Event {});
  stub('localStorage', { setItem: (k: string, v: string) => memory.set(k, v), getItem: (k: string) => memory.get(k) });
  stub('navigator', { audioSession: { set type(_s: string) { if (state.denySession) throw Error('denied'); } } });
  stub('AudioContext', Context);
  stub('AudioWorkletNode', Node);
  stub('fetch', () => new Promise(() => {}));
  const log: SoundEvent[] = [], buttons: boolean[] = [];
  const sound = new Soundscape({} as GPUDevice, e => log.push(e));
  sound.onChange(on => buttons.push(on));
  const hide = (hidden: boolean) => { doc.hidden = hidden; doc.dispatchEvent(new Event('visibilitychange')); };
  return { state, win, contexts, nodes, modules, sound, log, buttons, hide, memory };
}

test('a blocked start can resume on the speaker without throwing away its worklet', async t => {
  const { state, sound, contexts, nodes, buttons, win } = environment(t);
  state.blocked = state.denySession = true;
  sound.toggle();
  await settle();
  assert.equal(buttons.includes(true), false);
  state.blocked = false;
  sound.toggle();
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0]?.state, 'running');
  assert.equal(state.kicks, 2);
  await settle();
  assert.equal(buttons.at(-1), false);
  nodes[0]!.beat();
  assert.equal(buttons.at(-1), true);
  contexts[0]!.change('interrupted');
  assert.equal(buttons.at(-1), false);
  win.dispatchEvent(new Event('touchend'));
  nodes[0]!.beat();
  assert.equal(buttons.at(-1), true);
  sound.toggle();
  win.dispatchEvent(new Event('click'));
  t.mock.timers.tick(901);
  assert.equal(contexts[0]!.state, 'closed');
  assert.equal(sound.on, false);
});

test('saved-on relaunch waits for touch release and repeated requests cannot cancel startup', async t => {
  const { state, sound, win, contexts, modules, nodes, memory, log } = environment(t);
  memory.set('fluoddity-morph-sound', '1');
  state.pending = state.hangs = true;
  sound.arm(null);
  win.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
  assert.equal(contexts.length, 0);
  win.dispatchEvent(new Event('pointerup'));
  assert.equal(state.resumeCalls, 1);
  state.hangs = false;
  sound.toggle(true);
  assert.equal(state.resumeCalls, 2);
  assert.equal(contexts[0]?.state, 'running');
  sound.toggle();
  assert.equal(modules.length, 1);
  modules[0]!();
  await settle();
  sound.toggle();
  assert.equal(log.at(-1)?.status, 'starting');
  nodes[0]!.beat();
  sound.toggle(true); // Compatibility click after the first render.
  assert.equal(log.at(-1)?.status, 'playing');
  assert.equal(memory.get('fluoddity-morph-sound'), '1');
  assert.equal(contexts.length, 1);
  sound.toggle();
  assert.equal(memory.get('fluoddity-morph-sound'), '0');
});

test('a permanently suspended relaunch times out even with repeated taps, then allows a clean retry', async t => {
  const { state, sound, contexts, nodes, buttons, log } = environment(t);
  state.hangs = true;
  sound.toggle();
  await settle();
  for (let i = 0; i < 6; i++) {
    t.mock.timers.tick(300);
    sound.toggle(true);
  }
  assert.equal(contexts.length, 1);
  t.mock.timers.tick(400); // First stall. Tapping must not restart the deadline.
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(400);
    sound.toggle(true);
  }
  assert.equal(contexts.length, 1);
  t.mock.timers.tick(200);
  assert.equal(log.at(-1)?.status, 'retry');
  assert.equal(buttons.includes(true), false);
  assert.equal(contexts[0]?.state, 'closed');
  state.hangs = false;
  sound.toggle();
  await settle();
  contexts[0]!.change('interrupted');
  nodes[0]!.beat();
  assert.equal(log.at(-1)?.status, 'starting');
  nodes[1]!.beat();
  assert.equal(log.at(-1)?.status, 'playing');
});

test('a gesture can resume during addModule and a stale load cannot replace a new node', async t => {
  const { state, sound, contexts, nodes, modules, buttons, win } = environment(t);
  state.pending = state.blocked = true;
  sound.arm('1');
  win.dispatchEvent(new Event('pointerdown'));
  state.blocked = false;
  win.dispatchEvent(new Event('touchend'));
  assert.equal(state.resumeCalls, 2);
  sound.set(false);
  state.pending = false;
  sound.toggle();
  await settle();
  modules[0]!();
  await settle();
  assert.equal(nodes.length, 1);
  nodes[0]!.beat();
  t.mock.timers.tick(901);
  assert.equal(contexts[1]!.state, 'running');
  assert.equal(buttons.at(-1), true);
});

test('mute, foreground, processor failure and a quick restart do not revive the old graph', async t => {
  const { sound, contexts, nodes, buttons, hide, win } = environment(t);
  sound.toggle();
  await settle();
  nodes[0]!.beat();
  hide(true);
  assert.equal(contexts[0]!.state, 'suspended');
  t.mock.timers.tick(15000);
  hide(false);
  nodes[0]!.beat();
  assert.equal(buttons.at(-1), true);
  sound.toggle();
  sound.toggle();
  await settle();
  nodes[1]!.beat();
  t.mock.timers.tick(950);
  assert.equal(contexts[0]!.state, 'closed');
  assert.equal(contexts[1]!.state, 'running');
  nodes[0]!.dispatchEvent(new Event('processorerror'));
  assert.equal(buttons.at(-1), true);
  nodes[1]!.dispatchEvent(new Event('processorerror'));
  assert.equal(buttons.at(-1), false);
  sound.toggle();
  await settle();
  nodes[2]!.beat();
  assert.equal(buttons.at(-1), true);
  sound.set(false);
  hide(true); hide(false);
  win.dispatchEvent(new Event('pointerdown'));
  assert.equal(sound.on, false);
});

test('missing render callbacks get one bounded recovery and a fresh context on retry', async t => {
  const { sound, state, contexts, nodes, log, buttons } = environment(t);
  state.fail = true;
  sound.toggle();
  assert.ok(buttons.every(on => !on));
  state.fail = false;
  sound.toggle();
  await settle();
  t.mock.timers.tick(2201);
  await settle();
  assert.equal(state.resumeCalls, 2);
  t.mock.timers.tick(2201);
  assert.equal(contexts[0]?.state, 'closed');
  assert.equal(log.at(-1)?.reason, 'render-timeout');
  sound.toggle();
  await settle();
  nodes[1]!.beat();
  assert.equal(buttons.at(-1), true);
});

test('a pending module times out without switching the next context off', async t => {
  const { sound, state, modules, nodes, log } = environment(t);
  state.pending = true;
  sound.toggle();
  t.mock.timers.tick(10001);
  assert.equal(log.at(-1)?.reason, 'module-timeout');
  state.pending = false;
  sound.toggle();
  modules[0]!();
  await settle();
  assert.equal(nodes.length, 1);
  nodes[0]!.beat();
  assert.equal(log.at(-1)?.status, 'playing');
});

test('a stalled GPU readback can be retired and a late compile failure cannot poison the fallback', async t => {
  for (const key of ['GPUBufferUsage', 'GPUMapMode']) {
    Object.defineProperty(globalThis, key, { value: {}, configurable: true });
    t.after(() => { Reflect.deleteProperty(globalThis, key); });
  }
  let cancel!: () => void, resolve!: () => void, reads = 0, freed = 0;
  const pipeline = { getBindGroupLayout() {} };
  const device = {
    createShaderModule() {}, createComputePipeline: () => pipeline,
    createComputePipelineAsync: () => new Promise((_r, reject) => { cancel = () => reject(Error()); }),
    createBuffer: () => ({ destroy() { freed++; }, mapAsync: () => new Promise<void>(r => { resolve = r; }) }),
    queue: { writeBuffer() {}, submit() {} }, createBindGroup() {},
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }),
      copyBufferToBuffer() {}, finish() {},
    }),
  };
  const system = { frameCount: 1, sqrtWorldSize: 1, entityBufferForSand() {}, configBufferForSound() {}, currentCanvasTexture() {} };
  const probe = new SoundProbe(device as unknown as GPUDevice);
  const now = performance.now() + 1800;
  probe.observe(system as unknown as ParticleSystem, true, now, () => { reads++; });
  cancel();
  await settle();
  assert.equal(probe.failed, false);
  assert.equal(probe.stalled(now + 4500), true);
  probe.dispose(); resolve();
  await settle();
  assert.equal(reads, 0);
  assert.equal(freed, 3);
});
