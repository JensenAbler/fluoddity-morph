import type { Rehearsal } from './evolve.ts';
import { NONE, type Turn } from './path27.js';

/**
 * Path 27's rehearsals in a worker, one at a time. A new trip means the last
 * one is over, so an answer still pending is dropped with its worker. If a
 * worker cannot run here nothing is given back, and Path 27 plays as Path 26.
 */
export function workerRehearsal(): Rehearsal {
  let worker: Worker | null = null;
  let pending: ((turn: Turn) => void) | null = null;
  let broken = false;
  const finish = (turn: Turn): void => {
    pending?.(turn);
    pending = null;
  };
  const stop = (): void => {
    worker?.terminate();
    worker = null;
    finish(NONE);
  };
  return (trip) => {
    if (broken) return NONE;
    if (pending) stop();
    try {
      if (worker === null) {
        worker = new Worker(new URL('./trial27.worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<Turn>) => finish(data);
        worker.onerror = () => { broken = true; stop(); };
      }
      worker.postMessage(trip);
      return new Promise((resolve) => { pending = resolve; });
    } catch (error) {
      console.warn('Path 27 rehearsals are unavailable here.', error);
      broken = true;
      stop();
      return NONE;
    }
  };
}
