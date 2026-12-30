/** A screen-space explanation of one measured update. No simulation runs here. */
import type { InspectSnapshot } from './particleSystem/inspection.ts';

type Signals = Pick<InspectSnapshot, 'inputs' | 'terms' | 'rule' | 'outputs' | 'angle' | 'distance'> & {
  guided?: boolean;
};

type Vector = readonly [number, number];
export interface InspectDiagramData {
  x: number;
  y: number;
  /** Forward direction in screen radians. Size is the length behind the particle in CSS pixels. */
  heading: number;
  size: number;
  left: Vector;
  right: Vector;
  /** Optional projected flow directions, relative to each sample. */
  leftFlow?: Vector;
  rightFlow?: Vector;
  /** The projected tangent frame can be reflected on a curved surface. */
  flipped?: boolean;
  sample: Signals;
  selected?: number;
}

export interface InspectHit {
  id: number;
  x: number;
  y: number;
  radius: number;
  label: string;
  value: string;
}

const TAU = Math.PI * 2;
const mint = '#5fffe2';
const blue = '#66bdff';
const lilac = '#c49aff';
const gold = '#ffc06f';
const coral = '#ff8d7b';
const ink = '#060b1a';
const white = '#f2faff';
const inputs = ['Left · forward flow', 'Left · sideways flow', 'Right · forward flow', 'Right · sideways flow'];
const outputs = ['Forward force', 'Sideways force', 'Forward shift', 'Sideways shift'];
const signed = (v: number, digits = 4): string => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(digits);
const level = (x: number, half = .5): number => Math.abs(x) / (half + Math.abs(x));
const laneColor = (lane: number): string => lane % 2 === 0 ? gold : coral;

// +x points along the velocity. The particle itself is at the origin.
// Positions describe the diagram alone. The antennae use the actual camera projection.
const fullNodes = Array.from({length: 18}, (_, id) => {
  if (id >= 4 && id < 14) {
    const row = (id - 4) % 5 - 2;
    return {
      x: -.5 + (id < 9 ? 1 : -1) * (.073 + .012 * row * row),
      y: row * .104, color: lilac,
    };
  }
  const i = id < 4 ? id : id - 14;
  const inset = i === 0 || i === 3 ? .143 : .083;
  return {
    x: id < 4 ? -inset : inset - 1,
    y: (i - 1.5) * .12, color: id >= 14 ? laneColor(i) : i < 2 ? mint : blue,
  };
});

// Guided letters evaluate only the two force channels.
const guidedNodes = [
  ...fullNodes.slice(0, 14),
  {x: -.917, y: -.072, color: gold},
  {x: -.917, y: .072, color: coral},
];

export function describe(sample: Signals, id: number): Pick<InspectHit, 'label' | 'value'> {
  if (id < 4) return {label: inputs[id]!, value: signed(sample.inputs[id]!)};
  if (id < 14) {
    const k = (id - 4) * 4;
    const part = (offset: number) => signed(sample.terms[k + offset]!, 2);
    if (sample.guided) {
      return {label: 'Unit ' + (id - 3) + ' · force', value: part(0) + '  ' + part(1)};
    }
    return {
      label: 'Unit ' + (id - 3) + ' · force / shift',
      value: part(0) + '  ' + part(1) + '  /  ' + part(2) + '  ' + part(3),
    };
  }
  if (id < 18) return {label: outputs[id - 14]!, value: signed(sample.outputs[id - 14]!)};
  const angle = (id === 18 ? 1 : -1) * sample.angle * 180 / Math.PI;
  return {
    label: id === 18 ? 'Left antenna' : 'Right antenna',
    value: signed(angle, 2) + '° · ' + sample.distance.toFixed(5) + ' world units',
  };
}

export function drawInspectDiagram(
  ctx: CanvasRenderingContext2D, data: InspectDiagramData,
): InspectHit[] {
  const {x, y, size: s, heading, left, right, sample, selected} = data;
  if (!(s > 0) || !Number.isFinite(s + x + y + heading)) return [];
  const fx = Math.cos(heading), fy = Math.sin(heading), flip = data.flipped ? -1 : 1;
  const nodes = sample.guided ? guidedNodes : fullNodes;
  const channels = sample.guided ? 2 : 4;
  const alpha = ctx.globalAlpha;
  const width = Math.min(1.8, Math.max(.75, s / 210));
  const radius = Math.min(.039 * s, Math.max(3, .029 * s));
  const hits: InspectHit[] = [];
  const circle = (u: number, v: number, r: number) => {
    ctx.beginPath();
    ctx.arc(u, v, r, 0, TAU);
  };
  const stroke = (color: string, w: number, opacity: number) => {
    ctx.lineWidth = w;
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha * opacity;
    ctx.stroke();
  };
  const fill = (color: string | CanvasGradient, opacity: number) => {
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha * opacity;
    ctx.fill();
  };
  const line = (u: number, v: number, U: number, V: number) => {
    ctx.beginPath();
    ctx.moveTo(u, v);
    ctx.lineTo(U, V);
  };
  const glow = (u: number, v: number, r: number, color: string, opacity: number) => {
    const g = ctx.createRadialGradient(u, v, 0, u, v, r);
    g.addColorStop(0, color);
    g.addColorStop(1, color + '00');
    ctx.fillStyle = g;
    ctx.globalAlpha = alpha * opacity;
    ctx.fillRect(u - r, v - r, 2 * r, 2 * r);
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.scale(1, flip);
  // A soft, local backing keeps the field visible to either side of the diagram.
  ctx.save();
  ctx.translate(-s / 2, 0);
  ctx.scale(s, s);
  const backing = ctx.createLinearGradient(0, -.33, 0, .33);
  backing.addColorStop(0, '#070d2000');
  backing.addColorStop(.2, '#070d20db');
  backing.addColorStop(.8, '#070d20db');
  backing.addColorStop(1, '#070d2000');
  ctx.beginPath();
  ctx.roundRect(-.503, -.33, 1.006, .66, .294);
  fill(backing, .88);
  ctx.restore();

  // Every Fourier center is evaluated on both the direct and mirrored input.
  // The two frequency lanes that multiply one reading differ by the L/R swap.
  for (let j = 0; j < 10; j++) {
    const center = nodes[4 + j]!;
    for (let lane = 0; lane < 4; lane++) {
      const f = sample.rule[8 * j + lane]!, mirrored = sample.rule[8 * j + (lane ^ 2)]!;
      const energy = Math.abs(sample.inputs[lane]!) * Math.hypot(f, mirrored) * Math.SQRT1_2;
      for (const output of [false, true]) {
        if (output && lane >= channels) continue;
        const id = output ? 14 + lane : lane;
        const outer = nodes[id]!;
        const power = level(output ? sample.terms[j * 4 + lane]! : energy);
        const active = selected === id || selected === 4 + j;
        const muted = selected != null && selected >= 0 && selected < 18 && !active;
        const mid = (outer.x + center.x) * .5 * s;
        ctx.beginPath();
        ctx.moveTo(outer.x * s, outer.y * s);
        ctx.bezierCurveTo(mid, outer.y * s, mid, center.y * s, center.x * s, center.y * s);
        stroke(outer.color, width * (.64 + .81 * power + (active ? .4 : 0)),
          (muted ? .32 : 1) * (.064 + .49 * power + (active ? .28 : 0)));
      }
    }
  }
  // Connect each measured sample to both of its channels. A negative reach or
  // a foreshortened projection can put the tips inside the body, even at its rear.
  for (let i = 0; i < 4; i++) {
    const node = nodes[i]!;
    const power = level(sample.inputs[i]!);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(-.053 * s, node.y * s * .37, node.x * s, node.y * s);
    stroke(node.color, width * (1.08 + .85 * power), .42 + .53 * power);
  }

  for (let id = 0; id < nodes.length; id++) {
    const node = nodes[id]!, u = node.x * s, v = node.y * s;
    const hidden = id >= 4 && id < 14;
    const k = (id - 4) * 4, c = sample.terms;
    const value = hidden
      ? Math.hypot(c[k]!, c[k + 1]!, sample.guided ? 0 : c[k + 2]!, sample.guided ? 0 : c[k + 3]!) / Math.sqrt(channels)
      : id < 4 ? sample.inputs[id]! : sample.outputs[id - 14]!;
    const power = level(value, hidden ? .37 : id < 4 ? .55 : 1.05);
    const focused = selected === id || (id < 4 && selected === 18 + (id >> 1));
    const r = radius * (.79 + .26 * power);
    hits.push({
      id, x: x + fx * u - fy * flip * v, y: y + fy * u + fx * flip * v,
      radius: Math.max(12, r * 1.65), ...describe(sample, id),
    });
    glow(u, v, 3.4 * r, node.color, .075 + .49 * power);
    circle(u, v, r);
    fill(ink, 1);
    fill(node.color, .12 + .83 * power);
    stroke(node.color, width, .58 + .42 * power);
    if (hidden) {
      // Each unit has a vector of contributions. Show each lane, clockwise
      // from the top, around a core lit by their root mean square.
      circle(u, v, r * (.2 + .45 * power));
      fill(white, .16 + .8 * power);
      for (let i = 0; i < channels; i++) {
        const lane = c[k + i]!, a = i * TAU / channels - Math.PI / 2;
        const span = level(lane) * (TAU / channels - .22);
        if (span < .01) continue;
        const start = lane > 0 ? a + .11 : a + TAU / channels - .11 - span;
        ctx.beginPath();
        ctx.arc(u, v, r * 1.28, start, start + span);
        stroke(laneColor(i), width * 1.2, .48 + .48 * level(lane));
      }
    } else if (r > 3 && value !== 0) {
      // Keep the sign upright on screen as the particle turns.
      ctx.save();
      ctx.translate(u, v);
      ctx.scale(1, flip);
      ctx.rotate(-heading);
      const arm = .48 * r;
      line(-arm, 0, arm, 0);
      if (value > 0) {
        ctx.moveTo(0, -arm);
        ctx.lineTo(0, arm);
      }
      stroke(power > .53 ? ink : white, Math.max(1, r * .2), .94);
      ctx.restore();
    }
    if (focused) {
      circle(u, v, r * 1.57);
      stroke(white, 1.25 * width, .96);
    }
  }
  ctx.restore();

  // Draw the feelers in absolute screen coordinates. Do not enforce a minimum
  // separation, constant angle or any relationship to the size of the diagram.
  ctx.save();
  ctx.lineCap = 'round';
  const gap = Math.hypot(left[0] - right[0], left[1] - right[1]);
  const ring = Math.max(2.8, Math.min(8, radius * .88, gap * .34));
  for (let side = 0; side < 2; side++) {
    const id = 18 + side, color = side === 0 ? mint : blue;
    const [u, v] = side === 0 ? left : right;
    const flow = side === 0 ? data.leftFlow : data.rightFlow;
    if (!Number.isFinite(u + v)) continue;
    const power = level(Math.hypot(sample.inputs[2 * side]!, sample.inputs[2 * side + 1]!), .72);
    const focused = selected === id || (selected != null && selected >= 0 && (selected >> 1) === side);
    hits.push({id, x: u, y: v, radius: Math.max(14, ring * 1.8), ...describe(sample, id)});
    line(x, y, u, v);
    stroke(ink, width * 3.8, .75);
    stroke(color, width * (1.1 + .93 * power), .64 + .36 * power);
    if (flow && power > 0) {
      const len = Math.hypot(flow[0], flow[1]);
      if (len > 1e-9 && Number.isFinite(len)) {
        const k = power * Math.min(s * .13, 34) / len;
        const tx = u + flow[0] * k, ty = v + flow[1] * k;
        line(u, v, tx, ty);
        stroke(ink, width * 3.4, .7);
        stroke(color, width * 1.7, .95);
        circle(tx, ty, width * 1.38);
        fill(white, .86);
      }
    }
    glow(u, v, ring * 3.3, color, .10 + .57 * power);
    circle(u, v, ring);
    stroke(ink, width * 3.7, .83);
    stroke(color, width * 1.7, .66 + .34 * power);
    circle(u, v, ring * (.23 + .38 * power));
    fill(white, .47 + .53 * power);
    if (focused) {
      circle(u, v, ring * 1.56);
      stroke(white, width, .94);
    }
  }
  // Leave the actual particle visible at the root of both sensor lines.
  circle(x, y, width * 3.3);
  stroke(ink, width * 3, .75);
  stroke(white, width * 1.35, .95);
  ctx.restore();
  return hits;
}
