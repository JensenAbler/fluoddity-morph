// Run with a single session's chronological or buffered JSONL on stdin.
// stdout is the model. Do not check in raw logs, notes or session IDs.
// Optional second input: a JSON object of reviewed {seq: "up" | "down"}
// labels for unambiguous motion notes. Never infer a sentiment from prose.
import { readFileSync } from 'node:fs';
import { motionWindow, predict } from '../src/evolve/motionWindow.js';

const labels = JSON.parse(process.argv[2] ?? '{}');
const records = readFileSync(0, 'utf8').trim().split('\n').map(line => JSON.parse(line));
const votes = new Map();
for (const r of records) {
  if (r.type !== 'mark' || r.evolve?.planner !== 'tour22') continue;
  const opinion = r.mark === 'note' ? labels[r.seq] : r.mark;
  if (opinion !== 'up' && opinion !== 'down') continue;
  if (!r.settings || r.rule?.length !== 80) throw Error('Incomplete controller');
  const x = motionWindow({ ...r.settings, rule: r.rule });
  if (!x.every(Number.isFinite)) throw Error('Invalid motion features');
  votes.set(r.seq, { x, y: Number(opinion === 'down'), pair: [r.evolve.a, r.evolve.b], sid: r.sid });
}
const rows = [...votes.values()];
if (new Set(rows.map(r => r.sid)).size !== 1 || new Set(rows.map(r => r.y)).size !== 2)
  throw Error('Expected one session with both positive and negative examples');

// Small deterministic MLP, cross entropy, L2 and soft labels. Multiple
// votes on the same transition share the weight of one transition.
function fit(rows) {
  let seed = 23;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5);
  const weights = rows.map(r => 1 / rows.filter(q =>
    q.pair[0] === r.pair[0] && q.pair[1] === r.pair[1]).length);
  const norm = weights.reduce((a, b) => a + b, 0);
  const net = { hidden: Array.from({ length: 3 }, () => Array.from({ length: 5 }, rand)),
    output: Array.from({ length: 4 }, rand) };
  for (let epoch = 0; epoch < 380; epoch++) {
    const dh = net.hidden.map(h => h.map(() => 0)), d = net.output.map(() => 0);
    rows.forEach(({ x, y }, i) => {
      const base = (predict(net, x) - (0.04 + 0.92 * y)) * weights[i] / norm;
      d[3] += base;
      net.hidden.forEach((row, j) => {
        const h = Math.tanh(x.reduce((s, v, k) => s + row[k] * v, row[4]));
        d[j] += h * base;
        const delta = base * net.output[j] * (1 - h * h);
        dh[j][4] += delta;
        x.forEach((v, k) => { dh[j][k] += delta * v; });
      });
    });
    const update = (row, grad) => row.map((v, k) => v - 0.22 * (grad[k] + 0.015 * v));
    net.hidden = net.hidden.map((row, j) => update(row, dh[j]));
    net.output = update(net.output, d);
  }
  return net;
}

// Each prediction excludes every training pair involving either endpoint.
// This is a small diagnostic, not a family-level generalization test.
const held = rows.map(r => predict(fit(rows.filter(q => !q.pair.some(n => r.pair.includes(n)))), r.x));
const net = fit(rows);
console.error(JSON.stringify({ votes: rows.length, negative: rows.filter(r => r.y).length,
  pairs: new Set(rows.map(r => JSON.stringify(r.pair))).size,
  leaveEndpointsOut: held.filter((p, i) => Number(p >= 0.5) === rows[i].y).length }));
console.log(JSON.stringify(net, (_, v) => typeof v === 'number' ? Number(v.toFixed(8)) : v));
