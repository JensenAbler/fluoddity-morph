// Chooses the next stop in the background, one at a time. See breeder.js.
import { nextStop } from './breeder.js';
import { loadGrower } from './grower.js';
import { forecastProject } from './predictor.js';

let growing = null;
const known = new Map(); // key -> { key, name, project, family, z }

self.onmessage = async ({ data }) => {
  try {
    if (data.wasm) {
      // Without it there are no newborns, and the library still gets its trips rehearsed.
      growing = loadGrower(data.wasm).catch(() => null);
      return;
    }
    const pool = data.pool.map(p => {
      if (p.project) known.set(p.key, { ...p, z: forecastProject(p.project) });
      return { ...known.get(p.key), likes: p.likes };
    });
    self.postMessage({ stop: nextStop({ ...data.ask, pool }, await growing) });
  } catch (error) {
    self.postMessage({ error: String(error?.stack ?? error) });
  }
};
