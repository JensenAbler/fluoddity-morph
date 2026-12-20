// node tools/trainPath25.mjs <private windows.json> <motion24-final prefix> >weights.js
// Only the fitted weights leave the private workspace. See preparePath25.py.
import { readFileSync } from 'node:fs';
import { encode, interval, forward, pool } from '../src/evolve/motion25.js';

const [, , human, prefix] = process.argv;
const clips = JSON.parse(readFileSync(human,'utf8')).map(c => ({
  ...c, rows:c.rows.map(([a,b,y]) => ({x:interval(encode(a),encode(b)),y}))
}));

// 659-particle simulation: same proposed rules, three different starts.
// Average the three physical labels, never treat them as extra votes.
// Exclude every family except the common -+E to -+E regime.
function pretraining() {
  const bytes = readFileSync(prefix+'.bin');
  const data = new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
  const fields = 'sensorGain sensorAngle sensorDistance globalForceMult drag strafePower axialForce lateralForce sensorAngleJitter sensorDistanceJitter trailPersistence trailDiffusion colorSensitivity colorOffset mutationScale cohorts'.split(' ');
  const read = (i,t) => {
    const start = (1501*i+t)*96;
    const c = {rule:data.subarray(start,start+80)};
    fields.forEach((k,j)=>{c[k]=data[start+80+j];});
    return c;
  };
  const include = c => c.lateralForce<0 && c.sensorAngle>0 && Math.abs(c.axialForce)>=0.06 &&
    c.drag>=0 && c.sensorGain<=12;
  const samples = new Map();
  for(let i=0;i<data.length/96/1501;i++){
    if(!include(read(i,0)) || !include(read(i,1500))) continue;
    for(let t=14;t<=1486;t+=14) {
      const x=interval(encode(read(i,t-14)),encode(read(i,t)));
      samples.set(i*2000+t,{x,y:[0,0,0,0],n:0});
    }
  }
  for(const seed of [0,1,2]) {
    for(const line of readFileSync(prefix+'-'+seed+'.trace','utf8').trim().split('\n')) {
      const [i,,t,down,up,,,back,,slow]=line.split(' ').map(Number);
      const row=samples.get(i*2000+t);
      if(!row)continue;
      [slow,down,up,back].forEach((v,k)=>{row.y[k]+=v/3;});
      row.n++;
    }
  }
  if(!samples.size||[...samples.values()].some(x=>x.n!==3))throw Error('Incomplete simulations');
  return [...samples.values()];
}

let seed=25019;
const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
function shuffle(a){
  a=a.slice();
  for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}
  return a;
}
const matrix=(n,m)=>Array.from({length:n},()=>Array.from({length:m+1},()=> (random()-.5)*2/Math.sqrt(m)));
const width=14;
const init={hidden:matrix(width,clips[0].rows[0].x.length),output:matrix(7,width)};
function update(net, x, {h}, dy, rate, shared=1) {
  const dh = new Float64Array(h.length);
  for(let k=0;k<dy.length;k++){
    const row=net.output[k], g=dy[k];
    if(!g)continue;
    for(let i=0;i<h.length;i++){
      dh[i]+=row[i]*g;
      row[i]-=rate*(g*h[i]+.0002*row[i]);
    }
    row[h.length]-=rate*g;
  }
  for(let i=0;i<h.length;i++){
    const row=net.hidden[i], g=dh[i]*(1-h[i]*h[i]);
    for(let j=0;j<x.length;j++)row[j]-=rate*shared*(g*x[j]+.0002*row[j]);
    row[x.length]-=rate*shared*g;
  }
}
const sim=pretraining();
console.error('Inputs, hidden, outputs:', init.hidden[0].length-1,width,init.output.length);
console.error('Simulation intervals (3 seeds averaged), human intervals, clips:',
  sim.length,clips.reduce((n,c)=>n+c.rows.length,0),clips.length);
for(let epoch=0;epoch<15;epoch++) {
  for(const {x,y} of shuffle(sim)) {
    const f=forward(init,x);
    update(init,x,f,y.map((v,k)=>f.y[k]-v),.017/(1+epoch*.18));
  }
}
function fit(train) {
  const net=structuredClone(init);
  // Start human ratings near neutral. Fine tune physics on measured
  // displacement and orientation, then backpropagate each vote once
  // per window through the mean and the most adverse interval.
  net.output[5].fill(0);
  net.output[6].fill(0);
  for(let epoch=0;epoch<48;epoch++){
    const rate=.053/(1+epoch*.04);
    for(const clip of shuffle(train)){
      const rows=clip.rows.map(r=>forward(net,r.x));
      const signals=[5,6].map(k=>pool(rows,k));
      const n=rows.length;
      rows.forEach((f,i)=>{
        const {x,y}=clip.rows[i];
        const dy=y.map((v,k)=>v===null ? 0 : (f.y[k]-v)*(k===4?.38:1.6)/n);
        for(let j=0;j<2;j++){
          const {risk,peak,alpha}=signals[j];
          const label=j===0?clip.halt:clip.noise;
          const w=j===0?1:(label?1.7:.33);
          dy.push(clip.weight*w*(risk-label)*((i===peak?alpha:0)+(1-alpha)/n));
        }
        update(net,x,f,dy,rate,.11);
      });
    }
  }
  return net;
}

// Withhold contiguous chunks and purge any overlapping legs, including
// clips straddling an arrival. This is a small same-session diagnostic.
const tests=[];
for(let fold=0;fold<5;fold++){
  const test=clips.slice(fold*13,(fold+1)*13);
  const exclude=new Set(test.flatMap(c=>c.legs));
  seed=5025;
  const net=fit(clips.filter(c=>!c.legs.some(i=>exclude.has(i))));
  for(const c of test){
    const p=c.rows.map(r=>forward(net,r.x));
    tests.push([c.seq,c.halt,c.noise,pool(p,5).risk,pool(p,6).risk]);
  }
}
for(const j of [1,2]){
  const yes=tests.filter(r=>r[j]),no=tests.filter(r=>!r[j]);
  const auc=yes.reduce((s,a)=>s+no.reduce((v,b)=>v+Number(a[j+2]>b[j+2]),0),0)/(yes.length*no.length);
  console.error(j===1?'Motion':'Noise','TP',yes.filter(r=>r[j+2]>=.5).length,'of',yes.length,
    'TN',no.filter(r=>r[j+2]<.5).length,'of',no.length,'AUC',auc.toFixed(3));
}
console.error('Held-out predictions',JSON.stringify(tests.map(r=>[r[0],+r[3].toFixed(2),+r[4].toFixed(2)])));
seed=5025;
const net=fit(clips);
console.log('// Path 25. Regenerate with tools/trainPath25.mjs.\nexport default '+
  JSON.stringify(net,(_,v)=>typeof v==='number'?+v.toFixed(8):v,1)+';');
