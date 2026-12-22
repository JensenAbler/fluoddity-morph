// The simulation behind every newborn: tools/creatures/grow.c, compiled to
// WebAssembly. It plays 28 seconds of a creature in about one, and returns the
// same traits the predictor was trained on.

/** What grow.c reads: one cohort, its physics and its rule. `c` has the world's trail settings merged in. */
export const sheet = c => [1, c.sensorGain, c.sensorAngle, c.sensorAngleJitter, c.sensorDistance, c.sensorDistanceJitter,
  c.globalForceMult, c.drag, c.strafePower, c.axialForce, c.lateralForce, c.trailPersistence, c.trailDiffusion,
  c.colorSensitivity, ...c.rule];

/** 28 seconds. The training set ran for 40, and the traits agree. */
const TICKS = 1680;

/** `source` is the .wasm file's bytes. Returns grow(c, { seed, limit }): traits, or null for a creature that stalls or blows up. */
export async function loadGrower(source) {
  const { instance: { exports: g } } = await WebAssembly.instantiate(source, { env: {
    sin: Math.sin, cos: Math.cos, log: Math.log, exp: Math.exp, pow: Math.pow } });
  return (c, { seed = 1, limit = 0.6, ticks = TICKS } = {}) => {
    const numbers = sheet(c);
    new Float32Array(g.memory.buffer, g.sheet(), numbers.length).set(numbers);
    return g.grow(ticks, seed, limit) === 1 ? Array.from(new Float32Array(g.memory.buffer, g.traits(), 20)) : null;
  };
}
