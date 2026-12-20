// Mean travel alone can rate a rigid clump highly. Track a separate coarse
// geometry signal from the same position samples. No simulation feedback.
const COLS=16, ROWS=32, CELLS=COLS*ROWS;
const modes=[[1,0],[0,1],[0,2],[1,1],[1,-1],[2,0],[0,4],[2,2],[2,-2],[4,0],[0,8],[4,4],[4,-4]];
const bases=modes.map(([u,v])=>{
  const cos=new Float32Array(CELLS),sin=new Float32Array(CELLS);
  for(let i=0;i<CELLS;i++){
    const phase=2*Math.PI*(u*(i%COLS)/COLS+v*Math.floor(i/COLS)/ROWS);
    cos[i]=Math.cos(phase);
    sin[i]=Math.sin(phase);
  }
  return [cos,sin];
});
export function signature(pos) {
  const bins=new Uint16Array(CELLS);
  let peak=0;
  for(let i=0;i<pos.length;i+=2){
    const x=(Math.floor(pos[i]/32)+8)&15, y=(Math.floor(pos[i+1]/32)+16)&31;
    peak=Math.max(peak,++bins[x+COLS*y]);
  }
  const n=pos.length/2;
  // Shift changes phase but not magnitude at integer grid offsets.
  const spectrum=bases.map(([cos,sin])=>{
    let a=0,b=0;
    for(let i=0;i<CELLS;i++) {a+=cos[i]*bins[i]; b+=sin[i]*bins[i];}
    return Math.hypot(a,b)/n;
  });
  return {peak:Math.round(1000*peak/n),spectrum};
}
export class ShapeHistory {
  constructor(){this.reset();}
  reset(){this.rows=[];this.last=null;}
  observe(pos,step,motion){
    if(step%70!==0 || !motion) return;
    const {peak,spectrum}=signature(pos);
    const change=this.last?Math.round(1000*Math.sqrt(spectrum.reduce((s,f,i)=>
      s+(f-this.last[i])**2,0)/spectrum.length)):null;
    this.last=spectrum;
    // Step, mean 14-step travel ×10, mobile fraction ×1000,
    // peak bin fraction ×1000, spectral change ×1000. Keep long visits bounded.
    this.rows.push([step,...motion,peak,change]);
    if(this.rows.length>320)this.rows.shift();
  }
  snapshot(){return this.rows.slice();}
}
