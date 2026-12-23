/**
 * The live soundscape: owns the audio context, the probe and the listener, and
 * hands one to the next. See `scene.ts` for what is heard and `brain.ts` for why
 * a creature has a voice at all.
 *
 * OFF UNTIL ASKED. A page that starts making noise is rude, and browsers refuse
 * it anyway: audio may only begin inside a tap or a key press. `arm()` waits for
 * the first one, for a visit that arrived with `?sound` or left it on last time.
 *
 * WHILE OFF IT COSTS NOTHING. No probe, no context, not even the synth's file is
 * fetched until the first time it is switched on.
 */

import type { ParticleSystem } from '../particleSystem/particleSystem.ts';
import type { SphereOrbit } from '../camera/sphere.ts';
import { Scene, type Look } from './scene.ts';
import { projectFlat, projectGlobe } from './place.ts';
import { SoundProbe } from './soundProbe.ts';
import { loadRecordings } from './recordings.ts';

const processorUrl = new URL('./processor.js', import.meta.url).href;
const STALL_MS = 2200;
export type SoundStatus = 'off' | 'starting' | 'playing' | 'waiting' | 'retry';
type Watcher = (on: boolean, status: SoundStatus) => void;
export interface SoundEvent { status: SoundStatus; reason: string; context: string; standalone?: boolean; error?: string }

const STORAGE_KEY = 'fluoddity-morph-sound';
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

/** What the Orchestrator knows about the frame it just submitted. */
export interface Heard {
  readonly system: ParticleSystem;
  readonly orbit: SphereOrbit;
  readonly pan: readonly [number, number];
  readonly zoom: number;
  readonly wraps: boolean;
  readonly sensitivity: number;
  readonly offset: number;
  readonly byCohort: number;
  /** Physics steps this frame, and seconds it lasted: step velocity to speed. */
  readonly steps: number;
  readonly dt: number;
  readonly arrivals: number;
  readonly transition: number;
  readonly held: boolean;
  readonly hold: number;
  readonly ascent?: number;
  readonly glow?: number | undefined;
  readonly cohorts: number;
}

export class Soundscape {
  private readonly device: GPUDevice;
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private probe: SoundProbe | null = null;
  private scene = new Scene();
  private wanted = false;
  private status: SoundStatus = 'off';
  private lastRender = 0;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private recovering = false;
  private probeRetries = 0;
  private heardAt = 0;
  private gestureAt = 0;
  private held = false;
  private hold = 0;
  private ascent = 0;
  private pendingTap: number | null = null;
  private stepRate = 0;
  private arrivals = -1;
  private armed = false;
  private readonly watchers = new Set<Watcher>();
  private readonly report: (event: SoundEvent) => void;

  constructor(device: GPUDevice, report: (event: SoundEvent) => void = () => {}) {
    this.device = device;
    this.report = report;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.hide();
      else this.foreground();
    });
    window.addEventListener('pagehide', () => this.hide());
    window.addEventListener('pageshow', e => { if (e.persisted) this.foreground(); });
  }

  /** Used by the renderer to know when to provide the scene. */
  get on(): boolean { return this.wanted; }

  onChange(watcher: Watcher): void {
    this.watchers.add(watcher);
    watcher(this.status === 'playing', this.status);
  }

  private show(status: SoundStatus, reason: string, error?: unknown): void {
    if (this.status === status) return;
    this.status = status;
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
      || window.matchMedia?.('(display-mode: standalone)').matches === true;
    this.report({ status, reason, context: this.context?.state ?? 'none', standalone,
      ...(error instanceof DOMException ? { error: error.name } : {}) });
    for (const watcher of this.watchers) watcher(status === 'playing', status);
  }

  /** Only accepted canvas taps. A first tap can arrive before addModule resolves. */
  tap(x: number): void {
    if (!this.wanted || document.hidden) return;
    if (this.node) this.node.port.postMessage({ tap: x });
    else this.pendingTap = x;
  }

  /** A crossed-out speaker means retry, even if sound was already requested. */
  toggle(enableOnly = false): void {
    const playing = this.status === 'playing' && this.context?.state === 'running'
      && performance.now() - this.lastRender < STALL_MS;
    this.set(enableOnly || !playing);
  }

  set(on: boolean): void {
    if (on && this.status === 'playing' && this.context?.state === 'running'
        && performance.now() - this.lastRender < STALL_MS) return;
    // Until the first render, the button still means "on". Keep the module,
    // queued tap and timeout intact, even if the previous resume never settled.
    const c = this.context;
    if (on && this.wanted && c && c.state !== 'closed'
        && (this.status === 'starting' || this.status === 'waiting')) {
      if (c.state !== 'running') this.unlock(c);
      return;
    }
    this.wanted = on;
    try { localStorage.setItem(STORAGE_KEY, on ? '1' : '0'); } catch { /* private window */ }
    if (this.suspendTimer !== null) clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
    if (on) {
      this.retire();
      this.start();
    } else {
      this.disarm();
      this.cancelWatch();
      this.pendingTap = null;
      this.node?.port.postMessage({ on: false });
      this.show('off', 'mute');
      // Keep the original fade, but never reuse a possibly wedged output
      // on a quick off/on. A slow module load has nothing to fade.
      if (!this.node) this.retire();
      else this.suspendTimer = setTimeout(() => { if (!this.wanted) this.retire(); }, 900);
    }
  }

  /** Begin on the first gesture, if this visit wants sound. `?sound=0` refuses. */
  arm(param: string | null): void {
    let remembered: string | null = null;
    try { remembered = localStorage.getItem(STORAGE_KEY); } catch { /* private window */ }
    if (param === null ? remembered === '1' : param !== '0') this.listenForGesture();
  }

  private listenForGesture(): void {
    if (this.armed) return;
    this.armed = true;
    for (const kind of GESTURES) window.addEventListener(kind, this.first, { capture: true, passive: true });
  }

  private readonly first = (e: Event): void => {
    if (!this.armed || document.hidden || (e.target instanceof Element && e.target.closest('[data-sound-toggle], [data-audio-help]'))) return;
    if (e instanceof KeyboardEvent && (e.key === 'Escape' || e.code === 'KeyU')) return;
    // A touchscreen press can precede browser activation. Wait for release.
    if (e.type === 'pointerdown' && (e as PointerEvent).pointerType === 'touch') return;
    if (!this.wanted) this.set(true);
    else if (this.context && this.context.state !== 'running') this.resume(this.context);
  };

  private disarm(): void {
    if (!this.armed) return;
    this.armed = false;
    for (const kind of GESTURES) window.removeEventListener(kind, this.first, { capture: true });
  }

  private cancelWatch(): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
  }

  private retire(): void {
    this.cancelWatch();
    const context = this.context;
    this.context = null;
    if (this.node) {
      this.node.port.onmessage = null;
      this.node.disconnect();
      this.node.port.close();
      this.node = null;
    }
    this.probe?.dispose();
    this.probe = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }

  private failed(reason: string): void {
    if (!this.wanted) return;
    this.disarm();
    this.pendingTap = null;
    this.show('retry', reason);
    this.wanted = false;
    this.retire();
  }

  private hide(): void {
    const c = this.context;
    if (!c || !this.wanted) return;
    this.cancelWatch();
    this.pendingTap = null;
    this.show('waiting', 'hidden');
    if (c.state !== 'closed') void c.suspend().catch(() => {});
  }

  private foreground(): void {
    if (!this.wanted || document.hidden || !this.context) return;
    if (this.context.state === 'closed') { this.failed('closed'); return; }
    this.show('starting', 'visible');
    this.listenForGesture();
    this.resume(this.context);
    this.watch(this.context);
  }

  private unlock(c: AudioContext): void {
    // Start a silent frame in the gesture itself, before waiting for the
    // worklet. WebKit can leave a resume-only request suspended on relaunch.
    this.resume(c);
    try {
      const source = c.createBufferSource();
      source.buffer = c.createBuffer(1, 1, c.sampleRate);
      source.connect(c.destination);
      source.onended = () => source.disconnect();
      source.start();
    } catch { /* optional, the normal worklet path is still available */ }
  }

  private resume(c: AudioContext): void {
    // Request inside the gesture, even while addModule or a previous resume
    // is pending. Neither promise is guaranteed to settle on interruption.
    void c.resume().catch((error: unknown) => {
      if (this.context === c && this.wanted && !document.hidden && c.state !== 'running') {
        this.show('waiting', 'resume-blocked', error);
        this.listenForGesture();
      }
    });
  }

  private stateChanged(c: AudioContext): void {
    if (this.context !== c || !this.wanted || document.hidden) return;
    if (c.state === 'closed') { this.failed('closed'); return; }
    if (c.state !== 'running') {
      this.show('waiting', String(c.state));
      this.listenForGesture();
    }
    if (this.watchdog === null) this.watch(c);
  }

  // A running AudioContext can still have a stopped render clock on iOS.
  // Check actual render callbacks, never the amplitude of a quiet creature.
  private watch(c: AudioContext): void {
    this.cancelWatch();
    this.watchdog = setTimeout(() => {
      if (this.context !== c || !this.wanted || document.hidden) return;
      if (!this.node) { this.failed('module-timeout'); return; }
      if (this.status === 'playing' && performance.now() - this.lastRender < STALL_MS) {
        this.watch(c);
        return;
      }
      if (this.recovering || c.state === 'closed') { this.failed('render-timeout'); return; }
      this.recovering = true;
      this.show('waiting', 'render-stalled');
      this.listenForGesture();
      if (c.state === 'running') {
        void c.suspend().then(() => {
          if (this.wanted && !document.hidden && this.context === c) this.resume(c);
        }).catch(() => { if (this.context === c) this.failed('suspend'); });
      } else this.resume(c);
      this.watch(c);
    }, this.node ? STALL_MS : 10000);
  }

  private start(): void {
    this.show('starting', 'enable');
    this.listenForGesture();
    this.recovering = false;
    this.probeRetries = 0;
    try {
      // Optional on iOS. A refused session change must not cancel Web Audio.
      const session = (navigator as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
    } catch { /* use the browser default */ }
    try {
      const c = new AudioContext({ latencyHint: 'interactive' });
      this.context = c;
      c.addEventListener('statechange', () => this.stateChanged(c));
      this.unlock(c);
      this.watch(c);
      void this.connect(c);
    } catch { this.failed('context'); }
  }

  private async connect(c: AudioContext): Promise<void> {
    try {
      await c.audioWorklet.addModule(processorUrl);
      if (this.context !== c || !this.wanted) return;
      const node = new AudioWorkletNode(c, 'fluoddity-soundscape', {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
      });
      this.node = node;
      node.addEventListener('processorerror', () => {
        if (this.node === node) this.failed('processor');
      });
      node.port.onmessage = e => {
        if (this.node !== node || !this.wanted || document.hidden || c.state !== 'running' || !e.data?.render) return;
        this.lastRender = performance.now();
        this.recovering = false;
        this.disarm();
        this.show('playing', 'render');
      };
      this.scene = new Scene();
      this.heardAt = this.gestureAt = this.hold = this.ascent = this.stepRate = 0;
      this.held = false;
      this.arrivals = -1;
      node.connect(c.destination);
      void loadRecordings(c, node.port);
      if (this.pendingTap !== null) this.tap(this.pendingTap);
      this.pendingTap = null;
      if (!document.hidden) this.watch(c);
    } catch {
      if (this.context === c) this.failed('module');
    }
  }

  /** Once per rendered frame, after its submit. Does nothing while off. */
  observe(frame: Heard): void {
    if (!this.wanted || !this.node || document.hidden || this.context?.state !== 'running') return;
    if (frame.dt > 0) this.stepRate += (frame.steps / Math.max(frame.dt, 1 / 240) - this.stepRate) * 0.1;
    const now = performance.now();
    if (this.probe?.failed || this.probe?.stalled(now)) {
      if (this.probeRetries >= 1) { this.failed('probe'); return; }
      this.probeRetries++;
      this.report({ status: this.status, reason: 'probe-retry', context: this.context.state });
      this.probe.dispose();
      this.probe = null;
      this.heardAt = 0;
      this.scene = new Scene();
    }
    try { this.probe ??= new SoundProbe(this.device); }
    catch { this.failed('probe-init'); return; }
    // Send gesture edges immediately, before the asynchronous GPU read.
    // A steady press keeps its own heartbeat even when the probe stalls.
    const { held, hold, ascent = 0 } = frame;
    const edge = held !== this.held || (hold === 0 && this.hold > 0);
    const changed = hold !== this.hold || ascent !== this.ascent;
    if (edge || ((held || hold > 0) && now - this.gestureAt >= (changed ? 1000 / 30 : 150))) {
      this.node.port.postMessage({ held, hold, ascent });
      this.gestureAt = now;
      this.held = held;
      this.hold = hold;
      this.ascent = ascent;
    }
    if (this.arrivals >= 0 && frame.arrivals !== this.arrivals) {
      const hits = this.scene.arrived(now / 1000);
      if (hits.length > 0) this.node.port.postMessage({ hits });
    }
    this.arrivals = frame.arrivals;
    const { orbit } = frame;
    // Copied now: the globe goes on turning while the reading is in flight.
    const project = orbit.enabled
      ? projectGlobe(orbit.yaw, orbit.pitch)
      : projectFlat(frame.pan, frame.zoom, frame.system.canvasSize);
    const look: Look = {
      sensitivity: frame.sensitivity, offset: frame.offset, byCohort: frame.byCohort, project,
      // The probe reports world-size-corrected step velocity; this makes it a speed.
      pace: this.stepRate, transition: frame.transition, glow: frame.glow,
      layout: frame.system.entityCount * 1000 + frame.cohorts,
      globe: orbit.enabled,
    };
    const probe = this.probe;
    probe.observe(frame.system, frame.wraps, now, (reading) => {
      if (this.probe !== probe || !this.wanted || !this.node || document.hidden) return;
      // Use the time at which the positions were sampled. Readback latency
      // can vary independently of the speed on screen.
      const at = now / 1000;
      const dt = this.heardAt > 0 ? Math.min(0.5, at - this.heardAt) : 0.05;
      try {
        const sound = this.scene.hear(reading, look, at, dt);
        this.node.port.postMessage(sound, [sound.waves.buffer, sound.stripes.buffer, sound.lead.wave.buffer]);
        if (!this.heardAt) this.report({ status: this.status, reason: 'field', context: this.context?.state ?? 'none' });
        this.heardAt = at;
        this.probeRetries = 0;
      } catch { this.failed('scene'); }
    });
  }
}
