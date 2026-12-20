// Third Generation: Claude's round-three children of the round-two creatures Jensen liked.
import {completed} from './core.js';
export const COUNT=16;
export const STUDY='nursery-gen3-1';
export const KEY='fluoddity.review.nursery-gen3-1';

export function checkQueue(queue) {
  const ids=new Set(queue.map(item=>item.id));
  if(queue.length!==COUNT || ids.size!==queue.length ||
     queue.some(item=>item.breeder!=='Claude' || !/^#b=/.test(item.parentLink||'') ||
       !item.parent || !item.how ||
       item.doc.version!==9 || item.doc.configs.length!==1 ||
       item.doc.configs[0].rule.length!==80))
    throw Error('Invalid third generation');
}

// The event history is authoritative. A reload or Undo cannot skip a child.
export function position(events,queue) {
  const active=completed(events);
  if(active.length>queue.length || active.some((e,i)=>
    e.index!==i || e.child!==queue[i].id || e.study!==STUDY || e.subject!=='creature'))
    throw Error('Incompatible feedback');
  return active.length;
}
