// Re-run the release study: node tools/creatures/measureGathering.mjs > results.json
// Requires a C compiler. --quick exercises the full procedure for Blanket only.
import { execFileSync, execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { library, sheet } from './library.mjs';
import { coreBorn } from '../../src/creatures/coreBorn.js';
import { fingerprint } from '../../src/creatures/fingerprint.js';
import { forecast } from '../../src/creatures/predictor.js';

const levels = [0, .05, .15, .25, .35, .5, .6, .7, .8, .85, .92, .97];
const seeds = [7, 19, 41];
const temporary = mkdtempSync(join(tmpdir(), 'gathering-'));
const quick = process.argv.includes('--quick');

function compile(name, sizes) {
  const exe = join(temporary, name);
  execFileSync('cc', ['-O3', '-march=native', '-ffast-math', '-fno-finite-math-only',
    '-fopenmp-simd', ...sizes, '-o', exe, new URL('./gathering.c', import.meta.url).pathname, '-lm']);
  return exe;
}

// Retain movement and the scale of clumping relative to a matched 97% release.
function passes([rest, speed, grain], control) {
  return rest <= Math.min(.32, control[0] + .10) + 1e-7 &&
    speed >= .8 * control[1] && Math.abs(grain - control[2]) <= Math.log(2);
}

async function measure({ name, project }, small, large) {
  const c = { ...project.configs[0], ...project.world };
  const input = Buffer.from(new Float32Array(sheet(project)).buffer);
  const trials = [];
  async function run(exe, seed, fraction) {
    const pending = execute(exe, [String(seed), String(fraction), '2800']);
    pending.child.stdin.end(input);
    const { stdout } = await pending;
    const metrics = stdout.trim().split(/\s+/).map(Number);
    if (metrics.length !== 3 || !metrics.every(Number.isFinite)) throw new Error(name);
    trials.push({ size: exe === small ? 10544 : 42192, seed, fraction, metrics });
    return metrics;
  }

  const references = [];
  for (const s of seeds) references.push(await run(small, s, .97));
  async function screen(fraction) {
    let good = true;
    for (const [i, s] of seeds.entries()) {
      const m = fraction === .97 ? references[i] : await run(small, s, fraction);
      if (!passes(m, references[i])) good = false;
    }
    return good;
  }

  const qualified = [];
  for (const f of levels) qualified.push(await screen(f));
  const candidates = levels.filter((f, i) => qualified[i] && qualified[i + 1]);
  // Require support from the next higher level. Refine just below the first pair.
  if (candidates.length && candidates[0] > 0) {
    const i = levels.indexOf(candidates[0]);
    const mid = +((levels[i] + levels[i - 1]) / 2).toFixed(3);
    if (await screen(mid)) candidates.unshift(mid);
  }
  const control = await run(large, 83, .97);
  let release = .97;
  for (const f of candidates) {
    if (passes(await run(large, 83, f), control)) { release = f; break; }
  }

  // forecastProject would substitute clump results for these rules. Use the
  // raw scattered-start forecast and the responses to eight weak trail inputs.
  const fp = fingerprint(c);
  const delta = Array.from(fp.slice(16, 48), (v, i) => (Math.sinh(v) - Math.sinh(fp[12 + i % 4])) / 3);
  return { name, release, still: forecast(c)[0], drive: fp[9], weak: Math.hypot(...delta) / Math.sqrt(delta.length), trials };
}

function rho(a, b) {
  const ranks = x => x.map(v => x.reduce((s, w) => s + Math.sign(v - w), 0));
  const u = ranks(a), v = ranks(b);
  return u.reduce((s, r, i) => s + r * v[i], 0) / (Math.hypot(...u) * Math.hypot(...v));
}

const execute = promisify(execFile);
try {
  const small = compile('small', []);
  const large = compile('large', ['-DW=192', '-DH=384', '-DN=42192']);
  const queue = library.filter(x => coreBorn(x.project)?.name === x.name && (!quick || x.name === 'Blanket'));
  const rows = [];
  await Promise.all(Array.from({ length: Math.min(queue.length, availableParallelism()) }, async () => {
    for (let x; (x = queue.shift());) rows.push(await measure(x, small, large));
  }));
  rows.sort((a, b) => a.name.localeCompare(b.name));
  const correlations = {};
  if (!quick) for (const feature of ['still', 'drive', 'weak'])
    correlations[feature] = rho(rows.map(r => r[feature]), rows.map(r => r.release));
  console.log(JSON.stringify({ correlations, rows }));
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
