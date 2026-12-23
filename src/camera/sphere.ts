import { SphereDepth } from './depth.ts';

export type Surface = 'sphere' | 'torus';

const FRICTION = 1.6; // Per second. A flick loses half its speed in about 430 ms.
const MAX_SPEED = 5; // radians per second, including diagonal flicks

/** Session-only surface mode. The flat camera and saved settings stay intact. */
export class SphereOrbit {
  enabled = false;
  surface: Surface = 'sphere';

  readonly depth = new SphereDepth();
  /** Depth changes only how far a dot is drawn along its native surface normal. */
  get spherical(): boolean { return this.enabled && this.surface === 'sphere'; }
  get toroidal(): boolean { return this.enabled && this.surface === 'torus'; }

  toggle(surface: Surface): void {
    if (this.surface !== surface) {
      this.surface = surface;
      this.reset();
      this.enabled = true;
    } else {
      this.enabled = !this.enabled;
      if (!this.enabled && this.surface === 'sphere') this.stop();
    }
  }
  yaw = 0;
  pitch = 0.18;
  zoom = 1;
  spinning = false;
  held = false;
  private yawSpeed = 0;
  private pitchSpeed = 0;

  stop(): void {
    this.spinning = false;
    this.yawSpeed = this.pitchSpeed = 0;
  }

  flick(yaw: number, pitch: number): void {
    if (!this.spherical) return;
    this.stop();
    const speed = Math.hypot(yaw, pitch);
    if (!Number.isFinite(speed) || speed < .01) return;
    const scale = Math.min(1, MAX_SPEED / speed);
    this.yawSpeed = yaw * scale;
    this.pitchSpeed = pitch * scale;
    this.spinning = true;
  }

  reset(): void {
    this.yaw = 0;
    this.pitch = this.surface === 'torus' ? -0.88 : 0.18;
    this.zoom = 1;
    this.stop();
    this.spinning = this.surface === 'torus';
  }

  advance(dt: number): void {
    if (!this.enabled || !this.spinning || this.held || !(dt > 0)) return;
    if (this.toroidal) {
      this.yaw = (this.yaw + dt * Math.PI / 26) % (2 * Math.PI);
      return;
    }
    // Integrate an exponentially decaying angular velocity exactly, so
    // a flick travels the same arc at 30, 60 or 120 frames per second.
    const decay = Math.exp(-FRICTION * dt);
    const travel = (1 - decay) / FRICTION;
    this.rotate(this.yawSpeed * travel, this.pitchSpeed * travel);
    this.yawSpeed *= decay;
    this.pitchSpeed *= Math.abs(this.pitch) === Math.PI / 2 ? 0 : decay;
    if (Math.hypot(this.yawSpeed, this.pitchSpeed) < .01) this.stop();
  }

  turn(dx: number, dy: number): void {
    this.stop();
    this.rotate(dx, dy);
  }

  private rotate(dx: number, dy: number): void {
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
