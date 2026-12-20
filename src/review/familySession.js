import {completed} from './core.js';
export const SIZE=6;
export const STUDY=13;
export const KEY='fluoddity.review.13';
export const roundOf=i=>1+Math.floor(i/SIZE);
export const label=family=>family.replaceAll('_',' ').replaceAll('-',' ');

export const AFTERGLOW=14;
export const AFTER_ORDER=['Moon Jelly','Chime Garden · R3','Velvet Surge','Moon Jelly','Chime Garden · R6','Live Wire'];
export function checkQueue(queue,study=STUDY) {
  const set = field => new Set(queue.map(item=>item[field]));
  if(queue.length!==2*SIZE || set('id').size!==queue.length ||
     set('name').size!==queue.length || set('line').size!==(study===AFTERGLOW?5:SIZE) ||
     queue.some((item,i)=>item.line!==queue[i%SIZE].line ||
       (study===AFTERGLOW && item.line!==AFTER_ORDER[i%SIZE]) ||
       item.doc.version!==9 || item.doc.configs.length!==1 ||
       item.doc.configs[0].rule.length!==80))
    throw Error('Invalid two-round lineup');
}

// The event history is authoritative. A reload or Undo cannot skip a child.
export function position(events,queue,study=STUDY) {
  const active=completed(events);
  if(active.length>queue.length || active.some((e,i)=>
    e.index!==i || e.child!==queue[i].id || e.study!==study || e.subject!=='creature'))
    throw Error('Incompatible feedback');
  return active.length;
}

// Sample only the last 12 observations. The one reset-boundary family can
// jump across the canvas, so these distances are diagnostic only.
export function sample(pos,prev,wrap) {
  let distance=0, moving=0;
  for(let i=0;i<pos.length;i+=2) {
    let x=pos[i]-prev[i],y=pos[i+1]-prev[i+1];
    if(wrap) { x-=512*Math.round(x/512); y-=1024*Math.round(y/1024); }
    const d=Math.hypot(x,y);
    distance+=d;
    if(d>=1) moving++;
  }
  const n=pos.length/2;
  return [Math.round(distance/n*10),Math.round(moving/n*1000)];
}
