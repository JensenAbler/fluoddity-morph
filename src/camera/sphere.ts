import { SphereDepth } from './depth.ts';

export type Surface = 'sphere' | 'native' | 'torus';

/** Session-only surface mode. The flat camera and saved settings stay intact. */
export class SphereOrbit {
  enabled = false;
  surface: Surface = 'sphere';

  readonly depth = new SphereDepth();
  get dots(): boolean { return this.enabled && this.surface === 'sphere'; }
  /** Only the explicitly selected native surface changes the simulation. */
  get spherical(): boolean { return this.enabled && this.surface === 'native'; }
  get toroidal(): boolean { return this.enabled && this.surface === 'torus'; }

  toggle(surface: Surface): void {
    if (this.surface !== surface) {
      this.surface = surface;
      this.reset();
      this.enabled = true;
    } else {
      this.enabled = !this.enabled;
    }
  }
  yaw = 0;
  pitch = 0.18;
  zoom = 1;
  spinning = true;
  held = false;

  reset(): void {
    this.yaw = 0;
    this.pitch = this.surface === 'torus' ? -0.88 : 0.18;
    this.zoom = 1;
    this.spinning = true;
  }

  advance(dt: number): void {
    if (this.enabled && this.spinning && !this.held && dt > 0) {
      this.yaw = (this.yaw + dt * Math.PI / 26) % (2 * Math.PI);
    }
  }

  turn(dx: number, dy: number): void {
    this.spinning = false;
    this.yaw = (this.yaw + dx) % (2 * Math.PI);
    this.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.pitch + dy));
  }

  magnify(factor: number): void {
    if (Number.isFinite(factor) && factor > 0) {
      this.zoom = Math.max(0.35, Math.min(6, this.zoom * factor));
    }
  }
}

/** Radius as a fraction of the shorter half-axis of the viewport. */
export const GLOBE_RADIUS = 0.89;
