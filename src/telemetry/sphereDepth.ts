import { CHARTS, CURVES, DEPTH_PRESETS, SOURCES, validMix, type DepthMix } from '../camera/depth.ts';
import type { SphereOrbit } from '../camera/sphere.ts';
import type { Telemetry } from './telemetry.ts';

// The order and units of the v1 link are fixed. Only active render parameters
// leave the device, never saved names, arbitrary storage keys or the list.
function fields(m: DepthMix): DepthMix {
  const { a, b, amount, second, gain, angle, curve, chart, size, perspective, solid } = m;
  return { a, b, amount, second, gain, angle, curve, chart, size, perspective, solid };
}

export function encodeDepthCode(m: DepthMix, bypass: boolean): string {
  return ['v1', m.a, m.b, m.amount, m.second, m.gain, m.angle, m.curve,
    m.chart, m.size, m.perspective, Number(m.solid), Number(bypass)].join(',');
}

export function parseDepthCode(code: string | null): { mix: DepthMix; bypass: boolean } | null {
  if (!code || code.length > 320 || !code.startsWith('v1,')) return null;
  const parts = code.slice(3).split(',');
  if (parts.length !== 12 || parts.some(s => !s || !/^-?\d+(\.\d+)?(e-?\d+)?$/.test(s))) return null;
  const [a,b,amount,second,gain,angle,curve,chart,size,perspective,solid,bypass] = parts.map(Number);
  if ((solid !== 0 && solid !== 1) || (bypass !== 0 && bypass !== 1)) return null;
  const mix = { a,b,amount,second,gain,angle,curve,chart,size,perspective,solid: !!solid };
  return validMix(mix) ? { mix, bypass: !!bypass } : null;
}

/** Copy now. A queued event may outlive many edits to the same mutable mix. */
export function sphereView(orbit: SphereOrbit) {
  const surface = orbit.enabled ? orbit.surface : 'flat';
  if (!orbit.enabled) return { surface } as const;
  const camera = { yaw: orbit.yaw, pitch: orbit.pitch, zoom: orbit.zoom, spinning: orbit.spinning };
  if (!orbit.dots) return { surface, camera } as const;
  const { bypass } = orbit.depth;
  const mix = fields(orbit.depth.mix);
  const code = encodeDepthCode(mix, bypass);
  const preset = DEPTH_PRESETS.find(p => encodeDepthCode(p.mix, false) === encodeDepthCode(mix, false));
  return {
    surface, camera,
    depth: {
      version: 1, mix, bypass, code, preset: preset?.id ?? 'custom',
      sourceA: SOURCES[mix.a]![0], sourceB: SOURCES[mix.b]![0],
      response: CURVES[mix.curve], projection: CHARTS[mix.chart],
      overlap: mix.solid ? 'Nearest dot' : 'Glow through',
    },
  } as const;
}

type Action = 'enter' | 'leave' | 'preset' | 'shuffle' | 'restore' | 'save' | 'remove'
  | 'latest' | 'missing' | 'replay' | 'compare' | 'undo' | 'edit';

/** UI click labels arrive before the new random values exist. These events
 * are emitted after applying the change, even when physics is paused. */
export class DepthLog {
  private readonly telemetry: Pick<Telemetry, 'event' | 'onHide'>;
  private readonly orbit: () => SphereOrbit;
  private readonly scene: () => object;
  private active = false;
  private sliding?: keyof DepthMix;

  constructor(telemetry: Pick<Telemetry, 'event' | 'onHide'>, orbit: () => SphereOrbit, scene: () => object) {
    this.telemetry = telemetry;
    this.orbit = orbit;
    this.scene = scene;
    telemetry.onHide(() => this.endSlide());
  }

  observe(): void {
    const now = this.orbit().dots;
    if (now !== this.active) this.record(now ? 'enter' : 'leave');
  }

  slide(key: keyof DepthMix): void { this.sliding = key; }

  endSlide(): void {
    if (this.sliding) this.record('edit', this.sliding);
  }

  record(action: Action, field?: keyof DepthMix, presetId?: string): void {
    this.sliding = undefined;
    try {
      const orbit = this.orbit();
      this.active = orbit.dots;
      const immediate = action === 'shuffle' || action === 'save' || action === 'restore' ||
        action === 'latest' || action === 'replay' || action === 'missing';
      this.telemetry.event('sphereDepth', {
        action, field, presetId, view: sphereView(orbit), scene: this.scene(),
      }, immediate);
    } catch { /* Logging must never interrupt a control or a frame. */ }
  }
}
