import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawInspectDiagram, type InspectDiagramData } from './inspectDiagram.ts';

// The hit coordinates and readouts are also the contract for the DOM inspector.
function render(changes: Partial<InspectDiagramData> = {}, guided = false) {
  const context = new Proxy({globalAlpha: 1}, {
    get(target, key) {
      if (key === 'globalAlpha') return target.globalAlpha;
      if (key === 'createLinearGradient' || key === 'createRadialGradient') {
        return () => ({addColorStop() {}});
      }
      return () => {};
    },
  }) as unknown as CanvasRenderingContext2D;
  const sample = {
    guided,
    inputs: Float32Array.of(.25, -.75, -.125, .5),
    outputs: Float32Array.of(.1, -.2, 1.5, -3),
    terms: new Float32Array(40),
    rule: new Float32Array(80),
    angle: .073 * Math.PI,
    distance: -.00713,
  };
  sample.terms.set([.1, -.2, -.3, .4], 12);
  return drawInspectDiagram(context, {
    x: 180, y: 200, heading: 0, size: 150,
    left: [138, 210], right: [138, 190],
    sample, ...changes,
  });
}

test('Inspect keeps the four inputs at the front and projects both sides of the tangent frame', () => {
  for (const flipped of [false, true]) {
    for (const heading of [0, 1.3, Math.PI, -Math.PI / 2]) {
      const hits = render({heading, flipped});
      assert.deepEqual(hits.map(m => m.id), Array.from({length: 20}, (_, i) => i));
      for (const h of hits.slice(0, 18)) {
        const dx = h.x - 180, dy = h.y - 200;
        const behind = -(dx * Math.cos(heading) + dy * Math.sin(heading));
        const side = (dy * Math.cos(heading) - dx * Math.sin(heading)) * (flipped ? -1 : 1);
        assert.ok(behind > 0);
        if (h.id < 4) {
          assert.ok(behind < 25);
          assert.equal(side < 0, h.id < 2);
        } else if (h.id < 14) assert.ok(behind > 50 && behind < 100);
        else assert.ok(behind > 125);
      }
    }
  }
});

test('Inspect preserves negative reach, overlapping tips and signed four-channel readouts', () => {
  const hits = render();
  assert.deepEqual(hits.slice(18).map(t => [t.x, t.y]), [[138, 210], [138, 190]]);
  assert.equal(hits[1]!.value, '−0.7500');
  assert.equal(hits[7]!.value, '+0.10  −0.20  /  −0.30  +0.40');
  assert.equal(hits[17]!.value, '−3.0000');
  assert.match(hits[18]!.value, /13\.14°.*-0\.00713/);
  const together = render({left: [171, 200], right: [171, 200], size: 80});
  assert.deepEqual(together.slice(18).map(t => [t.x, t.y]), [[171, 200], [171, 200]]);
});

test('Guided letters expose only the two evaluated force channels', () => {
  const hits = render({}, true);
  assert.equal(hits.length, 18);
  assert.deepEqual(hits.slice(14).map(h => h.id), [14, 15, 18, 19]);
  assert.equal(hits[7]!.value, '+0.10  −0.20');
  assert.equal(hits[14]!.x, hits[15]!.x);
  assert.ok(hits[14]!.y < 200 && hits[15]!.y > 200);
});
