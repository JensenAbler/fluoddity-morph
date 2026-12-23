import type { Project } from '../project/project.ts';
import { coreBorn } from './coreBorn.js';

const physics = [
  'sensorGain', 'sensorAngle', 'sensorDistance', 'sensorAngleJitter', 'sensorDistanceJitter',
  'globalForceMult', 'drag', 'strafePower', 'axialForce', 'lateralForce', 'gravityForce',
  'gravityStrafe', 'gravityTrails', 'cohorts', 'mutationScale',
] as const;

/** Compare saved creatures. A pool key identifies a particular save, and a ride
 * can temporarily change its physics. The birth catalogue also knows related
 * variants such as Pearls and Whisker Pearls under one identity. */
export function sameCreature(a: Project, b: Project): boolean {
  if (a === b) return true;
  const birth = coreBorn(a);
  if (birth && birth.name === coreBorn(b)?.name) return true;
  const x = a.configs[0]!, y = b.configs[0]!;
  return x.rule.length === y.rule.length &&
    x.rule.every((v, i) => Math.fround(v) === Math.fround(y.rule[i]!)) &&
    physics.every(k => Math.fround(x[k]) === Math.fround(y[k])) &&
    (x.mutationScale === 0 || x.mutationSeed === y.mutationSeed);
}
