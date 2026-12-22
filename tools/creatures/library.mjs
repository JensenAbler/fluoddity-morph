// What the training scripts share: every creature with a rule of its own,
// Jensen's ratings, and the simulator. The .ts sources run as they are in Node 24.
import { readFileSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fromDocument } from '../../src/config/persistence.ts';
import { decodeShareLink } from '../../src/config/shareLink.ts';
import { makeProject } from '../../src/project/project.ts';
import { member, twist } from '../../src/evolve/cohort26.js';

const root = new URL('../../', import.meta.url);
const read = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
export const same = name => String(name).toLowerCase().replace(/[-_]+/g, ' ').trim();

// rule.wgsl's mutate_rule for a save whose twist is seeded by hashing its own
// rule. The studio folds that twist into the rule when a save joins the pool.
const f = Math.fround, word = new Float32Array(1), bits = new Uint32Array(word.buffer);
const pcg = seed => {
  const s = (Math.imul(seed, 747796405) + 2891336453) >>> 0, w = Math.imul((s >>> ((s >>> 28) + 4)) ^ s, 277803737);
  return ((w >>> 22) ^ w) >>> 0;
};
const hash = (x, y) => { word[0] = x; const a = bits[0]; word[0] = y; return f(pcg(a ^ pcg(bits[0])) / 4294967296); };
export function bake(project) {
  const c = project.configs[0];
  if (c.cohorts > 1 && c.mutationScale !== 0) return project;
  const one = next => makeProject({ ...project, configs: [{ ...next, mutationScale: 0, cohorts: 1 }] });
  if (c.mutationScale === 0) return one(c);
  const r = c.rule, seed = Math.abs(c.mutationSeed);
  const start = c.mutationSeed < 0 ? seed : f(hash(f(f(f(r[32]) + f(r[61])) + f(r[10])), f(f(f(r[33]) + f(r[60])) + f(r[11]))) + f(seed));
  return one(member(c, twist(start, 0), c.mutationScale));
}

export const library = [];
for (const folder of ['Jensen/', '', 'Favorites/', 'Archive/']) for (const file of readdirSync(new URL(`configs/${folder}`, root)).sort()) {
  if (!file.endsWith('.json')) continue;
  const name = file.slice(0, -5);
  if (library.some(x => same(x.name) === same(name))) continue;
  const doc = fromDocument(read(`configs/${folder}${file}`), name);
  if (doc.configs[0].rule.every(v => v === 0)) continue; // generated on the GPU from its seed
  library.push({ name, folder, project: bake(makeProject({ configs: doc.configs, world: doc.world, name })) });
}

/** Creatures from the review pages, with his rating from -1 to 1 (ratings.json) and the family each was bred from. */
export function rated() {
  const scores = read('tools/creatures/ratings.json').scores, out = [];
  const add = (id, name, line, doc) => {
    if (scores[id] === undefined) return;
    const d = doc.configs[0].sensorGain === undefined ? fromDocument(doc, name) : doc;
    out.push({ id, name, line, y: scores[id], project: bake(makeProject({ configs: d.configs, world: d.world, name })) });
  };
  const indigo = fromDocument(read('configs/Jensen/Indigo-flame-society.json'), 'Indigo');
  for (const [id, name, , edits] of read('src/review/children.json'))
    add(id, name, 'Indigo', { world: indigo.world, configs: [{ ...indigo.configs[0], rule: Object.assign([...indigo.configs[0].rule], edits) }] });
  for (const x of read('src/review/beyond.json')) add(x.id, x.name, x.line, x.doc);
  for (const file of ['afterglow', 'undertow']) for (const x of read(`src/review/${file}.json`).children) add(x.id, x.name, x.line, x.doc);
  for (const file of ['nursery', 'nursery2', 'nursery3']) for (const x of read(`src/review/${file}.json`)) add(x.id, x.name, x.line, decodeShareLink(x.link));
  return out;
}

/** What grow.c reads. */
export function sheet(project, seed = 0.1854) {
  const c = project.configs[0], w = project.world, n = c.mutationScale === 0 ? 1 : Math.min(64, c.cohorts);
  const out = [n, c.sensorGain, c.sensorAngle, c.sensorAngleJitter, c.sensorDistance, c.sensorDistanceJitter, c.globalForceMult,
    c.drag, c.strafePower, c.axialForce, c.lateralForce, w.trailPersistence, w.trailDiffusion, c.colorSensitivity];
  for (let i = 0; i < n; i++) out.push(...(c.mutationScale === 0 ? c.rule : member(c, twist(seed, i), c.mutationScale).rule));
  return out;
}

/** Traits of each project, on `jobs` cores. `grow` is the native build of grow.c. */
export async function measure(grow, projects, { jobs = 2, ticks = 2380 } = {}) {
  const out = new Array(projects.length);
  await Promise.all(Array.from({ length: jobs }, (_, j) => new Promise((resolve, reject) => {
    const mine = projects.map((_, i) => i).filter(i => i % jobs === j), child = spawn(grow, [ticks, 1, 0].map(String)), parts = [];
    child.on('error', reject);
    child.stdout.on('data', d => parts.push(d));
    child.on('close', () => {
      const b = Buffer.concat(parts), all = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
      mine.forEach((i, k) => { out[i] = Array.from(all.slice(20 * k, 20 * k + 20)); });
      resolve();
    });
    child.stdin.end(Buffer.from(new Float32Array(mine.flatMap(i => sheet(projects[i]))).buffer));
  })));
  return out;
}
