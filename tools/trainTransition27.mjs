// Run with node tools/trainTransition27.mjs /path/to/2026-12-23.jsonl [--write]
// Only this explicitly praised transition is a label. Unmarked legs are
// neither negatives nor positives. Keep raw logs and session IDs off Git.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { encode } from '../src/evolve/motion25.js';
import { affinity, windowFeatures } from '../src/evolve/transition27.js';

const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
const hits = rows.filter(r => r.t === Date.parse('2026-12-23T18:22:36.145Z') && r.seq === 176 && r.type === 'mark');
assert.equal(hits.length, 1);
const [mark] = hits, end = mark.evolve.w;
assert.equal(mark.mark, 'up');
assert.equal(mark.about, 'transition');
assert.ok(mark.sid && mark.evolve.planner === 'path27' && mark.evolve.route === '27-glide');
assert.equal(mark.evolve.a, 'New 2 · Nodules4 × Gas-blue-flame');
assert.equal(mark.evolve.b, 'Velvet Surge');
assert.equal(end, .3725);

// State snapshots at ~2 s intervals and the tap itself. Resample in phase,
// without crossing a discontinuity or using anything after the tap.
const clip = rows.filter(r => r.sid === mark.sid && r.seq >= 172 && r.seq <= mark.seq).sort((a, b) => a.seq - b.seq);
assert.equal(clip.length, 5);
const points = clip.map((r, i) => {
  assert.equal(r.seq, i + 172);
  assert.ok(!r.paused && !r.perf.held && !r.perf.birth && r.perf.fps >= 45 && r.rule.length === 80);
  for (const k of ['planner', 'route', 'a', 'b', 'dir']) assert.equal(r.evolve[k], mark.evolve[k]);
  if (i) {
    const prev = clip[i - 1];
    assert.ok(r.t > prev.t && r.t - prev.t < 2300);
    assert.ok(r.evolve.w > prev.evolve.w && r.evolve.w - prev.evolve.w < .032);
  }
  const x = encode({ ...r.settings, ...r.world, rule: r.rule });
  assert.ok(x.every(Number.isFinite));
  return { u: r.evolve.w, x };
});
function sample(u) {
  const i = points.findIndex(p => p.u >= u);
  assert.ok(i > 0);
  const a = points[i - 1], b = points[i], f = (u - a.u) / (b.u - a.u);
  return a.x.map((v, j) => v + (b.x[j] - v) * f);
}
const x = windowFeatures([4, 3, 2, 1, 0].map(k => sample(end - .02 * k)));
// Closed-form ridge fit for one positive example, zero prior:
// minimize (1 - w·x)^2 + 0.05 ||w||². Freeze all existing motion outputs.
const denominator = .05 + x.reduce((s, v) => s + v * v, 0);
const weights = x.map(v => Number((v / denominator).toFixed(8)));
assert.ok(weights.length === 42 && weights.every(Number.isFinite));
const before = affinity(weights.map(() => 0), x), after = affinity(weights, x);
assert.ok(after > before);
console.log({ label: mark.about, phase: end, samples: points.length, before, after });
const source = '// Fitted by tools/trainTransition27.mjs on the Dec 23 transition vote.\nexport default ' + JSON.stringify(weights) + ';\n';
if (process.argv.includes('--write')) writeFileSync(new URL('../src/evolve/transitionWeights.js', import.meta.url), source);
else process.stdout.write(source);
