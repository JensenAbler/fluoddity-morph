import {makeProject} from '../project/project.ts';
import {planPath25,passingTarget} from './path25.js';
import {response} from './motionWindow.js';
import {encode,forward,interval} from './motion25.js';
import {twist,member} from './cohort26.js';
import base from './path25Weights.js';
import head from './path26Head.js';

// One shared hidden layer. Keep the approved route scores and use the
// eighth prediction for individual cohorts before committing to a target.
export const model={...base,output:[...base.output,head]};

export function target26(p,seed,starts) {
  const target=passingTarget(p,starts,model,true);
  const c=target.configs[0], m=c.mutationScale;
  // Negative drag can flip the heading every tick when thrust runs out.
  // Skip a static rule, a generated rule, and unsupported custom counts.
  if(c.drag>=0 || c.cohorts<2 || c.cohorts>64 || !(m>0) ||
     !Number.isFinite(seed+m) || c.rule.length!==80 ||
     (c.rule.slice(0,4).every(x=>x===0) && c.rule.slice(44,48).every(x=>x===0)))return target;
  const state={...c,trailPersistence:p.world.trailPersistence,trailDiffusion:p.world.trailDiffusion};
  const steps=Math.min(24,Math.max(4,Math.ceil(m*18)));
  const initial=encode({...state,mutationScale:0},starts);
  let end=steps;
  // Seek the largest continuous range of twists that avoids fast travel
  // cancelling out in any group. Back off two samples for the approach,
  // including the shader's low-speed kick. The studio blends this one
  // scalar across the entire leg and carries it into the next departure.
  for(let g=0;g<c.cohorts;g++) {
    const delta=twist(seed,g);
    let before=initial;
    for(let j=1;j<=end;j++){
      const probe=member(state,delta,m*j/steps);
      const x=encode(probe,starts);
      const [drive,slide]=response(probe);
      if(drive<.05 && Math.abs(slide)>.2 && forward(model,interval(before,x)).y[7]>=.5) {
        end=Math.max(1,j-2);
        break;
      }
      before=x;
    }
  }
  return end===steps ? target :
    makeProject({...target,configs:[{...c,mutationScale:m*end/steps},...target.configs.slice(1)]});
}

export function planPath26(from,to,starts) {
  const path=planPath25(from,to,starts,model);
  return path && {...path,code:path.code.replace(/^25-/,'26-')};
}
