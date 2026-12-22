// A small rehearsal of an arrival. It runs the particle rule on the CPU with
// 659 particles and their trails on a 24 x 48 wrapping field: ride in on the
// eased creature, turn into the saved one, hold it, and turn back out. Path 27
// uses it to ask one question a formula cannot answer: does anything stop?
//
// It reproduces entityUpdate.wgsl's sensing, forces and strafe and canvas.wgsl's
// decay and blur. It leaves out gravity, hazard, walls, fences and the camera.
import { twist } from './cohort26.js';

const W = 24, H = 48, N = Math.round(600000 * W * H / 1048576);
const SCALE = 512, PX = .5 * Math.sqrt(W * H), MIN = .00005 * PX;
const SIGMA = .163, DOT = .003 * SCALE;
const DEPOSIT = (1 - Math.exp(-.25 / (SIGMA * SIGMA))) * DOT * DOT / (4 * Math.PI * SIGMA * SIGMA);
const LIMIT = 60000 * PX / SCALE;
const TAU = 2 * Math.PI;
export const WINDOW = 14;
export const MAX_COHORTS = 64;

// Linear interpolation in a table, for speed on a phone.
const TABLE = 4096, sine = new Float64Array(TABLE + TABLE / 4 + 2);
for (let i = 0; i < sine.length; i++) sine[i] = Math.sin(TAU * i / TABLE);
const K = TABLE / TAU, Q = TABLE / 4, MASK = TABLE - 1;

/** Per cohort, ten centers of four frequencies and eight wave coefficients. */
function compile(out, rule, amount, twists) {
  for (let g = 0; g < twists.length; g++) {
    const d = twists[g];
    for (let i = 0; i < 10; i++) {
      const o = 120 * g + 12 * i, r = 8 * i;
      for (let k = 0; k < 4; k++) out[o + k] = rule[r + k] * (1 + amount * d[r + k]);
      const a = rule[r + 4] + amount * d[r + 4], b = rule[r + 5] + amount * d[r + 5];
      const c = rule[r + 6] + amount * d[r + 6], e = rule[r + 7] + amount * d[r + 7];
      const p = 1.2566 * i + 3.14159 * e;
      out[o + 4] = a * Math.sin(p); out[o + 5] = a * Math.cos(p);
      out[o + 6] = b * Math.cos(.7 * p); out[o + 7] = -b * Math.sin(.7 * p);
      out[o + 8] = c * Math.sin(1.3 * p); out[o + 9] = c * Math.cos(1.3 * p);
      out[o + 10] = e * Math.cos(.5 * p); out[o + 11] = -e * Math.sin(.5 * p);
    }
  }
}

export class Field {
  /** `spread` starts the particles all over the field, otherwise in a clump. */
  constructor(seed, spread = true) {
    this.s = (Math.imul(seed, 0x9e3779b9) + 0x31415927 | 1) >>> 0;
    this.pos = new Float64Array(2 * N);
    this.vel = new Float64Array(2 * N);
    this.net = new Float64Array(2 * N);
    this.last = new Float64Array(N).fill(-1);
    this.now = new Float64Array(2 * W * H);
    this.next = new Float64Array(2 * W * H);
    this.tick = 0;
    this.compiled = null;
    const a = TAU * this.random(), vx = .16 * Math.cos(a), vy = .16 * Math.sin(a);
    for (let i = 0; i < N; i++) {
      this.pos[2 * i] = spread ? W * this.random() : W / 2 + .2 * this.random();
      this.pos[2 * i + 1] = spread ? H * this.random() : H / 2 + .2 * this.random();
      this.vel[2 * i] = MIN * (2 * this.random() - 1) + (spread ? vx : 0);
      this.vel[2 * i + 1] = MIN * (2 * this.random() - 1) + (spread ? vy : 0);
    }
  }

  random() {
    let s = this.s;
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    this.s = s >>> 0;
    return (this.s >>> 8) / 16777216;
  }

  /** One tick under `c`, a config with the world's trail settings merged in. */
  step(c, rule, twists) {
    const { pos, vel, net, now, next } = this;
    const groups = twists.length;
    if (this.compiled?.length !== 120 * groups) this.compiled = new Float64Array(120 * groups);
    compile(this.compiled, rule, c.mutationScale, twists);
    const q = this.compiled;
    const persist = Math.min(.999, Math.max(.01, c.trailPersistence));
    const deposit = DEPOSIT * (1 - persist) / persist;
    const sensor = 38.855 * c.sensorGain / SCALE;
    const force = c.globalForceMult * SCALE / 400, strafe = c.globalForceMult * SCALE / 20 * c.strafePower;
    const fa = c.axialForce * force, fl = c.lateralForce * force;
    const sa = c.axialForce * strafe, sl = c.lateralForce * strafe;
    next.fill(0);
    for (let i = 0; i < N; i++) {
      const j = 2 * i;
      let vx = vel[j], vy = vel[j + 1];
      const kick = this.random();
      let v2 = vx * vx + vy * vy;
      if (v2 < MIN * MIN) {
        vx = MIN * Math.cos(TAU * kick); vy = MIN * Math.sin(TAU * kick); v2 = MIN * MIN;
      }
      const inv = 1 / Math.sqrt(v2), hx = vx * inv, hy = vy * inv; // left is (hy, -hx)
      const angle = (c.sensorAngle + c.sensorAngleJitter * (2 * this.random() - 1)) * Math.PI;
      const dist = .005 * SCALE * (c.sensorDistance + 5 * c.sensorDistanceJitter * (2 * this.random() - 1));
      const ca = Math.cos(angle) * dist, sn = Math.sin(angle) * dist;
      const mx = pos[j] + hx * ca, my = pos[j + 1] + hy * ca;
      this.tap(mx + hy * sn, my - hx * sn);
      const lx = (hx * this.tx + hy * this.ty) * sensor, ly = (hy * this.tx - hx * this.ty) * sensor;
      this.tap(mx - hy * sn, my + hx * sn);
      const rx = (hx * this.tx + hy * this.ty) * sensor, ry = (hy * this.tx - hx * this.ty) * sensor;
      let f0 = 0, f1 = 0, s0 = 0, s1 = 0;
      const base = 120 * Math.floor(groups * i / N);
      for (let k = 0; k < 10; k++) {
        const o = base + 12 * k;
        const q0 = q[o], q1 = q[o + 1], q2 = q[o + 2], q3 = q[o + 3];
        let t = (q0 * lx + q1 * ly + q2 * rx + q3 * ry) * K, n = Math.floor(t);
        t -= n; n &= MASK;
        const as = sine[n] + t * (sine[n + 1] - sine[n]), ac = sine[n + Q] + t * (sine[n + Q + 1] - sine[n + Q]);
        t = (q0 * rx - q1 * ry + q2 * lx - q3 * ly) * K; n = Math.floor(t);
        t -= n; n &= MASK;
        const bs = sine[n] + t * (sine[n + 1] - sine[n]), bc = sine[n + Q] + t * (sine[n + Q + 1] - sine[n + Q]);
        f0 += q[o + 4] * (ac + bc) + q[o + 5] * (as + bs);
        f1 += q[o + 6] * (ac - bc) + q[o + 7] * (as - bs);
        const a2 = ac * ac - as * as, a3 = 2 * ac * as, b2 = bc * bc - bs * bs, b3 = 2 * bc * bs;
        s0 += q[o + 8] * (a2 + b2) + q[o + 9] * (a3 + b3);
        s1 += q[o + 10] * (a2 - b2) + q[o + 11] * (a3 - b3);
      }
      const nx = vx * c.drag + hx * f0 * fa + hy * f1 * fl;
      const ny = vy * c.drag + hy * f0 * fa - hx * f1 * fl;
      const dx = nx + hx * s0 * sa + hy * s1 * sl;
      const dy = ny + hy * s0 * sa - hx * s1 * sl;
      if (!(dx * dx + dy * dy < 1e12)) return false;
      vel[j] = nx; vel[j + 1] = ny;
      net[j] += dx; net[j + 1] += dy;
      let x = pos[j] + dx, y = pos[j + 1] + dy;
      x -= W * Math.floor(x / W); y -= H * Math.floor(y / H);
      pos[j] = x; pos[j + 1] = y;
      const r = SIGMA * DOT * Math.sqrt(-Math.log(Math.max(1e-7, this.random()))), z = TAU * this.random();
      let u = Math.floor(x + r * Math.cos(z)) % W, w = Math.floor(y + r * Math.sin(z)) % H;
      if (u < 0) u += W;
      if (w < 0) w += H;
      const cell = 2 * (w * W + u);
      next[cell] += nx * deposit; next[cell + 1] += ny * deposit;
    }
    const d = Math.min(1, Math.max(.001, c.trailDiffusion));
    const core = Math.pow(5, -d * d), side = .25 * (1 - core) * persist, center = core * persist;
    for (let y = 0; y < H; y++) {
      const up = 2 * W * ((y + 1) % H), down = 2 * W * ((y + H - 1) % H), row = 2 * W * y;
      for (let x = 0; x < W; x++) {
        const e = 2 * ((x + 1) % W), w = 2 * ((x + W - 1) % W), m = 2 * x;
        for (let k = 0; k < 2; k++) {
          const v = next[row + m + k] + now[row + m + k] * center +
            (now[up + m + k] + now[down + m + k] + now[row + e + k] + now[row + w + k]) * side;
          next[row + m + k] = v > LIMIT ? LIMIT : v < -LIMIT ? -LIMIT : v;
        }
      }
    }
    this.now = next; this.next = now;
    this.tick++;
    return true;
  }

  tap(x, y) {
    x -= .5; y -= .5;
    let i = Math.floor(x), j = Math.floor(y);
    x -= i; y -= j;
    i %= W; if (i < 0) i += W;
    j %= H; if (j < 0) j += H;
    const u = i + 1 === W ? 0 : i + 1, h = j + 1 === H ? 0 : j + 1, t = this.now;
    const a = 2 * (j * W + i), b = 2 * (j * W + u), c = 2 * (h * W + i), d = 2 * (h * W + u);
    const p = (1 - x) * (1 - y), q = x * (1 - y), r = (1 - x) * y, s = x * y;
    this.tx = p * t[a] + q * t[b] + r * t[c] + s * t[d];
    this.ty = p * t[a + 1] + q * t[b + 1] + r * t[c + 1] + s * t[d + 1];
  }

  /**
   * Close a 14-tick window. Per cohort: the share that went less than a pixel,
   * and the share that was traveling in the last window and is not in this one.
   */
  close(groups) {
    let still = 0, stop = 0, all = 0, allStop = 0;
    for (let g = 0; g < groups; g++) {
      const from = Math.ceil(g * N / groups), to = Math.ceil((g + 1) * N / groups);
      let a = 0, b = 0;
      for (let i = from; i < to; i++) {
        const d = Math.hypot(this.net[2 * i], this.net[2 * i + 1]);
        if (d < 1) { a++; if (this.last[i] > 2) b++; }
        this.last[i] = d;
      }
      all += a; allStop += b;
      if (to > from) { still = Math.max(still, a / (to - from)); stop = Math.max(stop, b / (to - from)); }
    }
    this.net.fill(0);
    return { still, stop, all: all / N, allStop: allStop / N };
  }
}

export const twistsFor = (seed, cohorts) => Array.from({ length: Math.max(1, cohorts) }, (_, g) => twist(seed, g));
export const PARTICLES = N;
