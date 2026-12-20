// Adapter for the studio. Share Tour 22's actual weights, turn corrections,
// edge readout and continuous hue sampler. No player, DOM or voting queue.
import { plan } from '../review/trajectory.js';
import { transfer, sample } from '../review/transfer.js';
import { STRIDE } from '../review/clock.js';
import data from '../review/undertow.json' with { type: 'json' };
import { toDocument, fromDocument } from '../config/persistence.ts';
import { makeProject } from '../project/project.ts';

const anchors = {
  ...data.ancestors,
  ...Object.fromEntries(data.children.map(({ name, doc }) => [name, doc])),
};

// atStep rounds endpoints to float32. Reject overflowing imported numbers
// before animation starts so the studio can use its ordinary blend.
function fits(project) {
  const c = project.configs[0];
  const finite = value => Number.isFinite(Math.fround(value));
  return c.rule.length === 80 && c.rule.every(finite) &&
    [...Object.values(c), ...Object.values(project.world)].every(v => typeof v !== 'number' || finite(v));
}

// Names are editable and can collide with a detour or each other. Only
// the two live configurations go into the network, never the labels.
export function planTour22(from, to) {
  const a = from.configs[0], b = to.configs[0];
  if (!fits(from) || !fits(to)) return null;
  const start = toDocument([a], from.world);
  const end = toDocument([b], to.world);
  // A one-favorite pool can repeatedly select the same save. Do not
  // manufacture a trip through an unrelated helper in that case.
  // A baked rule ignores the studio's negative steady-cohort seed.
  const comparable = (key, value) => key === 'mutation_seed' && !a.mutationScale && !b.mutationScale
    ? undefined : value;
  if (from === to || JSON.stringify(start, comparable) === JSON.stringify(end, comparable)) {
    return { code: 'hold', via: null, at: phase => phase >= 1 ? to : from };
  }
  const { docs, edges, code, via } = plan({ ...anchors, start, end }, 'start', 'end', true, transfer);
  const ticks = docs.length * STRIDE;
  return {
    code, via,
    at(phase) {
      if (phase <= 0) return from;
      if (phase >= 1) return to;
      // The studio's stride and display rate are independent of the
      // tour clock. Retain fractional ticks, including inside edge curves.
      const tick = phase * ticks;
      const block = Math.ceil(tick / STRIDE);
      const previous = block === 1 ? start : docs[block - 2];
      const index = tick - (block - 1) * STRIDE;
      const doc = sample(previous, docs[block - 1], index, { block, edges });
      return makeProject(fromDocument(doc, 'Tour 22'));
    },
  };
}
