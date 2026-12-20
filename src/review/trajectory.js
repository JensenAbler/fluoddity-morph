// The only inputs are two saved creatures. No runtime motion measurements,
// rescue action or particle access. The entire path exists before block one.
import turns from './turnWeights.js';
import weights from './trajectoryWeights.js';
import {atStep,START,BLOCKS} from './undertowSession.js';
import {applyContinuity} from './continuity.js';
export const MODEL='trajectory-20.1';
const dot=(row,x)=>x.reduce((sum,v,i)=>sum+v*row[i],row[x.length]);
function features(c) {
  return [...c.rule,c.sensor.gain,c.sensor.angle,c.sensor.distance,
    c.force.global_mult,c.force.drag,c.force.strafe,c.force.axial,c.misc.lateral];
}
export function plan(parents,line,name,adjust=false,readout=null){
  const raw=[line,name].flatMap(k=>features(parents[k].configs[0]));
  const x=raw.map((v,i)=>(v-weights.mean[i])/weights.sd[i]);
  const hidden=weights.input.map(row=>Math.tanh(dot(row,x)));
  const output=weights.output.map(row=>dot(row,hidden));
  if(output.length!==210||!output.every(Number.isFinite))throw Error('Invalid neural path');
  const logits=output.slice(0,10);
  const [code,via,peak]=weights.routes[logits.indexOf(Math.max(...logits))];
  const knots=output.slice(10);
  if(adjust){
    // A low-rank update to the same planner, fit jointly on the tour.
    // Its only inputs are the original 28 hidden activations.
    const scale=turns.projection.map(row=>dot(row,hidden));
    for(let j=0;j<scale.length;j++){
      if(Math.abs(scale[j])<1e-7)continue;
      for(let k=0;k<knots.length;k++)knots[k]+=scale[j]*turns.delta[j][k];
    }
  }
  const edges=readout?.(hidden,knots);
  const docs=Array.from({length:BLOCKS},(_,i)=>{
    const block=i+1;
    if(block===BLOCKS)return parents[name];
    const doc=atStep({line,name,via,amount:peak},parents,START+i*14);
    const rule=doc.configs[0].rule;
    // Decode ten overlapping control points into the two axial amplitudes
    // of each of the ten Fourier units. The envelope preserves both saves.
    const t=block/BLOCKS;
    const basis=Array.from({length:10},(_,j)=>Math.exp(-.5*((11*t-j-1)/.96)**2)*Math.min(1,10*t*(1-t)));
    const norm=Math.max(1,basis.reduce((a,b)=>a+b,0));
    for(let k=0;k<20;k++){
      const value=basis.reduce((sum,b,j)=>sum+b*knots[20*j+k],0)/norm;
      rule[8*(k%10)+(k<10?4:6)]+=value;
    }
    return applyContinuity({line,name,doc,block},parents).doc;
  });
  return {docs,code,via,peak,edges};
}
// Keep the original pilot's observation recorder for later evaluation.
// At no point do its observations change a preplanned trajectory.
export function next(){
  if(this.step<START){
    const {a:line,b:name}=this.tour.pair;
    return {doc:this.parents[line],line,name,leg:0,block:0,route:'seed',amount:0,peak:0,model:MODEL};
  }
  const leg=1+Math.floor((this.step-START)/(BLOCKS*14));
  const block=1+((this.step-START)/14)%BLOCKS;
  if(leg!==this.leg){
    this.leg=leg;
    const {a,b,reverse}=this.tour.next(leg);
    const [line,name]=reverse?[b,a]:[a,b];
    this.path={...this.planner(this.parents,line,name),line,name,dir:reverse?'R':'F'};
    this.trace.reset();
  }
  const {docs,code,via,peak,line,name,dir}=this.path;
  return {doc:docs[block-1],edges:this.path.edges,leg,block,line,name,route:dir+'N20-'+code,via,peak,model:MODEL};
}
