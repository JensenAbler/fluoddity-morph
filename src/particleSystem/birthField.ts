/** Runtime-only local gravity. The very same point goes to physics and to
 * the sampled particles from that frame, even when readback finishes later. */
export interface BirthField {
  readonly center: readonly [number, number, number];
  readonly radius: number;
  readonly quiet: number;
  /** Extra displacement when a single tick exceeds the ordinary slider. */
  readonly pullScale?: number;
  readonly spherical: boolean;
  readonly wrap: boolean;
  readonly halfWidth: number;
}

export interface BirthView {
  readonly pan: readonly [number, number];
  readonly zoom: number;
  readonly sphere: { spherical: boolean; yaw: number; pitch: number; zoom: number };
}

const clamp = (v: number, extent: number) => Math.max(-extent, Math.min(extent, v));

/** Anchor the curve once. Panning or spinning the camera must not tow the field. */
export class BirthPath {
  readonly spherical: boolean;
  private readonly yaw: number;
  private readonly pitch: number;
  private readonly zoom: number;
  private readonly pan: readonly [number, number];

  constructor(view: BirthView) {
    this.spherical = view.sphere.spherical;
    this.yaw = view.sphere.yaw;
    this.pitch = view.sphere.pitch;
    this.pan = [...view.pan];
    this.zoom = Math.max(1, this.spherical ? view.sphere.zoom : view.zoom);
  }

  point(angle: number, halfWidth: number): BirthField['center'] {
    // A bowed orbit with a different starting point on each arrival.
    const x = .24 * Math.sin(angle) / this.zoom;
    const y = (.17 * Math.cos(angle) + .04 * Math.sin(2 * angle)) / this.zoom;
    if (!this.spherical) {
      const margin = .26 / this.zoom;
      return [clamp(this.pan[0], Math.max(0, halfWidth - margin)) + x,
        clamp(this.pan[1], Math.max(0, 1 / halfWidth - margin)) + y, 0];
    }
    // Invert rotate_globe at the start of the fall. From here on the
    // attractor and particles both live on the native unit sphere.
    const a = x * Math.sqrt(Math.PI), b = y * Math.sqrt(Math.PI);
    const c = Math.sqrt(1 - a * a - b * b);
    const h = Math.cos(this.pitch) * c + Math.sin(this.pitch) * b;
    return [Math.cos(this.yaw) * a - Math.sin(this.yaw) * h,
      Math.cos(this.pitch) * b - Math.sin(this.pitch) * c,
      Math.sin(this.yaw) * a + Math.cos(this.yaw) * h];
  }
}
