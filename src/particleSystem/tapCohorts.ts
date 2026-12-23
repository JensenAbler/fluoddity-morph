import { LANE, type SimulationConfig } from './config.ts';
import { CONFIG_DATA_FLOATS } from './layout.ts';
import { packConfigs } from './pack.ts';

// A small shared bank of mutation directions, independent of particle count.
// Reusing a direction never replaces the age or dose of an older family.
export const TAP_DIRECTIONS = 32;
export const TAP_BATCH = 8;
export interface TapSeed { readonly x: number; readonly y: number; readonly id: number }

export class TapCohorts {
  private serial = Math.floor(Math.random() * TAP_DIRECTIONS);
  private readonly pending: TapSeed[] = [];
  private travel = 0;
  private last = -1;

  get active(): boolean { return this.last >= 0; }

  // A zero clock disables taps. Each particle stores the offset at its own
  // last hit. Two crossings fit before wrap, twice the longest lifetime.
  get clock(): number { return this.active ? 1 + Math.floor(this.travel * 256) % 512 : 0; }

  tap(x: number, y: number): void {
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    const id = this.serial;
    this.serial = (id + 1) % TAP_DIRECTIONS;
    if (this.pending.length === TAP_BATCH) this.pending.shift();
    this.pending.push({ x, y, id });
  }

  clear(): void {
    this.pending.length = 0;
    this.last = -1;
    this.travel = 0;
  }

  advance(crossing: number): { seeds: TapSeed[]; changed: boolean } | null {
    if (!this.active && !this.pending.length) return null;
    const before = this.clock;
    this.travel += Math.max(0, Math.min(1, crossing));
    if (this.active && this.travel - this.last >= 1) this.last = -1;
    const seeds = this.pending.splice(0);
    if (seeds.length) this.last = this.travel;
    return { seeds, changed: before !== this.clock };
  }

  pack(slots: readonly SimulationConfig[]): ArrayBuffer {
    if (!this.active || !slots.length) return packConfigs(slots);
    const base = new Float32Array(packConfigs(slots));
    const values = new Float32Array(base.length + TAP_DIRECTIONS * CONFIG_DATA_FLOATS);
    values.set(base);
    values[LANE.misc4 + 2] = this.clock;
    // The bake fills the extra records with unit mutations. Each live
    // particle keeps its own native cohort as the parent.
    for (let i = 0; i < TAP_DIRECTIONS; i++) {
      values[base.length + i * CONFIG_DATA_FLOATS + LANE.misc4 + 3] = i + 1;
    }
    return values.buffer;
  }
}
