import type { Look } from './scene.ts';

const unit = (n: number) => Math.max(0, Math.min(1, n));
const stride = 10;

/** Track the identities already sampled for sound. Reproject the old point
 * with today's camera so orbiting the globe doesn't generate a landslide.
 * Compare neighbours in xyz so opposite sides cannot touch in projection. */
export class Activity {
  private readonly points: Float32Array;
  private readonly contact: Float32Array;
  private readonly old = new Float32Array(3);
  private readonly random: () => number;
  private layout: number | undefined;
  private globe = false;
  private fresh = true;
  private next = 0;
  private end = 0;
  private start = 0;
  private voice = -1;
  private crossing = false;
  private glow = .45;

  constructor(count: number, random: () => number) {
    this.points = new Float32Array(count * stride);
    this.contact = new Float32Array(count);
    this.random = random;
  }

  observe(k: number, r: Float32Array, p: number, spot: Float32Array, look: Look, dt: number, v: number, jump: number): void {
    const a = this.points, i = k * stride;
    const x = spot[0]!, y = spot[1]!, z = spot[2]!;
    const visible = look.globe ? unit(.32 + 1.3 * z) : Math.abs(x) >= 1 || Math.abs(y) >= 1 ? 0 : 1;
    let dx = r[p + 2]!, dy = r[p + 3]!, dz = 0, speed = v, turn = 0;
    if (!this.fresh && this.layout === look.layout && this.globe === !!look.globe && dt > 0 && dt < .5) {
      look.project(a[i]!, a[i + 1]!, this.old);
      const u = x - this.old[0]!, w = y - this.old[1]!, depth = z - this.old[2]!;
      // A respawn or wrap is not a fast crossing of the whole screen.
      if (u * u + w * w + depth * depth < .16) {
        dx = u; dy = w; dz = depth;
        speed = Math.hypot(dx, dy) / dt;
        if (a[i + 8]! > .005 && speed > .005)
          turn = unit(.5 - .5 * (dx * a[i + 5]! + dy * a[i + 6]! + dz * a[i + 7]!) /
            Math.max(1e-8, Math.hypot(dx, dy, dz)));
      }
    }
    const norm = Math.max(1e-8, Math.hypot(dx, dy, dz));
    a[i] = r[p]!; a[i + 1] = r[p + 1]!;
    a[i + 2] = x; a[i + 3] = y; a[i + 4] = z;
    a[i + 5] = dx / norm; a[i + 6] = dy / norm; a[i + 7] = dz / norm;
    a[i + 8] = visible * speed / (speed + .17);
    a[i + 9] = turn;
    // Opposing sensor readings are evidence of a trail crossing. On the
    // globe the probe's planar sensor approximation has less weight.
    const split = Math.hypot(r[p + 4]! - r[p + 6]!, r[p + 5]! - r[p + 7]!);
    this.contact[k] = (look.globe ? .12 : .26) * split / (split + .45) + .13 * unit(jump / 1.4);
  }

  mix(look: Look, now: number, dt: number): Float32Array {
    this.fresh = false;
    this.layout = look.layout;
    this.globe = !!look.globe;
    const a = this.points, count = this.contact.length;
    let travel = 0, lateral = 0, turn = 0, falling = 0;
    // Count each participant once. Parallel streams are much quieter than
    // colliding streams, even at identical density and speed.
    for (let k = 0; k < count; k++) {
      const i = k * stride, speed = a[i + 8]!;
      travel += speed; lateral += speed * a[i + 2]!;
      turn += speed * a[i + 9]!;
      falling += speed * Math.max(0, -a[i + 6]!);
      if (speed < .015) continue;
      for (let q = 0; q < k; q++) {
        const j = q * stride;
        if (a[j + 8]! < .015) continue;
        const dx = a[i + 2]! - a[j + 2]!, dy = a[i + 3]! - a[j + 3]!, dz = a[i + 4]! - a[j + 4]!;
        const near = 1 - (dx * dx + dy * dy + dz * dz) / .013;
        if (near <= 0) continue;
        const cos = a[i + 5]! * a[j + 5]! + a[i + 6]! * a[j + 6]! + a[i + 7]! * a[j + 7]!;
        const meeting = unit(near * (1 - cos));
        this.contact[k] = Math.max(this.contact[k]!, meeting);
        this.contact[q] = Math.max(this.contact[q]!, meeting);
      }
    }
    let encounters = 0;
    for (let k = 0; k < count; k++) encounters += this.contact[k]! * a[k * stride + 8]!;
    const motion = unit(travel / (count * (look.globe ? .48 : .86)));
    const interaction = unit(1.42 * encounters / Math.max(.01, travel));
    const swirl = unit(2 * turn / Math.max(.01, travel));
    const down = unit(falling / Math.max(.01, travel));
    const pan = lateral / Math.max(.01, travel);
    const transition = unit(look.transition ?? 0);
    const inTransit = transition > .22;
    const light = unit(look.glow ?? .45);
    this.glow += (light - this.glow) * (1 - Math.exp(-dt / .23));
    const glow = Math.min(this.glow, light + .18);
    const activity = motion * (.29 + .71 * glow);
    const layer = motion * glow;
    const out = new Float32Array(8);
    out[4] = pan; out[5] = motion; out[6] = activity; out[7] = interaction;

    // A sweep of seeds follows uncomplicated travel. Crossings bring out
    // clacks and bubbles, turns agitate the water, falls set the balls rolling.
    out[0] = layer * (.05 + .38 * transition) * (1 - .65 * interaction);
    out[1] = layer * interaction * (.085 + .16 * transition);
    out[2] = layer * (.13 + .35 * swirl + interaction * (.46 + .38 * transition));
    out[3] = layer * (.1 + .19 * down + .45 * transition) * (.56 + .44 * interaction);

    // Use a different material for each gesture, weighted by what the
    // particles are doing. Leave longer spaces while a creature is settled.
    if (inTransit && !this.crossing) this.next = now;
    this.crossing = inTransit;
    if (now >= this.next && motion > .06 && glow > .08) {
      const weights = [.75 - .48 * interaction, .10 + .28 * interaction, 1.18 + swirl + .95 * interaction,
        .56 + .72 * motion + down];
      if (this.voice >= 0) weights[this.voice]! *= .16;
      let draw = this.random() * weights.reduce((s, n) => s + n, 0);
      this.voice = weights.findIndex(w => (draw -= w) <= 0);
      this.start = now;
      this.end = now + 1.6 + this.random() * 1.9;
      this.next = this.end + (inTransit ? .1 + .45 * this.random() : 3 + 8 * this.random());
    }
    if (now < this.end && this.voice >= 0) {
      const envelope = unit(Math.min((now - this.start) * 4, (this.end - now) * 2));
      const level = this.voice === 1 ? .12 + .46 * interaction : 1;
      out[this.voice] = unit(out[this.voice]! + envelope * level * layer * (.85 + .42 * transition));
    }
    return out;
  }
}
