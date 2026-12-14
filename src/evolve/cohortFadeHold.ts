/**
 * KEEP THE COLOURS WHEN EVOLVE STOPS (Dec 14 2026, Jensen: "if we pause
 * during a path evolution and there's cohorts ... it all turns red ... I
 * wanted to pause on this combination of cohorts and play with them").
 *
 * While evolving, colour-by-cohort FADES: the camera mixes each particle's
 * cohort hue with its behaviour hue by `cohortColorFade` (camBrush.wgsl). A
 * Path leg toward a favorite without cohort colours, or one that changes the
 * cohort count, spends much of its time mostly on behaviour hues. Stopping
 * used to snap the fade to 0, i.e. pure cohort hues -- and with a small Color
 * Sensitivity every cohort's hue lands near the same value, so the whole
 * picture jumped to one colour.
 *
 * So the fade is HELD at whatever it was on the last evolving frame, and the
 * picture stays exactly as it was. The hold lets go only when the user changes
 * what the colours mean: toggling Color By Cohort or changing the cohort
 * count. Every other edit (a slider drag) keeps it.
 */

export interface CohortColorSetting {
  readonly colorByCohort: boolean;
  readonly cohorts: number;
}

/** The fade to draw this frame, given the one held so far. */
export function heldCohortFade(held: number, evolving: boolean, cohortColorMix: number): number {
  return evolving ? 1 - cohortColorMix : held;
}

/** True when a project change should let go of a held fade. */
export function releasesCohortFade(before: CohortColorSetting, after: CohortColorSetting): boolean {
  return before.colorByCohort !== after.colorByCohort || before.cohorts !== after.cohorts;
}
