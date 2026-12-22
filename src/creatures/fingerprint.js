// What a creature does, read straight off its rule. The rule is 80 numbers in
// ten interchangeable waves, and two rules that look nothing alike can act the
// same. So the predictor never sees the 80 numbers. It sees the push a
// particle feels in 33 standard situations: how it answers a trail ahead, one
// to its left, one flowing at it, at four strengths, and empty space.

// [left tap forward, left tap sideways, right tap forward, right tap sideways]
const PATTERNS = [[1, 0, 1, 0], [-1, 0, -1, 0], [1, 0, 0, 0], [-1, 0, 0, 0], [0, 1, 0, 1], [0, 1, 0, 0], [0, 1, 0, -1], [0.7, 0.7, 0.7, -0.7]];
const STRENGTHS = [0.03, 0.12, 0.4, 1.3];
const TAPS = [[0, 0, 0, 0], ...STRENGTHS.flatMap(s => PATTERNS.map(p => p.map(v => v * s)))];
export const SETTINGS = 12;
export const FEATURES = SETTINGS + 4 * TAPS.length;

const squash = v => Math.asinh(3 * v);

/** Push along and across the heading, then slide along and across, in pixels a tick. */
export function push(c, taps = TAPS, out = new Float64Array(4 * taps.length)) {
  out.fill(0);
  const r = c.rule, n = taps.length;
  for (let i = 0; i < 10; i++) {
    const k = 8 * i, a = r[k + 4], b = r[k + 5], d = r[k + 6], e = r[k + 7];
    const p = 1.2566 * i + 3.14159 * e;
    for (let j = 0; j < n; j++) {
      const [lx, ly, rx, ry] = taps[j];
      const s = r[k] * lx + r[k + 1] * ly + r[k + 2] * rx + r[k + 3] * ry;
      const m = r[k] * rx - r[k + 1] * ry + r[k + 2] * lx - r[k + 3] * ly;
      out[4 * j] += a * (Math.sin(s + p) + Math.sin(m + p));
      out[4 * j + 1] += b * (Math.cos(s + 0.7 * p) - Math.cos(m + 0.7 * p));
      out[4 * j + 2] += d * (Math.sin(2 * s + 1.3 * p) + Math.sin(2 * m + 1.3 * p));
      out[4 * j + 3] += e * (Math.cos(2 * s + 0.5 * p) - Math.cos(2 * m + 0.5 * p));
    }
  }
  const force = 1.28 * c.globalForceMult, slide = 25.6 * c.globalForceMult * c.strafePower;
  for (let j = 0; j < n; j++) {
    out[4 * j] *= c.axialForce * force; out[4 * j + 1] *= c.lateralForce * force;
    out[4 * j + 2] *= c.axialForce * slide; out[4 * j + 3] *= c.lateralForce * slide;
  }
  return out;
}

/** `c` is a config with the world's trail settings merged in. */
export function fingerprint(c) {
  // Sensors with a negative angle sit on the other side. Ask by where the
  // trail is, not by which sensor reads it.
  const flip = c.sensorAngle < 0, g = c.sensorGain;
  const taps = TAPS.map(([a, b, d, e]) => flip ? [d * g, e * g, a * g, b * g] : [a * g, b * g, d * g, e * g]);
  const x = push(c, taps);
  const rest = x[0] / Math.max(0.03, 1 - c.drag) + x[2]; // speed in empty space
  const p = Math.min(0.999, Math.max(0.01, c.trailPersistence));
  const out = new Float64Array(FEATURES);
  out.set([Math.log(Math.max(0.02, g)), Math.cos(Math.PI * c.sensorAngle), Math.sin(Math.PI * Math.abs(c.sensorAngle)),
    Math.log(Math.max(0.05, c.sensorDistance)), 4 * c.sensorDistanceJitter, 4 * c.sensorAngleJitter, 2 * c.drag,
    Math.log(p / (1 - p)) / 2, 3 * (c.trailDiffusion - 1), squash(rest), x[0] < 0 ? 1 : 0,
    Math.log(0.01 + Math.abs(c.colorSensitivity))]);
  for (let i = 0; i < x.length; i++) out[SETTINGS + i] = squash(x[i]);
  return out;
}
