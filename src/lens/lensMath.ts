/**
 * LENS: Fluoddity's physics, written out as equations you can read and poke.
 *
 * This file is the arithmetic behind lens.html. It is a CPU mirror of the
 * parts of `entityUpdate.wgsl` and `canvas.wgsl` the page shows, small enough
 * to check by eye. `lensMath.test.ts` pins it against the shader two ways:
 * the numbers (against `think`, the brain mirror the sound already trusts)
 * and the text (every SOURCE line below must still be in the shader, so if
 * the physics changes, LENS fails a test instead of quietly lying).
 *
 * Pure: no DOM, no GPU.
 */

/** Floats in one rule: ten neurons ("centers") of frequency xyzw, amplitude xyzw. */
export const NEURONS = 10;
export const RULE_FLOATS = NEURONS * 8;

export type Vec2 = [number, number];
export type Vec4 = [number, number, number, number];

/**
 * One neuron's answer to the four senses: `fourier_term` in entityUpdate.wgsl.
 * phase = k·s, offset = 1.2566·i + π·a.w, out = a ⊙ [sin, cos, sin 2x, cos 2x].
 */
export function neuron(rule: ArrayLike<number>, i: number, s: ArrayLike<number>, out: Float64Array): void {
  const c = i * 8;
  const phase = s[0]! * rule[c]! + s[1]! * rule[c + 1]! + s[2]! * rule[c + 2]! + s[3]! * rule[c + 3]!;
  const offset = 2 * i * 0.6283 + rule[c + 7]! * 3.14159;
  out[0] = rule[c + 4]! * Math.sin(phase + offset);
  out[1] = rule[c + 5]! * Math.cos(phase + offset * 0.7);
  out[2] = rule[c + 6]! * Math.sin(phase * 2 + offset * 1.3);
  out[3] = rule[c + 7]! * Math.cos(phase * 2 + offset * 0.5);
}

/**
 * The whole brain B(s): the sum of the neurons that are switched on.
 * `on` lets the page mute a neuron to see what it was doing; a muted neuron is
 * removed outright (zeroing its amplitudes would also move its phase offset).
 */
export function brain(rule: ArrayLike<number>, s: ArrayLike<number>, on?: ArrayLike<boolean>): Vec4 {
  const sum: Vec4 = [0, 0, 0, 0];
  const term = new Float64Array(4);
  for (let i = 0; i < NEURONS; i++) {
    if (on && !on[i]) continue;
    neuron(rule, i, s, term);
    sum[0] += term[0]!; sum[1] += term[1]!; sum[2] += term[2]!; sum[3] += term[3]!;
  }
  return sum;
}

/**
 * The mirrored senses: left and right sensors swapped, and each one's
 * sideways part negated -- `black_box_pair(L, R, y_reflect(R), y_reflect(L))`.
 */
export function mirrorSenses(s: ArrayLike<number>): Vec4 {
  return [s[2]!, -s[3]!, s[0]!, -s[1]!];
}

export interface Behavior {
  /** Push on velocity, in the particle's own frame: [forward, left]. */
  force: Vec2;
  /** Hop on position, same frame. */
  strafe: Vec2;
}

/**
 * calculate_entity_behavior, in the particle's frame and before the axial and
 * lateral multipliers. The brain runs twice -- as is and mirrored -- and the
 * mirrored answer is reflected back before adding, which is what cancels any
 * preference for turning one way.
 */
export function localBehavior(rule: ArrayLike<number>, s: ArrayLike<number>, on?: ArrayLike<boolean>): Behavior {
  const base = brain(rule, s, on);
  const mirror = brain(rule, mirrorSenses(s), on);
  return {
    force: [base[0] + mirror[0], base[1] - mirror[1]],
    strafe: [base[2] + mirror[2], base[3] - mirror[3]],
  };
}

/** The numbers from a saved config that the equations use. */
export interface Knobs {
  gain: number;
  angle: number;
  distance: number;
  globalMult: number;
  drag: number;
  strafePower: number;
  axial: number;
  lateral: number;
  hazard: number;
  cohorts: number;
  mutationScale: number;
  gravityForce: number;
  gravityStrafe: number;
  gravityTrails: number;
  trailWeight: number;
  persistence: number;
  diffusion: number;
}

/**
 * The behavior scaled into motion, still in the particle's frame, per unit of
 * 1/sqrt(world size): force × global / 400 and strafe × global / 20, each split
 * into its forward part (× axial) and sideways part (× lateral).
 */
export function scaledBehavior(b: Behavior, k: Pick<Knobs, 'axial' | 'lateral' | 'globalMult'>): Behavior {
  const f = k.globalMult / 400, h = k.globalMult / 20;
  return {
    force: [b.force[0] * k.axial * f, b.force[1] * k.lateral * f],
    strafe: [b.strafe[0] * k.axial * h, b.strafe[1] * k.lateral * h],
  };
}

/** The gravity sliders' curve: `gravity_expand`. Dead below 0.05, 0.5 at full, four decades of range. */
export function gravityExpand(c: number): number {
  const cc = Math.max(-1, Math.min(1, c));
  const a = Math.abs(cc);
  if (a <= 0.05) return 0;
  return Math.sign(cc) * 0.5 * Math.pow(10, 4 * (a - 1));
}

/** Centre weight of the trail blur's five-tap cross (canvas.wgsl). Higher means less spreading. */
export function diffusionWeight(d: number): number {
  const dd = Math.max(0.001, Math.min(1, d));
  return 4 / (Math.pow(5, dd * dd) - 1);
}

/** Steps for an untouched trail to fade to half: P^n = 1/2. */
export function trailHalfLife(p: number): number {
  const pp = Math.max(1e-2, Math.min(0.999, p));
  return Math.log(0.5) / Math.log(pp);
}

/** The speed a steady push settles at once drag balances it: |F| / (1 - drag). */
export function terminalSpeed(push: number, drag: number): number {
  return drag >= 1 ? Infinity : push / (1 - drag);
}

/** Steps for velocity to lose half of itself with no push: drag^n = 1/2. */
export function dragHalfLife(drag: number): number {
  if (drag <= 0) return 0;
  if (drag >= 1) return Infinity;
  return Math.log(0.5) / Math.log(drag);
}

/** Read the knobs out of one saved config (version 9 shape), with the app's defaults for gaps. */
export function knobsFrom(config: Record<string, any>, world: Record<string, any> | undefined): Knobs {
  const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const sensor = config['sensor'] ?? {}, force = config['force'] ?? {}, misc = config['misc'] ?? {};
  const force2 = config['force2'] ?? {}, misc3 = config['misc3'] ?? {};
  return {
    gain: n(sensor.gain, 1),
    angle: n(sensor.angle, 0),
    distance: n(sensor.distance, 1),
    mutationScale: n(sensor.mutation_scale, 0),
    globalMult: n(force.global_mult, 1),
    drag: n(force.drag, 0.5),
    strafePower: n(force.strafe, 0),
    axial: n(force.axial, 1),
    lateral: n(misc.lateral, 1),
    hazard: n(misc.hazard_rate, 0),
    cohorts: n(misc.cohorts, 1),
    gravityForce: n(force2.gravity_force, 0),
    gravityStrafe: n(force2.gravity_strafe, 0),
    gravityTrails: n(misc3.gravity_trails, 0),
    trailWeight: n(misc3.trail_weight, 1),
    persistence: n(world?.['trail_persistence'], 0.9),
    diffusion: n(world?.['trail_diffusion'], 1),
  };
}

/**
 * The shader lines each equation on the page is read from. The test requires
 * every one to still be in its file, verbatim.
 */
export const SOURCE: Record<string, { file: 'entityUpdate.wgsl' | 'canvas.wgsl'; lines: string[] }> = {
  hazard: { file: 'entityUpdate.wgsl', lines: [
    'let hazard_hit = step_hazard(config)',
  ] },
  sensors: { file: 'entityUpdate.wgsl', lines: [
    'let sample_dist = 1.0 / sqrt_world_size * 0.005 * distance;',
    'let left_sensor_offset = pR(orientation * sample_dist, angle * PI);',
    'let right_sensor_offset = pR(orientation * sample_dist, -angle * PI);',
  ] },
  reading: { file: 'entityUpdate.wgsl', lines: [
    '-gravity_expand(cfg_gravity_trails(config)) * gravity_dir / sqrt_world_size;',
    'let sensor_scaling = sqrt_world_size * 38.855 * cfg_sensor_gain(config);',
  ] },
  frame: { file: 'entityUpdate.wgsl', lines: [
    'let L = vec2f(dot(L_in, forward), dot(L_in, left));',
    'let R = vec2f(dot(R_in, forward), dot(R_in, left));',
  ] },
  brain: { file: 'entityUpdate.wgsl', lines: [
    'let phase = dot(signals, center.frequency);',
    'let phase_offset = 2.0 * f32(i) * 0.6283 + center.amplitude.w * 3.14159;',
    'sin(phase + phase_offset),',
    'cos(phase + phase_offset * 0.7),  // Different offsets for variety',
    'sin(phase * 2.0 + phase_offset * 1.3),',
    'cos(phase * 2.0 + phase_offset * 0.5)',
    'return center.amplitude * basis;',
  ] },
  mirror: { file: 'entityUpdate.wgsl', lines: [
    'let terms = black_box_pair(L, R, y_reflect(R), y_reflect(L), slot, tap);',
    'var force = baseterm.xy + y_reflect(mirrorterm.xy);',
    'var strafe = baseterm.zw + y_reflect(mirrorterm.zw);',
  ] },
  world: { file: 'entityUpdate.wgsl', lines: [
    'force = (forward * force.x * cfg_axial_force(config)) + (left * force.y * cfg_lateral_force(config));',
    'force *= 1.0 / sqrt_world_size * cfg_global_force_mult(config) / 400.0;',
    'strafe *= 1.0 / sqrt_world_size * cfg_global_force_mult(config) / 20.0;',
  ] },
  velocity: { file: 'entityUpdate.wgsl', lines: [
    'vel = vel * cfg_drag(config) + force;',
    'let gravity = 0.01 / sqrt_world_size * -gravity_expand(cfg_gravity_force(config)) * gravity_dir;',
  ] },
  position: { file: 'entityUpdate.wgsl', lines: [
    'pos += h * vel;',
    'pos += h * (strafe * cfg_strafe_power(config));',
    'pos += h * (0.01 / sqrt_world_size * -gravity_expand(cfg_gravity_strafe(config)) * strafe_dir);',
    'pos += h * get_walls(pos, bc);',
  ] },
  gravity: { file: 'entityUpdate.wgsl', lines: [
    'return sign(cc) * GRAVITY_MAXV * pow(10.0, GRAVITY_DECADES * (a - 1.0));',
  ] },
  trail: { file: 'canvas.wgsl', lines: [
    'TRAIL_DIFFUSION = 4.0 / (pow(5.0, TRAIL_DIFFUSION) - 1.0); // better scaling for slider',
    'return (get_can(pos) * K + nc + sc + wc + ec) / (4.0 + K);',
    'return clamp(canvas_color * TRAIL_PERSISTENCE + splat_add,',
  ] },
};
