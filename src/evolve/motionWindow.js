// A short local prediction, in studio pixels. The symmetric part of
// entityUpdate.wgsl gives the forward acceleration and forward strafe.
// Negative acceleration can flip the heading on alternate ticks, even
// while strafe makes the instantaneous speed look large.
export function response(c, tap = 0) {
  const r = c.rule;
  let drive = 0, slide = 0;
  for (let i = 0; i < 10; i++) {
    const k = 8 * i, offset = 1.2566 * i + 3.14159 * r[k + 7];
    const phase = tap * (r[k] + r[k + 2]);
    drive += 2 * r[k + 4] * Math.sin(phase + offset);
    slide += 2 * r[k + 6] * Math.sin(2 * phase + 1.3 * offset);
  }
  const scale = 512 * c.globalForceMult * c.axialForce;
  return [scale * drive / 400, scale * c.strafePower * slide / 20, drive];
}

// No names, path IDs, absolute hue or position. Compare 14 ticks on each
// of several starting motions, including a slow incoming field. Estimate
// displacement separately from distance travelled so slow glides survive.
export function motionWindow(c, starts = [0.04, 0.3, 0.9], tap = 0) {
  const [a, z] = response(c, tap);
  let locked = 0, returning = 0, flips = 0;
  for (let v of starts) {
    let x = 0, walked = 0, heading = 1;
    for (let t = 0; t < 14; ++t) {
      const next = c.drag * v + a;
      x += (next + z) * heading;
      walked += Math.abs(next + z);
      if (next < 0) { heading *= -1; flips++; }
      v = Math.abs(next);
    }
    locked += Math.max(0, 1 - Math.abs(x));
    returning += (walked - Math.abs(x)) / (0.25 + walked);
  }
  const n = starts.length;
  return [Math.tanh(8 * a), locked / n, returning / n, flips / (14 * n)];
}

export function predict(net, x) {
  const dot = (row, input) => input.reduce((v, a, i) => v + a * row[i], row[input.length]);
  const h = net.hidden.map(row => Math.tanh(dot(row, x)));
  return 1 / (1 + Math.exp(-dot(net.output, h)));
}

// Minimum-norm correction of one Fourier amplitude lane.
export function project(c, scale, need, lane, envelope, limit = lane === 4 ? 1.65 : 0.9) {
  if (!need || !envelope || Math.abs(scale) < 1e-6) return c;
  const rule = c.rule.slice(), grad = [];
  let norm = 0;
  for (let i = 0; i < 10; i++) {
    const g = 2 * Math.sin((lane === 4 ? 1 : 1.3) * (1.2566 * i + 3.14159 * rule[8 * i + 7]));
    norm += g * g;
    grad.push(g);
  }
  const gain = Math.sign(scale * need) * envelope * Math.min(
    limit / Math.sqrt(norm + 1e-6),
    Math.abs(need) / (Math.abs(scale) * norm + 0.0001));
  for (let i = 0; i < 10; i++) rule[8 * i + lane] += gain * grad[i];
  return { ...c, rule };
}
