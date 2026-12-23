import { LANE, type SimulationConfig } from './config.ts';
import { CONFIG_DATA_FLOATS } from './layout.ts';
import { packConfigs } from './pack.ts';

// The ID fits exactly in f32. Its low bits address a recycled slot. Checking
// the full ID stops an older group from picking up a later tap elsewhere.
export const TAP_COUNT = 8;
export const FIRST_TAP = 65536;
const LIFE = 12;
const REJOIN = 4;
export interface TapSeed { readonly x: number; readonly y: number; readonly id: number }
interface Group { id: number; age: number }

export class TapCohorts {
  private serial = Math.floor(Math.random() * FIRST_TAP);
  private readonly groups = new Map<number, Group>();
  private readonly pending: TapSeed[] = [];

  get active(): boolean { return this.groups.size > 0; }

  tap(x: number, y: number): void {
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    const id = FIRST_TAP + this.serial;
    this.serial = (this.serial + 1) % FIRST_TAP;
    if (this.pending.length === TAP_COUNT) this.pending.shift();
    this.pending.push({ x, y, id });
  }

  clear(): void {
    this.pending.length = 0;
    this.groups.clear();
  }

  // The last few seconds let members return to their original groups in waves.
  advance(dt: number): { seeds: TapSeed[]; changed: boolean } | null {
    if (!this.active && !this.pending.length) return null;
    let changed = false;
    for (const [key, group] of this.groups) {
      group.age += dt;
      if (group.age >= LIFE - REJOIN) changed = true;
      if (group.age >= LIFE) this.groups.delete(key);
    }
    const seeds = this.pending.splice(0);
    for (const { id } of seeds) this.groups.set(id % TAP_COUNT, { id, age: 0 });
    return { seeds, changed: changed || seeds.length > 0 };
  }

  pack(slots: readonly SimulationConfig[]): ArrayBuffer {
    if (!this.active || !slots.length) return packConfigs(slots);
    const data = packConfigs([...slots, ...Array<SimulationConfig>(TAP_COUNT).fill(slots[0]!)]);
    const values = new Float32Array(data);
    for (const [key, group] of this.groups) {
      const base = (slots.length + key) * CONFIG_DATA_FLOATS + LANE.misc4;
      const t = Math.min(1, (LIFE - group.age) / REJOIN);
      values[base + 2] = group.id;
      values[base + 3] = t * t * (3 - 2 * t);
    }
    return data;
  }
}
