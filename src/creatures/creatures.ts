/**
 * The studio side of the creature judge: its memory, the worker that picks and
 * breeds in the background, and the answers the evolver asks for (see `Guide`
 * in evolve.ts).
 *
 * Every thumb he has given a creature on this device, and the last forty
 * creatures it showed, are kept in localStorage. If a worker cannot run here,
 * Path plays the library as it did before.
 */

import type { Guide, NextStop, Subject } from '../evolve/evolve.ts';
import type { Project } from '../project/project.ts';
import type { Ask, Newborn, Stop } from './breeder.js';
import { Judge, pull, type Vote } from './judge.js';
import { forecastProject, type Portrait } from './predictor.js';

const KEY = 'fluoddity-morph.judge.v1';

interface Memory { votes: Vote[]; seen: Portrait[]; born: number }

function recall(storage: Storage | null): Memory {
  try {
    const m = JSON.parse(storage?.getItem(KEY) ?? '{}') as Partial<Memory>;
    return { votes: Array.isArray(m.votes) ? m.votes : [], seen: Array.isArray(m.seen) ? m.seen : [], born: Number(m.born) || 0 };
  } catch {
    return { votes: [], seen: [], born: 0 };
  }
}

/** The pool without portraits. Those are drawn where they are needed. */
export type Request = Omit<Ask, 'pool'> & { readonly pool: readonly Omit<Ask['pool'][number], 'z'>[] };
/** Answers one request at a time, in the background. */
export type Scout = (ask: Request) => Promise<Stop | null>;

/** `nextStop` in a worker. Each creature is sent once, then only its likes. */
export function workerScout(): Scout {
  let worker: Worker | null = null;
  let broken = false;
  const sent = new Map<number, Project>();
  const start = async (): Promise<Worker> => {
    const w = new Worker(new URL('./nursery.worker.js', import.meta.url), { type: 'module' });
    try {
      const reply = await fetch(new URL('./grow.wasm', import.meta.url));
      if (!reply.ok) throw new Error(`grow.wasm: ${String(reply.status)}`);
      const wasm = await reply.arrayBuffer();
      w.postMessage({ wasm }, [wasm]);
    } catch (error) {
      console.warn('No new creatures here, only the library.', error);
    }
    return w;
  };
  return async ({ pool, ...ask }) => {
    if (broken) return null;
    try {
      const w = worker ??= await start();
      return await new Promise<Stop | null>((resolve, reject) => {
        w.onmessage = ({ data }: MessageEvent<{ stop?: Stop | null; error?: string }>) => {
          // One bad creature costs one turn, not the visit.
          if (data.error !== undefined) console.warn('No next stop this time.', data.error);
          resolve(data.stop ?? null);
        };
        w.onerror = (e) => { reject(new Error(e.message)); };
        w.postMessage({ ask, pool: pool.map((p) => {
          if (sent.get(p.key) === p.project) return { key: p.key, likes: p.likes };
          sent.set(p.key, p.project);
          return p;
        }) });
      });
    } catch (error) {
      console.warn('The creature judge is unavailable here.', error);
      broken = true;
      worker?.terminate();
      worker = null;
      return null;
    }
  };
}

export class Creatures implements Guide {
  readonly judge: Judge;
  private count: number;
  private busy = false;
  private ready: { readonly from: Project; readonly stop: Stop } | null = null;
  private readonly known = new WeakMap<Project, Portrait>();
  private readonly storage: Storage | null;
  private readonly scout: Scout;
  /** Told about every newborn, for the log. */
  onBirth: ((name: string, newborn: Newborn) => void) | null = null;

  constructor(scout: Scout, storage: Storage | null = safeStorage()) {
    this.scout = scout;
    this.storage = storage;
    const memory = recall(storage);
    this.judge = new Judge(memory);
    this.count = memory.born;
  }

  private save(): void {
    try {
      const { votes, seen } = this.judge;
      this.storage?.setItem(KEY, JSON.stringify({ votes, seen, born: this.count } satisfies Memory));
    } catch {
      /* the judge still learns for this visit */
    }
  }

  portrait(project: Project): Portrait {
    let z = this.known.get(project);
    if (z === undefined) this.known.set(project, z = forecastProject(project));
    return z;
  }

  /**
   * Only for picks made here, when the worker has no answer yet. A creature
   * without a portrait counts as average: drawing two hundred at once would
   * hold up a frame.
   */
  pull(project: Project): number {
    const z = this.known.get(project);
    return z === undefined ? 1 : pull(this.judge, z);
  }

  saw(project: Project): void {
    this.judge.saw(this.portrait(project));
    this.save();
  }

  prepare({ ahead, ...ask }: Parameters<Guide['prepare']>[0]): void {
    // One still being worked on was for the last trip. A newborn from it can
    // still be used, so let it finish.
    if (this.busy || this.ready?.stop.born) return;
    this.busy = true;
    this.ready = null;
    const { votes, seen } = this.judge;
    void this.scout({ ...ask, votes, seen: [...seen, this.portrait(ahead)] }).then((stop) => {
      this.busy = false;
      this.ready = stop && { from: ask.from, stop };
    });
  }

  take(from: Project | null): NextStop | null {
    const ready = this.ready;
    if (ready === null || (ready.from !== from && !ready.stop.born)) return null;
    this.ready = null;
    const { born, key, core, passedOver } = ready.stop;
    const turn = ready.from === from ? ready.stop.turn : null;
    if (!born) return key === undefined ? null : { key, turn, passedOver, ...(core && { core }) };
    this.count += 1;
    this.known.set(born.project, born.z);
    this.save();
    const name = `${born.wild ? 'Wild' : 'New'} ${String(this.count)} · ${born.parents.map((p) => p.replace(/ · .*/, '')).join(' × ')}`;
    this.onBirth?.(name, born);
    return { born: { name, newborn: born }, turn, passedOver };
  }

  /** One thumb about one creature. */
  vote({ project }: Subject, y: 1 | -1): void {
    this.judge.learn(this.portrait(project), y);
    this.save();
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
