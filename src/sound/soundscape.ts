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
import processorUrl from './processor.js?url';
import { loadRecordings } from './recordings.ts';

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
  private starting = false;
  private heardAt = 0;
  private gestureAt = 0;
  private held = false;
  private hold = 0;
  private ascent = 0;
  private pendingTap: number | null = null;
  private stepRate = 0;
  private arrivals = -1;
  private armed = false;
  private readonly watchers = new Set<(on: boolean) => void>();

  constructor(device: GPUDevice) {
    this.device = device;
    document.addEventListener('visibilitychange', () => {
      // Nothing is simulated in a hidden tab, so there is nothing to hear.
      if (this.context === null) return;
      if (document.hidden) void this.context.suspend();
      else if (this.wanted) void this.context.resume().catch(() => {});
    });
  }

  get on(): boolean { return this.wanted; }

  onChange(watcher: (on: boolean) => void): void {
    this.watchers.add(watcher);
    watcher(this.wanted);
  }

  /** Only accepted canvas taps. A first tap can arrive before addModule resolves. */
  tap(x: number): void {
    if (!this.wanted || document.hidden) return;
    if (this.node) this.node.port.postMessage({ tap: x });
    else this.pendingTap = x;
  }

  /** From a tap or a key press, always: that is what lets the audio start. */
  toggle(): void { this.set(!this.wanted); }

  set(on: boolean): void {
    if (on === this.wanted) return;
    if (!on) this.disarm();
    this.wanted = on;
    try { localStorage.setItem(STORAGE_KEY, on ? '1' : '0'); } catch { /* private window */ }
    if (on) void this.start();
    else {
      this.pendingTap = null;
      this.node?.port.postMessage({ on: false });
      // After the fade, stop the clock: a suspended context uses no battery.
      setTimeout(() => { if (!this.wanted) void this.context?.suspend(); }, 900);
    }
    for (const watcher of this.watchers) watcher(on);
  }

  /** Begin on the first gesture, if this visit wants sound. `?sound=0` refuses. */
  arm(param: string | null): void {
    let remembered: string | null = null;
    try { remembered = localStorage.getItem(STORAGE_KEY); } catch { /* private window */ }
    const wants = param === null ? remembered === '1' : param !== '0';
    if (wants) this.listenForGesture();
  }

  /** Browsers differ on which event unlocks audio, so try each until one does. */
  private listenForGesture(): void {
    if (this.armed) return;
    this.armed = true;
    for (const kind of GESTURES) window.addEventListener(kind, this.first, { capture: true, passive: true });
  }

  private readonly first = (e: Event): void => {
    // The sound button's own tap must toggle, not be turned on and then off.
    if (e.target instanceof Element && e.target.closest('[data-sound-toggle]') !== null) return;
    if (e instanceof KeyboardEvent && (e.key === 'Escape' || e.code === 'KeyU')) return;
    if (this.wanted) void this.context?.resume().catch(() => {});
    else this.set(true);
  };

  private disarm(): void {
    if (!this.armed) return;
    this.armed = false;
    for (const kind of GESTURES) window.removeEventListener(kind, this.first, true);
  }

  private async start(): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try {
      if (this.context === null) {
        // Play through an iPhone's silent switch, as a video does (Safari 17+).
        const session = (navigator as { audioSession?: { type: string } }).audioSession;
        if (session !== undefined) session.type = 'playback';
        const context = new AudioContext({ latencyHint: 'interactive' });
        context.addEventListener('statechange', () => {
          if (context.state === 'running') this.disarm();
        });
        this.context = context;
      }
      // Asked for inside the gesture, before anything is awaited, and NOT waited
      // for: refused, it stays pending until a gesture the browser does accept.
      void this.context.resume().catch(() => {});
      if (this.context.state !== 'running') this.listenForGesture();
      if (this.node === null) {
        await this.context.audioWorklet.addModule(processorUrl);
        this.node = new AudioWorkletNode(this.context, 'fluoddity-soundscape', {
          numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
        });
        this.node.connect(this.context.destination);
        void loadRecordings(this.context, this.node.port);
      }
      this.probe ??= new SoundProbe(this.device);
      this.scene = new Scene();
      this.heardAt = 0;
      this.held = false;
      this.hold = this.ascent = this.gestureAt = 0;
      this.node.port.postMessage({ on: this.wanted });
      if (this.pendingTap !== null) this.tap(this.pendingTap);
    } catch (err: unknown) {
      console.warn(`The soundscape could not start: ${String(err)}`);
      this.wanted = false;
      for (const watcher of this.watchers) watcher(false);
    } finally {
      this.pendingTap = null;
      this.starting = false;
    }
  }

  /** Once per rendered frame, after its submit. Does nothing while off. */
  observe(frame: Heard): void {
    if (!this.wanted || this.node === null || this.probe === null) return;
    if (frame.dt > 0) this.stepRate += (frame.steps / Math.max(frame.dt, 1 / 240) - this.stepRate) * 0.1;
    const now = performance.now();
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
    this.probe.observe(frame.system, frame.wraps, now, (reading) => {
      if (!this.wanted || this.node === null) return;
      // Use the time at which the positions were sampled. Readback latency
      // can vary independently of the speed on screen.
      const at = now / 1000;
      const dt = this.heardAt > 0 ? Math.min(0.5, at - this.heardAt) : 0.05;
      this.heardAt = at;
      const sound = this.scene.hear(reading, look, at, dt);
      this.node.port.postMessage(sound, [sound.waves.buffer, sound.stripes.buffer, sound.lead.wave.buffer]);
    });
  }
}
