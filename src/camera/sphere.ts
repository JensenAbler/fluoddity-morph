/** A session-only camera. Never changes a project, brush, or the planar view. */
export class SphereOrbit {
  enabled = false;
  yaw = 0;
  pitch = 0.18;
  zoom = 1;
  spinning = true;
  held = false;

  reset(): void {
    this.yaw = 0;
    this.pitch = 0.18;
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
