// Finds the creatures that lie still when their particles start out scattered
// and live when they start from a dense clump, and writes src/creatures/coreBorn.js.
//
//   node tools/creatures/makeCore.mjs [out]      # needs cc; about 50 minutes on two cores
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir, availableParallelism } from 'node:os';
import { join } from 'node:path';
import { library, sheet } from './library.mjs';

const root = new URL('../../', import.meta.url).pathname, dir = mkdtempSync(join(tmpdir(), 'core-'));
const cc = (out, src, ...more) => execFileSync('cc', ['-O3', '-march=native', '-ffast-math', '-fno-finite-math-only', '-fopenmp-simd', ...more,
  '-o', join(dir, out), join(root, 'tools/creatures', src), '-lm']);
cc('grow', 'grow.c');
cc('middle', 'core.c', '-DW=256', '-DH=512', '-DN=75008');
cc('phone', 'core.c', '-DW=512', '-DH=1024', '-DN=300000'); // what his phone plays

const run = (tool, args, project) => new Promise((resolve, reject) => {
  const p = spawn(join(dir, tool), args.map(String)), out = [];
  p.stdout.on('data', d => out.push(d));
  p.on('close', code => code ? reject(new Error(`${tool} ${code}`)) : resolve(Buffer.concat(out)));
  p.stdin.end(Buffer.from(new Float32Array(sheet({ ...project, configs: [project.configs[0]] }, project.configs[0].mutationSeed)).buffer));
});
const traits = async (project, clump) => { const b = await run('grow', [4200, 1, clump ? 1 : 0], project); return Array.from(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + 80))); };

/** Enough numbers to know a creature again. Blocks and Blocks2 share a rule and differ in physics. */
const keyOf = c => [...c.rule.slice(0, 8), c.sensorGain, c.sensorAngle, c.sensorDistance, c.globalForceMult, c.drag, c.strafePower, c.axialForce, c.lateralForce];
const found = [], queue = library.filter(x => !(x.project.configs[0].cohorts > 1));
await Promise.all(Array.from({ length: availableParallelism() }, async () => {
  for (let x; (x = queue.shift());) {
    const scattered = (await traits(x.project, false))[0];
    if (scattered < 0.4) continue; // it gets by without
    const grown = JSON.parse(await run('middle', [4200], x.project)), end = grown.at(-1);
    if (end[1] < 0 || end[2] > 0.32) continue;
    const t = await traits(x.project, true);
    if (!t.every(Number.isFinite)) continue;
    // Emerged: nine tenths of the way to where it is after 2,800 ticks.
    const out = JSON.parse(await run('phone', [2800], x.project)), size = out.at(-1)[1];
    const ticks = Math.max(280, out.find(o => o[1] >= 0.9 * size)[0]);
    found.push({ name: x.name, only: !(scattered < 0.7), ticks, key: keyOf(x.project.configs[0]), traits: t });
    console.log(x.name, 'scattered', scattered.toFixed(2), 'from the core', end[2], 'ticks', ticks);
  }
}));
found.sort((a, b) => a.name < b.name ? -1 : 1);
const row = f => `  [${JSON.stringify(f.name)}, ${f.only ? 1 : 0}, ${f.ticks}, [${f.key.map(v => +v.toFixed(4))}], [${f.traits.map(v => +v.toFixed(3))}]],`;
writeFileSync(process.argv[2] ?? join(root, 'src/creatures/coreBorn.js'), `// Creatures that come to life in a dense clump. Written by tools/creatures/makeCore.mjs.
// Each: name, whether it lies still without one, ticks it takes to emerge, the
// numbers it is known by (the first 8 of its rule, then its physics), and its 20
// traits after a start from a clump.
const TABLE = [
${found.map(row).join('\n')}
];

const known = new WeakMap();
/** Its entry above as { name, only, ticks, traits }, or null. Goes by the numbers, so a renamed copy counts. */
export function coreBorn(project) {
  if (!known.has(project)) {
    const c = project.configs[0];
    const mine = [...c.rule.slice(0, 8), c.sensorGain, c.sensorAngle, c.sensorDistance, c.globalForceMult, c.drag, c.strafePower, c.axialForce, c.lateralForce];
    const e = c.cohorts > 1 ? undefined : TABLE.find(([, , , key]) => key.every((v, i) => Math.abs(v - mine[i]) < 2e-3));
    known.set(project, e ? { name: e[0], only: !!e[1], ticks: e[2], traits: e[4] } : null);
  }
  return known.get(project);
}
`);
console.log(found.length, 'creatures');
