import type { DepthMix } from '../camera/depth.ts';
import { encodeDepthCode } from '../telemetry/sphereDepth.ts';
import { PREFS, settingFor } from './settingsSpec.ts';

/** Only the current rendering parameters travel. Start clean even when resharing a link. */
export function depthShareUrl(
  page: Pick<Location, 'origin' | 'pathname'>,
  mix: DepthMix,
  bypass: boolean,
  speed: number,
): string {
  const code = encodeDepthCode(mix, bypass);
  return `${page.origin}${page.pathname}?sphere&depth=${code}&nocamera&speed=${speed}`;
}

export function parseSharedSpeed(value: string | null): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const rate = settingFor(PREFS, 'physicsSteps');
  const steps = Number(value);
  return rate && steps >= rate.lo && steps <= rate.hi ? steps : null;
}

/** Called directly in the click handler to retain the gesture on iOS. */
export async function shareDepth(url: string, speed: number): Promise<string> {
  if (navigator.share) {
    try {
      await navigator.share({ title: `Fluoddity · Sphere Depth · ${speed}×`, url });
      return '';
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return '';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return `Link copied at ${speed}×.`;
  } catch {
    window.prompt(`Copy this ${speed}× mix link`, url);
    return '';
  }
}
