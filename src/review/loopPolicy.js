import {taste,descriptors} from './taste.js';
import {risk} from './risk.js';
import {atStep,START,BLOCKS} from './undertowSession.js';
import {CrossingTrace} from './crossings.js';

export const VERSION='boomerang-17.2', WARM=START, LENGTH=BLOCKS*14;
export const A='Bellflower', B='Night Sail';
const clamp=x=>Math.max(0,Math.min(1,x));
const round=x=>Math.round(x*10000)/10000;
const families=[
  ['D',null,0],['C','Glass Comet',.45],['G','Glass Comet',.70],
  ['I','Iris Choir',.13],['S','Slipstream',.32]
];
// A new bend interpolates the assay descriptors between the two nearest knots.
// The forecast then updates its strength from the LIVE particles every block.
export function choose(leg,history,pressure=0,pair=null) {
  const forward=pair?!pair.reverse:leg%2===1, dir=forward?'F':'R';
  const a=pair?pair.a:A, b=pair?pair.b:B;
  const inputs=pair?pair.descriptors:descriptors;
  let best;
  for(const [key,via,peak] of families){
    const anchor=key==='G'?'C':'D';
    const v=inputs[dir+key], u=inputs[dir+anchor];
    const mix=via ? .64+.36*((leg*.61803398875+key.charCodeAt(0)*.41421356237)%1) : 0;
    const level=round(key==='G' ? .45+mix*(peak-.45):mix*peak);
    const merit=taste(u.map((n,i)=>n+(v[i]-n)*mix));
    let penalty=0;
    for(const [i,h] of history.slice(-6).reverse().entries()) {
      if(h.via!==via || h.dir!==dir)continue;
      penalty+=(i<2 ? .21 : i<4 ? .10 : .045)*(via?1:.82);
    }
    // No two-part ease through the rejected Mulberry region. Prefer a
    // straighter path if a previous leg finished in a compromised state.
    const score=merit-penalty-(via ? .20*pressure : 0);
    if(!best||score>best.score)best={dir,line:forward?a:b,name:forward?b:a,via,
      code:dir+key,peak:level,merit:round(merit),score};
  }
  return best;
}
export class Pilot {
  constructor(parents,tour=null) {
    this.tour=tour;
    this.parents=parents;
    this.step=0;this.leg=0;this.pressure=0;this.memory=[];
    this.trace=new CrossingTrace();
  }
  // Called once before the first draw of each 14-step interval.
  next() {
    if(this.step<WARM){
      const line=this.tour?.pair.a??A, name=this.tour?.pair.b??B;
      return {doc:this.parents[line],leg:0,block:0,route:'seed',line,name,
      amount:0,alarm:0,pressure:0,merit:0,peak:0};
    }
    const leg=1+Math.floor((this.step-WARM)/LENGTH);
    const j=1+((this.step-WARM)%LENGTH)/14;
    if(leg!==this.leg){
      this.leg=leg;
      this.pick=choose(leg,this.memory,this.pressure,this.tour?.next(leg));
      this.memory.push(this.pick);
      if(this.memory.length>6)this.memory.shift();
      this.trace.reset();
    }
    const rows=this.trace.rows, latest=rows.at(-1);
    const alarm=risk(rows,j-1);
    const danger=latest && (latest[5]<500 || latest[2]>.025*latest[1] || latest[3]>.01*latest[1]);
    const signal=danger?1:clamp(alarm/.65);
    // Faster attack than release. Cap how far a single neural update can
    // move the detour. Never touch the clock, Glide, particles or endpoint.
    const gap=signal-this.pressure;
    this.pressure=clamp(this.pressure+Math.max(-.045,Math.min(.095,gap*.38)));
    const {line,name,via,peak,merit,code}=this.pick;
    const amount=peak*(1-.9*this.pressure);
    const doc=atStep({line,name,via,amount},this.parents,START+14*(j-1));
    return {doc,leg,block:j,route:code,line,name,via,peak,merit,amount:round(amount),
      pressure:round(this.pressure),alarm:round(alarm),guard:!!danger};
  }
  observe(pos,step) {
    if(step!==this.step+14)throw Error('Unexpected simulation interval');
    this.step=step;
    if(this.leg)this.trace.observe(pos,this.prev,START+((step-WARM-14)%LENGTH)+14);
    this.prev=pos;
    return this.trace.rows.at(-1);
  }
}
