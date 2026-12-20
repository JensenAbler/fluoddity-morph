// One encoder for proposed and observed controller sequences. Sensor values
// on both sides of an empty trail approximate the different surroundings
// of strays and dense groups. Include signed travel: strafe is not velocity.
import { response } from './motionWindow.js';

function local(c, tap, starts) {
  const [a, slide] = response(c, tap * c.sensorGain);
  let still = 0, flips = 0, displacement = 0;
  for (let speed of starts) {
    let dir = 1, x = 0;
    for (let i = 0; i < 14; ++i) {
      const next = c.drag * speed + a;
      x += dir * (next + slide);
      if (next < 0) { dir *= -1; flips++; }
      speed = Math.abs(next);
    }
    displacement += Math.tanh(x / 4);
    still += 1 / (1 + x*x);
  }
  const n = starts.length;
  return [Math.tanh(8*a), Math.tanh(slide), displacement/n,
    still/n, flips/(7*n), Math.tanh(4*(slide+a/Math.max(0.12, 1-c.drag)))];
}

export function encode(c, starts = [0.04, 0.3, 0.9]) {
  const out = [];
  for (const tap of [0, -0.03, 0.03, -0.15, 0.15, -0.5, 0.5]) {
    out.push(...local(c, tap, starts));
  }
  out.push(Math.tanh(c.sensorGain/5), Math.sin(c.sensorAngle),
    Math.tanh(c.sensorDistance/5), Math.tanh(c.globalForceMult), c.drag,
    Math.tanh(c.strafePower), Math.tanh(c.axialForce), Math.tanh(c.lateralForce),
    Math.tanh(c.sensorAngleJitter), Math.tanh(c.sensorDistanceJitter),
    c.trailPersistence, c.trailDiffusion, Math.tanh(c.mutationScale*4));
  return out;
}

export function interval(before, now) {
  // Signed changes distinguish coming out of rest from entering it.
  const x = now.slice();
  for (let i=0; i<18; i++) x.push(Math.tanh(2*(now[i]-before[i])));
  return x;
}

const dot = (row, x) => {
  let s = row[x.length];
  for (let i=0; i<x.length; i++) s += row[i]*x[i];
  return s;
};

// Shared hidden layer. Four movement fractions, one trail proxy, and
// two preference logits. Fit the last two on entire marked windows.
export function forward(net, x) {
  const h = net.hidden.map(r => Math.tanh(dot(r,x)));
  const z = net.output.map(r => dot(r,h));
  const y = z.map(v => 1/(1+Math.exp(-v)));
  return { h, z, y };
}

// Pool logits rather than classifying all moments in a complaint as bad.
// A halt can be short and precede a tap. Noise matters more when persistent.
export function pool(rows, k) {
  const alpha = k === 5 ? 0.8 : 0.2;
  let peak = 0, mean = 0;
  rows.forEach(({ z }, i) => {
    if (z[k] > rows[peak].z[k]) peak = i;
    mean += z[k] / rows.length;
  });
  const logit = alpha*rows[peak].z[k] + (1-alpha)*mean;
  return { risk: 1/(1+Math.exp(-logit)), peak, alpha };
}
