// Thumbs from the studio log, one line for each creature on screen when they
// were given: [day, time, vote, count, traits]. A burst of taps is one vote.
//   node tools/creatures/marks.mjs <grow binary> <log.jsonl...>
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { member, twist } from '../../src/evolve/cohort26.js';

const [grow, ...files] = process.argv.slice(2);
const bursts = [];
for (const file of files) for (const line of readFileSync(file, 'utf8').split('\n')) {
  if (!line.includes('"mark"')) continue;
  let d; try { d = JSON.parse(line); } catch { continue; }
  if (d.type !== 'mark' || (d.mark !== 'up' && d.mark !== 'down') || d.rule?.length !== 80 || !d.settings) continue;
  const last = bursts.at(-1);
  if (last && last.sid === d.sid && last.mark === d.mark && d.t - last.until < 8000) { last.until = d.t; last.all.push(d); }
  else bursts.push({ sid: d.sid, mark: d.mark, until: d.t, all: [d] });
}
for (const b of bursts) {
  const d = b.all[b.all.length >> 1], c = { ...d.settings, rule: d.rule }, w = d.world;
  const n = c.cohorts > 1 && c.mutationScale ? Math.min(64, c.cohorts) : 1;
  const sheet = [n, c.sensorGain, c.sensorAngle, c.sensorAngleJitter, c.sensorDistance, c.sensorDistanceJitter, c.globalForceMult,
    c.drag, c.strafePower, c.axialForce, c.lateralForce, w.trailPersistence, w.trailDiffusion, c.colorSensitivity];
  for (let g = 0; g < n; g++) sheet.push(...(c.mutationScale ? member(c, twist(c.mutationSeed, g), c.mutationScale).rule : c.rule));
  const out = spawnSync(grow, ['2380', '1', '0'], { input: Buffer.from(new Float32Array(sheet).buffer) }).stdout;
  const traits = new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + 80));
  console.log(JSON.stringify([new Date(d.t).toISOString().slice(0, 16), b.mark, b.all.length, d.evolve?.b ?? d.name, d.evolve?.planner ?? null, Array.from(traits, v => +v.toPrecision(3))]));
}
