import type { InspectSnapshot } from '../particleSystem/inspection.ts';
import { ParticleSystem } from '../particleSystem/particleSystem.ts';
import type { Project } from '../project/project.ts';
import type { Letter } from './catalog.ts';
import type { GuidedPhysics } from './guided/physics.js';

// A temporary square world. The Studio keeps its normal resolution, user field,
// camera input and Glide preferences untouched. Both modes feed the normal
// particle camera, bloom, capture and presentation passes.
export class LetterPlayer {
  private device: GPUDevice;
  private notify: (message: string) => void;
  private world: Promise<ParticleSystem> | null = null;
  private target?: Letter;
  private loading = 0;
  private credit = 0;
  get fraction(): number { return this.credit; }
  private pendingUpload = false;
  private age = 0;
  private guided?: GuidedPhysics;
  private lastProbe?: { spherical: boolean; sample: InspectSnapshot & { guided: true } };
  private upload = new Float32Array(0);
  system: ParticleSystem | null = null;

  constructor(device: GPUDevice, notify: (message: string) => void) {
    this.device = device;
    this.notify = notify;
  }

  get entityCount(): number {
    return this.guided ? this.guided.p.length / 4 : 37500;
  }
  get frameCount(): number { return this.age; }
  get isGuided(): boolean { return !!this.guided; }

  guidedInspection(index: number): (InspectSnapshot & { guided: true }) | null {
    const g = this.guided;
    if (!g || !this.system || !this.age) return null;
    const spherical = this.system.spherical;
    const cached = this.lastProbe;
    if (cached && cached.spherical === spherical && cached.sample.index === index) return cached.sample;
    const decision = g.inspect(index, spherical);
    if (!decision) return null;
    const i = index * 8;
    const sample: InspectSnapshot & { guided: true } = {
      ...decision, size: this.upload[i+4]!, color: [this.upload[i+6]!, this.upload[i+7]!],
    };
    this.lastProbe = { spherical, sample };
    return sample;
  }

  select(project: Project): void {
    const letter = project.configs.length === 1 ? project.xenolex : undefined;
    if (!letter) {
      if (!this.target) return;
      this.loading++;
      this.target = undefined;
      this.guided = undefined;
      this.upload = new Float32Array(0);
      this.system = null;
      // Release temporary GPU resources even if the user left during compilation.
      const old = this.world;
      this.world = null;
      void old?.then(s => s.destroy(), () => {});
      return;
    }
    const same = this.target?.key === letter.key && this.target.mode === letter.mode;
    this.target = letter;
    if (same && this.system) {
      if (!this.guided) this.system.applyProject(project.configs, project.world);
      return;
    }
    const ticket = ++this.loading;
    const world = this.world ??= ParticleSystem.create({
      device: this.device, world: project.world, config: project.configs[0]!,
      canvasSize: [256, 256], entityCount: 37500, physicsSteps: 1,
    });
    const physics = letter.mode === 'Guided' ? import('./guided/physics.js') : null;
    void Promise.all([world, physics]).then(([system, module]) => {
      if (ticket !== this.loading) return;
      if (module) {
        if (this.guided) this.guided.setKey(letter.key);
        else this.guided = module.createPhysics(letter.key);
        if (this.upload.length !== this.guided.p.length * 2) {
          this.upload = new Float32Array(this.guided.p.length * 2);
        }
      } else {
        this.guided = undefined;
      }
      system.applyProject(project.configs, project.world);
      system.reset();
      this.system = system;
      this.lastProbe = undefined;
      this.age = this.credit = 0;
    }).catch((err: unknown) => {
      if (ticket !== this.loading) return;
      this.select({ ...project, xenolex: undefined });
      this.notify('Could not start Xenolex. Reload the save to retry. ' + String(err));
    });
  }

  reset(): void {
    this.lastProbe = undefined;
    this.guided?.reset();
    this.system?.reset();
    this.age = this.credit = 0;
  }

  // A Wild reset starts the original shaders at frame zero. No glyph data,
  // world-space forces, editing layers, or artificial loop enter their update.
  advance(encoder: GPUCommandEncoder, dt: number, paused: boolean, beforeStep?: () => void): void {
    const system = this.system;
    if (!system) return;
    const g = this.guided;
    if (!paused) this.credit += Math.max(0, Math.min(.08, dt)) * (g ? 60 : 30);
    const steps = Math.max(this.age === 0 ? 1 : 0, Math.floor(this.credit));
    if (steps < 1) return;
    this.credit = Math.max(0, this.credit - steps);
    beforeStep?.();
    this.age += steps;
    if (!g) {
      system.physicsSteps = steps;
      system.runFrame(encoder);
      return;
    }
    this.lastProbe = undefined;
    g.step(steps, system.spherical);
    // Entity layout in common.wgsl. The training grids use a downward Y axis.
    // Signal encodes velocity and a stable highlight for the Studio color wheel.
    const v = this.upload, p = g.p, tag = g.tag, ramp = g.ramp;
    const hue = ramp[3]! > 175 ? .045 : ramp[7]! < 220 ? .46 : .65;
    for (let i = 0, j = 0, k = 0; j < p.length; i++, j += 4, k += 8) {
      const vx = p[j+2]!, vy = p[j+3]!;
      v[k] = p[j]!;
      v[k+1] = -p[j+1]!;
      v[k+2] = vx;
      v[k+3] = -vy;
      v[k+4] = tag[i]! > .94 ? .015 : .009;
      v[k+5] = 0;
      v[k+6] = hue + .105 * (.8*vx+.6*vy) / (.001 + Math.hypot(vx,vy)) + (tag[i]! > .94 ? .24 : 0);
      v[k+7] = 0;
    }
    // During inspection the open encoder still has to display and snapshot
    // the old positions. queue.writeBuffer would otherwise overtake that copy.
    this.pendingUpload = true;
    if (!beforeStep) this.flushUpload();
  }

  flushUpload(): void {
    if (!this.pendingUpload || !this.system) return;
    this.device.queue.writeBuffer(this.system.entityBufferForRendering(), 0, this.upload);
    this.pendingUpload = false;
  }
}
