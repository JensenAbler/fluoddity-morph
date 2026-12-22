// Breed random children of everything we have and measure what each does.
// This is the predictor's training set. About 110 a minute on two cores.
//   node tools/creatures/makeCreatures.mjs <grow binary> <count> <out folder> [seed]
// Writes children.f32 (fingerprint, then traits), and the same for the library
// and the rated creatures.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { conceive } from '../../src/creatures/genes.js';
import { fingerprint } from '../../src/creatures/fingerprint.js';
import { library, measure, rated, same } from './library.mjs';

const [grow, count, folder, seed = '1'] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
let s = Number(seed) | 0;
const rng = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const row = (p, traits) => [...fingerprint({ ...p.configs[0], ...p.world }), ...traits];
const bytes = rows => Buffer.from(new Float32Array(rows.flat()).buffer);

const judged = rated(), names = new Set(library.map(x => same(x.name)));
for (const [file, list] of [['library', library], ['rated', judged]]) {
  const traits = await measure(grow, list.map(x => x.project));
  writeFileSync(`${folder}/${file}.f32`, bytes(list.map((x, i) => row(x.project, traits[i]))));
  writeFileSync(`${folder}/${file}.json`, JSON.stringify(list.map(({ name, folder, id, line, y }) => ({ name, folder, id, line, y }))));
}
const pool = [...library, ...judged.filter(x => !names.has(same(x.name)))].map(x => x.project), pick = () => Math.floor(rng() * pool.length);
for (let n = 0; n < Number(count); n += 100) {
  const brood = Array.from({ length: 100 }, () => { const a = pick(); return { a, p: conceive(pool[a], pool[pick()], rng).project }; });
  const traits = await measure(grow, brood.map(x => x.p));
  appendFileSync(`${folder}/children.f32`, bytes(brood.map((x, i) => row(x.p, traits[i]))));
  appendFileSync(`${folder}/parents.txt`, brood.map(x => x.a).join('\n') + '\n');
}
