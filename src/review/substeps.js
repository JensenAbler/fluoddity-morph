// The planner emits 36 targets. Sample the path in simulation time even
// when the display presents only some of the 504 actual physics ticks.
import {baseHue} from './continuity.js';
import {STRIDE} from './clock.js';
const categories=new Set(['boundary_conditions','cohorts','initial_conditions',
  'cohort_fences','color_by_cohort','radial_gravity']);
const wrap=x=>x-Math.round(x);
export function between(from,to,index){
  if(index===STRIDE || from===to)return to;
  if(!index)return from;
  const t=index/STRIDE;
  const mix=(a,b)=>a+(b-a)*t;
  const group=(a,b)=>Object.fromEntries(Object.keys(a).map(k=>
    [k,categories.has(k)?a[k]:mix(a[k],b[k])]));
  const a=from.configs[0], b=to.configs[0], c={};
  for(const key of Object.keys(a)){
    c[key]=key==='rule'?a.rule.map((v,i)=>mix(v,b.rule[i])):group(a[key],b[key]);
  }
  // Offset alone can travel multiple turns as the neural signal changes.
  // Interpolate the actual neutral hue, then solve for the camera offset.
  const start=baseHue(a);
  c.misc3.color_offset+=wrap(start+t*wrap(baseHue(b)-start)-baseHue(c));
  return {version:9,world:group(from.world,to.world),configs:[c]};
}

// Direction diagnostics read the same sparse positions used by the pilot.
// Keep headings across the join to detect a U-turn followed by a return.
// No positions or individual particle histories are sent to the server.
export class TurnLog {
  constructor(){
    this.last=null;
    this.prev=null;
    this.history=[];
    this.rows=[];
    this.pending=[0,0,0,0];
  }
  frame(elapsed,steps){
    const t=this.pending;
    t[0]++; t[1]+=Number(steps>1);
    if(elapsed!==null){
      t[2]=Math.max(t[2],Math.round(elapsed));
      t[3]+=Number(elapsed>25);
    }
  }
  observe(pos,block){
    if(block===1)this.rows=[];
    const prev=this.prev, n=pos.length/2;
    const vector=new Float32Array(pos.length),reverse=new Uint8Array(n);
    let turns=0,back=0;
    for(let j=0;this.last&&j<n;j++){
      const i=2*j;
      let x=pos[i]-this.last[i],y=pos[i+1]-this.last[i+1];
      x-=512*Math.round(x/512); y-=1024*Math.round(y/1024);
      const d=Math.sqrt(x*x+y*y);
      if(d<=1)continue;
      x/=d; y/=d;
      vector[i]=x;vector[i+1]=y;
      if(!prev || x*prev[i]+y*prev[i+1]>=-.5)continue;
      reverse[j]=1; turns++;
      for(const h of this.history)if(h.reverse[j] && x*h.prev[i]+y*h.prev[i+1]>.5){
        back++;break;
      }
    }
    if(prev)this.history.push({reverse,prev});
    if(this.history.length>6)this.history.shift();
    this.prev=vector;this.last=pos;
    // Turns and returns per 1000 particles, draws, batched draws,
    // longest rAF gap (ms) and number over 25 ms. Rates can vary.
    if(block)this.rows.push([Math.round(turns*1000/n),Math.round(back*1000/n),...this.pending]);
    this.pending=[0,0,0,0];
  }
}
