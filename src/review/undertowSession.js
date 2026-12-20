import {completed} from './core.js';

export const START=336, BLOCKS=36, END=START+BLOCKS*14;
export const FAMILY=['Night Sail','Clockbreaker','Pearls','Fire Stitch','Orbit','Scale Garden',
                     'Night Sail','Clockbreaker','Pearls','Fire Stitch','Orbit','Pomegranate'];
export const PATHS=[
  ['Bellflower','Night Sail',null],['Night Sail','Bellflower','Mulberry'],
  ['Bellflower','Night Sail','Glass Comet'],['Night Sail','Bellflower',null],
  ['Bellflower','Night Sail','Mulberry'],['Night Sail','Bellflower','Glass Comet']
].map(([line,name,via],i)=>({id:'p15-0'+(i+1),line,name,via,amount:via?(via==='Mulberry' ? .35 : .7):0}));

export function checkQueue(children,parents) {
  if(children.length!==12 || new Set(children.map(c=>c.name)).size!==12 ||
     new Set(children.map(c=>JSON.stringify(c.doc.configs[0].rule))).size!==12 ||
     children.some((c,i)=>c.id!=='u15-'+String(i+1).padStart(2,'0')||c.line!==FAMILY[i]||!parents[c.line]))
    throw Error('Unexpected study order');
  for(const doc of [...children.map(c=>c.doc),...Object.values(parents)]){
    const c=doc.configs[0];
    if(doc.version!==9||doc.configs.length!==1||c.rule.length!==80||c.misc.cohorts!==1||
      c.sensor.mutation_scale!==0||!c.rule.every(Number.isFinite))throw Error('Unexpected study controller');
  }
  for(const item of PATHS){
    for(const key of [item.line,item.name,item.via].filter(Boolean)){
      const d=parents[key], c=d.configs[0];
      if(d.world.boundary_conditions!==1||c.force2.initial_conditions!==0||
          c.misc2.color_by_cohort||c.misc3.radial_gravity||(key!==item.via&&c.force2.cohort_fences))
         throw Error('Incompatible path');
    }
  }
}

export const ratings=events=>completed(events).filter(e=>e.subject!=='moment');
export function position(events,queue,study,subject) {
  const active=ratings(events);
  if(active.length>queue.length || active.some((e,i)=>
    e.index!==i || e.child!==queue[i].id || e.study!==study || e.subject!==subject))
    throw Error('Incompatible feedback');
  return active.length;
}

// Keep categorical fields fixed and vary continuous parameters on each 14-step block.
// The starting controller has already played through the "step" argument.
const discrete=new Set(['boundary_conditions','cohorts','initial_conditions','cohort_fences',
  'color_by_cohort','radial_gravity']);
export function atStep(item,parents,step) {
  const src=parents[item.line], dst=parents[item.name], via=parents[item.via];
  if(step<START)return src;
  const j=1+Math.floor((step-START)/14);
  if(j>=BLOCKS)return dst;
  const t=j/BLOCKS, s=t*t*(3-2*t), b=item.amount*16*t*t*(1-t)*(1-t);
  const f=Math.fround;
  const mix=(a,z,v)=>((1-s)*f(a)+s*f(z))*(1-b)+(b?b*f(v):0);
  const group=(a,z,v)=>Object.fromEntries(Object.keys(a).map(k=>
    [k,discrete.has(k)?a[k]:mix(a[k],z[k],v?.[k])]));
  const A=src.configs[0],Z=dst.configs[0],V=via?.configs[0],cfg={};
  for (const k of Object.keys(A)){
    cfg[k]=k==='rule'?A.rule.map((x,i)=>mix(x,Z.rule[i],V?.rule[i])):group(A[k],Z[k],V?.[k]);
  }
  return {version:9,world:group(src.world,dst.world,via?.world),configs:[cfg]};
}
