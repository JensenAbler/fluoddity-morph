import { normalAt, type Reading, type Scene } from './inspectLens.ts';
import { uvToWorld, worldToUv, type Vec2 } from './particleSystem/coords.ts';

type Normal = Reading['normal'];
type Pair = Reading['pos'];
const mix = (a: number, b: number, t: number) => a + t * (b - a);

function turn(a: number, b: number, t: number): number {
  const delta = b - a;
  return a + t * Math.atan2(Math.sin(delta), Math.cos(delta));
}

function wrapped(a: number, b: number, t: number): number {
  const u = a + (b - a - Math.round(b - a)) * t;
  return u - Math.floor(u);
}

// Inverse of normalAt, matching sphere_uv in surface.wgsl even across chart folds.
function sphereUv([x, y, z]: Normal): Vec2 {
  const r = Math.hypot(x, y) / Math.sqrt(1 + Math.abs(z));
  const k = Math.atan2(Math.abs(y), Math.abs(x)) * 2 / Math.PI;
  const a = (1 - k) * r, b = k * r;
  return [.5 + (x < 0 ? -.5 : .5) * (z < 0 ? 1 - b : a),
          .5 + (y < 0 ? -.5 : .5) * (z < 0 ? 1 - a : b)];
}

function basis([x, y, z]: Readonly<Normal>): [number, number, number] {
  const r = Math.hypot(x, y);
  const u = r > 1e-12 ? x / r : 1, v = r > 1e-12 ? y / r : 0;
  const h = 1 - z;
  return [1 - h * u * u, -h * u * v, 1 - h * v * v];
}

// Measure both headings in the intermediate tangent plane before finding
// their shortest rotation. This keeps the antennae continuous near the poles.
function transport(from: Readonly<Normal>, to: Normal, velocity: Pair): Pair {
  const [ax, ay, az] = from;
  const [bx, by, bz] = to;
  const [s, t, u] = basis(from);
  const [v, w] = velocity;
  const x = s * v + t * w, y = t * v + u * w, z = -ax * v - ay * w;
  const dx = ax + bx, dy = ay + by, dz = az + bz;
  const k = 2 * (x * bx + y * by + z * bz) / Math.max(1e-16, dx * dx + dy * dy + dz * dz);
  const X = x - k * dx, Y = y - k * dy, Z = z - k * dz;
  const [p, q, r] = basis(to);
  return [p * X + q * Y - bx * Z, q * X + r * Y - by * Z];
}

/** Render only. Never feed an intermediate pose or signal back into the rule. */
export function blendReading(a: Reading | null, b: Reading, t: number, scene: Scene,
                             pose?: Pick<Reading,'pos'|'vel'> | null): Reading {
  // An unobserved previous decision cannot supply signals. Use only its pose
  // until the new target has two measured decisions of its own.
  if (!a && pose && t<1) {
    a = {...b, frame:b.frame-1, pos:pose.pos, vel:pose.vel};
    t = Math.max(1e-12,t);
  }
  if (!a || a.index !== b.index || b.frame !== a.frame + 1 || a.slot !== b.slot ||
      a.cohort !== b.cohort || !!a.guided !== !!b.guided || !(t < 1)) return b;
  if (t <= 0) return a;

  let pos: Pair, normal = b.normal, v0 = a.vel, v1 = b.vel;
  const orbit = scene.state.sphere;
  if (orbit.spherical) {
    const n = normalAt(worldToUv(a.pos, scene.canvas));
    const m = normalAt(worldToUv(b.pos, scene.canvas));
    const x = mix(n[0], m[0], t), y = mix(n[1], m[1], t), z = mix(n[2], m[2], t);
    const r = Math.hypot(x, y, z);
    if (r < 1e-8) return b;
    normal = [x / r, y / r, z / r];
    pos = [...uvToWorld(sphereUv(normal), scene.canvas)];
    v0 = transport(n, normal, a.vel);
    v1 = transport(m, normal, b.vel);
  } else if (scene.wrap || orbit.toroidal) {
    const u = worldToUv(a.pos, scene.canvas), v = worldToUv(b.pos, scene.canvas);
    pos = [...uvToWorld([wrapped(u[0], v[0], t), wrapped(u[1], v[1], t)], scene.canvas)];
  } else {
    pos = [mix(a.pos[0], b.pos[0], t), mix(a.pos[1], b.pos[1], t)];
  }

  const heading = turn(Math.atan2(v0[1], v0[0]), Math.atan2(v1[1], v1[0]), t);
  const speed = mix(Math.hypot(...v0), Math.hypot(...v1), t);
  const angle = turn(a.angle, b.angle, t);
  const distance = mix(a.distance, b.distance, t);
  const along = (dir: number, len: number): Pair => [len * Math.cos(dir), len * Math.sin(dir)];
  // Guided reflects the controller's Y axis before display.
  const left = b.guided ? angle : -angle;
  const signals = (from: Float32Array, to: Float32Array) =>
    to.map((value, i) => mix(from[i]!, value, t));
  return {
    ...b, pos, normal, vel: along(heading, speed), angle, distance,
    leftOffset: along(heading + left, distance), rightOffset: along(heading - left, distance),
    inputs: signals(a.inputs, b.inputs), terms: signals(a.terms, b.terms),
    outputs: signals(a.outputs, b.outputs),
  };
}
