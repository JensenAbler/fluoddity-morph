import { atStep, START, END } from './undertowSession.js';

export const STUDY = 'undertow-paths-2';
const B='Bellflower', N='Night Sail';
const variants={
  D:[null,0,'Direct'],
  G:['Glass Comet',.7,'Glass Comet · 70%'],
  P:['Mulberry',.35,'Mulberry · 35% · phase 7',55,.12],
  A:['Mulberry',.20,'Mulberry · 20%'],
  I:['Iris Choir',.13,'Iris Choir · 13%'],
  S:['Slipstream',.32,'Slipstream · 32%'],
  C:['Glass Comet',.45,'Glass Comet · 45%']
};

// Each new path runs in both directions. Separate repeats with other routes.
// The two reference crossings are the preferred originals in their directions.
export const CROSSINGS=['FP','RI','FC','RS','FA','RD','FI','RP','FG','RA','FS','RC']
.map((code,i)=>{
  const [via,amount,label,phase,delta]=variants[code[1]];
  const [line,name]=code[0]==='F'?[B,N]:[N,B];
  return {id:'p16-'+String(i+1).padStart(2,'0'),code,line,name,via,amount,label,phase,delta};
});

export function routeStep(item,parents,step) {
  const doc=atStep(item,parents,step);
  if(!item.delta || step<START || step>=END-14) return doc;
  const j=1+Math.floor((step-START)/14);
  const window=Math.max(0,1-((j-18)/8)**2)**2;
  if(window>0) {
    // atStep creates a fresh interpolant here. Leave both saved nets untouched.
    // Round to the same float that the unmodified assay would send to the GPU.
    const rule=doc.configs[0].rule;
    rule[item.phase]=Math.fround(rule[item.phase])+item.delta*window;
  }
  return doc;
}

// Keep the entire crossing, even if a viewer waits a long time after arrival.
// At each 14-step boundary, compare net travel to local collective displacement.
// Within a 16px bin, opposing movements cancel. This is a proxy for transport,
// not a measure of beauty or a claim that an individual came to a literal stop.
export class CrossingTrace {
  constructor() {
    this.x=new Float32Array(32*64);
    this.y=new Float32Array(32*64);
    this.reset();
  }
  reset(){this.rows=[];this.last=null;}
  observe(pos,prev,step) {
    if(!prev || step<START-28 || step>END+56) return;
    const {x,y}=this;
    x.fill(0); y.fill(0);
    const n=pos.length/2, slow=new Uint8Array(n);
    let small=0, again=0, total=0, flow=0;
    for(let i=0;i<pos.length;i+=2){
      let dx=pos[i]-prev[i],dy=pos[i+1]-prev[i+1];
      dx-=512*Math.round(dx/512);
      dy-=1024*Math.round(dy/1024);
      const bin=(Math.floor(prev[i]/16)&31)+32*(Math.floor(prev[i+1]/16)&63);
      x[bin]+=dx; y[bin]+=dy;
      const d=Math.hypot(dx,dy);
      total+=d;
      if(d<1) { slow[i/2]=1; small++; if(this.last?.[i/2])again++; }
    }
    for(let i=0;i<x.length;i++)flow+=Math.hypot(x[i],y[i]);
    // Step, N, net <1px, repeat <1px, mean distance and local transport (×100).
    this.rows.push([step,n,small,this.last?again:null,Math.round(100*total/n),Math.round(100*flow/n)]);
    this.last=slow;
  }
  snapshot(){return this.rows.slice();}
}
