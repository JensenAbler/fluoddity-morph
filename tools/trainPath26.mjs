// From the repository root: node tools/trainPath26.mjs > /tmp/path26Head.js
// No logs or session identifiers are shipped. The marked pairs and phases
// below identify weak windows, never inputs to the model.
import {readFileSync} from 'node:fs';
import {makeProject} from '../src/project/project.ts';
import {fromDocument} from '../src/config/persistence.ts';
import {planPath25,passingTarget} from '../src/evolve/path25.js';
import {member,twist} from '../src/evolve/cohort26.js';
import {response} from '../src/evolve/motionWindow.js';
import {encode,interval,forward} from '../src/evolve/motion25.js';
import model from '../src/evolve/path25Weights.js';

const saved=name=>makeProject(fromDocument(JSON.parse(readFileSync('configs/'+name+'.json','utf8'))));
const seed=saved('Jensen/Etheric').configs[0].mutationSeed;
const train=[], test=[];
const sigmoid=z=>1/(1+Math.exp(-z));
function sample(c,last) {
  const x=encode(c);
  const h=forward(model,interval(last??x,x)).h;
  return {x,h:[...h,1]};
}

// Measure cancellation over adjacent ticks, not just the instantaneous
// speed. Test with small sensor asymmetries and several incoming speeds.
function cancellation(c) {
  let total=0;
  for(const tap of [-.018,0,.018]){
    const [a,z]=response(c,tap*c.sensorGain);
    for(let v of [.05,.25,.75]){
      let d=1,net=0,travel=0;
      for(let i=0;i<28;i++){
        const next=c.drag*v+a;
        if(i>=14){net+=d*(next+z);travel+=Math.abs(next+z);}
        if(next<0)d=-d;
        v=Math.abs(next);
      }
      if(travel>2 && Math.abs(net)<1)total++;
    }
  }
  return total/9;
}

// Augment with mutation ramps. Keep whole unrelated parents and all
// their variants out of fitting for the synthetic generalization check.
function ramps(names,rows) {
  for(const name of names) {
    const p=passingTarget(saved(name)),c={...p.configs[0],...p.world};
    for(const s of [seed,.37124,.83826])for(let g=0;g<9;g++){
      const delta=twist(s,g);
      let last=encode(c);
      for(let j=1;j<=24;j++){
        const state=member(c,delta,j/18);
        const {x,h}=sample(state,last);
        last=x;
        const label=cancellation(state);
        rows.push({h,label,weight:1+2*label});
      }
    }
  }
}
ramps(['Archive/Buttons','Jensen/Cooperation','Jensen/Cooperation 2','Jensen/Mega',
  'Favorites/Lily Pad','Archive/Medley4','Favorites/Starburst','Favorites/Hidden Sea',
  'Jensen/Piss','Favorites/Saffron Coral','Stars','Prow'],train);
ramps(['Archive/Torpedo','Archive/Circ','Crystal','Favorites/Bubble Knot',
  'Favorites/Sea Urchin','Favorites/Lantern Tide'],test);

// The two complaints each say ONE cohort. Pick the most strongly
// cancelling interval following fast travel in the preceding four seconds,
// leaving the other groups unlabeled. Keep approved handoffs as controls.
const marks=[
  ['Archive/Buttons','Jensen/Cooperation',.5802,1],
  ['Jensen/Cooperation 2','Jensen/Cooperation',.6876,1],
  ['Favorites/Starburst','Favorites/Hidden Sea',.7276,0],
  ['Jensen/Piss','Favorites/Saffron Coral',.2376,0],
  ['Stars','Prow',.8752,0],
];
const examples=[];
for(const [a,b,t,label] of marks){
  const p=passingTarget(saved(a)),q=passingTarget(saved(b)),path=planPath25(p,q);
  const left=p.configs[0],right=q.configs[0];
  if(left.cohorts!==right.cohorts)throw Error('unstable grouping '+a);
  let best=null;
  for(let g=0;g<left.cohorts;g++){
    const delta=twist(seed,g);
    let last;
    for(let j=0;j<=10;j++){
      const phase=t-.16+j*.016, frame=path.at(phase);
      const m=left.mutationScale+(right.mutationScale-left.mutationScale)*phase;
      const c=member({...frame.configs[0],...frame.world},delta,m);
      const row=sample(c,last?.x);
      const loss=cancellation(c);
      if(last) {
        const rank=(loss-last.loss)*Math.abs(last.slide);
        if(!best || rank>best.rank)best={h:row.h,rank,label,weight:90};
      }
      last={...row,loss,slide:response(c)[1]};
    }
  }
  if(label && best.rank<.1)throw Error('no matching cohort event in '+a);
  examples.push(best);
  train.push(best);
}

// Transfer learning. Freeze the shared encoder and all seven approved
// outputs. Fit only the new logistic readout by regularized cross entropy.
const w=Array(model.hidden.length+1).fill(0);
const score=h=>sigmoid(h.reduce((sum,v,k)=>sum+w[k]*v,0));
for(let epoch=0;epoch<450;epoch++) {
  const grad=w.map(v=>.0005*v);
  for(const {h,label,weight} of train){
    const err=weight*(score(h)-label)/train.length;
    for(let k=0;k<w.length;k++)grad[k]+=err*h[k];
  }
  for(let k=0;k<w.length;k++)w[k]-=.9*grad[k];
}
function metrics(rows) {
  let tp=0,fp=0,fn=0,tn=0;
  for(const {h,label} of rows){
    if(score(h)>=.5)label>=.5?tp++:fp++;
    else label>=.5?fn++:tn++;
  }
  return {n:rows.length,tp,fp,fn,tn};
}
console.error(JSON.stringify({train:metrics(train),held:metrics(test),marks:examples.map(r=>score(r.h))}));
console.log('// Rebuild with tools/trainPath26.mjs. Eighth output on the shared hidden layer.');
console.log('export default '+JSON.stringify(w.map(x=>+x.toFixed(9)))+';');
