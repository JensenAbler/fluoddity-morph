import weights from './transferWeights.js';
import {between} from './substeps.js';
import {baseHue} from './continuity.js';
import {STRIDE} from './clock.js';
import {BLOCKS} from './undertowSession.js';

// All coefficients come from the same source/target representation.
// Three basis vectors span whole trajectories. Four have support only
// at arrival or departure. They never read current particle state.
export function transfer(hidden,knots){
  const scales=weights.project.map(row=>{
    const v=hidden.reduce((s,h,i)=>s+h*row[i],row[hidden.length]);
    return Math.abs(v)<1e-7?0:v;
  });
  for(const [j,values] of weights.knots.entries()){
    if(scales[j])for(let k=0;k<knots.length;k++)knots[k]+=scales[j]*values[k];
  }
  return scales.slice(weights.knots.length);
}

// Sample the learned compactly supported curves at the actual tick,
// including in a multi-step draw. A saved endpoint is always exact.
export function sample(from,to,index,change){
  const doc=between(from,to,index);
  const scales=change?.edges;
  if(!scales||!change.block)return doc;
  const tick=(change.block-1)*STRIDE+index;
  const {ticks,edge}=weights;
  let c;
  for(let j=0;j<edge.length;j++){
    if(!scales[j])continue;
    const distance=j%2===0?BLOCKS*STRIDE-tick:tick;
    if(distance<=0||distance>=ticks.at(-1))continue;
    if(!c)c={...doc.configs[0],rule:doc.configs[0].rule.slice()};
    const i=ticks.findIndex(t=>t>=distance);
    const t=(distance-ticks[i-1])/(ticks[i]-ticks[i-1]);
    const a=edge[j][i-2],b=edge[j][i-1];
    for(let k=0;k<20;k++){
      const z=(1-t)*(a?.[k]??0)+t*(b?.[k]??0);
      c.rule[8*(k%10)+(k<10?4:6)]+=scales[j]*z;
    }
  }
  if(!c)return doc;
  // Retain the neutral hue from Tour 21, including its wrap direction.
  const shift=baseHue(doc.configs[0])-baseHue(c);
  c.misc3={...c.misc3,color_offset:c.misc3.color_offset+(shift-Math.round(shift))};
  return {...doc,configs:[c]};
}
