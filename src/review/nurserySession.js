// Two Nurseries: ChatGPT's and Claude's children of the same parent, back to back.
import {completed} from './core.js';
export const PAIRS=16;
export const STUDY='nursery-pairs-1';
export const KEY='fluoddity.review.nursery-pairs-1';
export const pairOf=i=>1+Math.floor(i/2);

export function checkQueue(queue) {
  const ids=new Set(queue.map(item=>item.id));
  if(queue.length!==2*PAIRS || ids.size!==queue.length ||
     queue.some((item,i)=>item.pair!==pairOf(i) ||
       !['ChatGPT','Claude'].includes(item.breeder) ||
       item.doc.version!==9 || item.doc.configs.length!==1 ||
       item.doc.configs[0].rule.length!==80) ||
     Array.from({length:PAIRS},(_,p)=>queue[2*p].breeder!==queue[2*p+1].breeder).includes(false))
    throw Error('Invalid nursery pairs');
}

// The event history is authoritative. A reload or Undo cannot skip a child.
export function position(events,queue) {
  const active=completed(events);
  if(active.length>queue.length || active.some((e,i)=>
    e.index!==i || e.child!==queue[i].id || e.study!==STUDY || e.subject!=='creature'))
    throw Error('Incompatible feedback');
  return active.length;
}
