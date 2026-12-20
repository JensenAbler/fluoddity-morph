import { health } from './health.js';

export const FRAMES = 56;
export const SESSION = 12;
export const POOL = 'fluoddity-morph.attractors.v4';

// A review visit is a one-time migration for existing personal pools.
// A new browser should still let the studio seed the entire catalog.
export function mergeApprovals(storage,approved) {
  const flag = 'fluoddity.review.07.approvals';
  if (storage.getItem(flag)) return;
  const pool = JSON.parse(storage.getItem(POOL) || 'null');
  if (!Array.isArray(pool) || !pool.length) return;
  const norm = s => String(s).toLowerCase().replace(/[ _-]/g,'');
  for (const [name,doc] of approved) {
    if (!pool.some(x => norm(x?.name)===norm(name))) pool.push({name,doc,likes:1});
  }
  storage.setItem(POOL,JSON.stringify(pool));
  storage.setItem(flag,'1');
}

export function interpolate(a,b,anchors,code,t) {
  if (t<=0) return a;
  if (t>=1) return b;
  const u = code===1 ? 1-(1-t)**3 : code===2 ? t**3 : t*t*(3-2*t);
  const via = anchors[code-3];
  const k = via ? 3*u*(1-u) : 0;
  return a.map((w,i) => (1-k)*((1-u)*w+u*b[i])+k*(via?.[i]||0));
}

// Same units, cadence and smoothed occupancy grid as the rollout model.
const wrap = (d,size) => d-size*Math.round(d/size);
export function measure(pos,prev) {
  const n = pos.length/2, grid = new Float32Array(24*48);
  let distance=0, moving=0;
  for(let i=0;i<pos.length;i+=2) {
    const x=pos[i], y=pos[i+1];
    const cell=((Math.floor(x*24/512)+36)%24)+24*((Math.floor(y*48/1024)+72)%48);
    grid[cell]+=1/n;
    if(prev) {
      const dx=wrap(x-prev.pos[i],512), dy=wrap(y-prev.pos[i+1],1024);
      const d=Math.sqrt(dx*dx+dy*dy);
      distance+=d;
      if(d>=1) moving++;
    }
  }
  const blur = new Float32Array(grid.length);
  for(let i=0;i<grid.length;i++) {
    const x=i%24;
    blur[i]=.25*(grid[x===0?i+23:i-1]+2*grid[i]+grid[x===23?i-23:i+1]);
  }
  let squared=0, delta=0;
  for(let i=0;i<grid.length;i++) {
    const v=.25*(blur[(i+1128)%1152]+2*blur[i]+blur[(i+24)%1152]);
    grid[i]=v;
    squared+=v*v;
    if(prev) delta+=Math.abs(v-prev.grid[i]);
  }
  const input=[distance/n,moving/n,1/(1152*squared),delta/2];
  if(!input.every(Number.isFinite)) throw Error('The particle field became invalid. Reload to restart this creature.');
  return {pos,grid,input,score:health(...input)};
}

export function danger({input:[d,m,a,t],score}) {
  return d<2 || m<.68 || (a<.01 && t<.12) || (score<.35 && (m<.82 || t<.06));
}

// Each move begins at the last weights submitted to the GPU, including
// interrupted transitions. No changes to the physics step or its state.
export class Journey {
  constructor(anchors) { this.anchors=anchors; }
  start(target,fromId=null,plan=0,alternate=1) {
    this.turn=(this.turn||0)+1;
    this.fromId=fromId;
    this.startRule=this.rule;
    this.target=target;
    this.total=fromId ? FRAMES : 0;
    this.frame=this.at=this.bad=0;
    this.code=plan;
    this.alternate=alternate;
    this.paths=[[0,plan]];
    this.trace=[];
    this.tail=[];
    this.low=0;
    this.floor=1;
    if(!fromId) this.prev=null;
  }
  next() {
    const frame=++this.frame;
    const reset=!this.fromId && frame===1;
    const write=reset || frame<=this.total;
    if(reset) this.rule=this.target;
    else if(write) this.rule=interpolate(this.startRule,this.target,this.anchors,this.code,
      (frame-this.at)/(this.total-this.at));
    return {frame,turn:this.turn,reset,rule:write?this.rule:null};
  }
  observe(pos,change) {
    if(change.turn!==this.turn) return false;
    const obs=measure(pos,this.prev), ready=!!this.prev;
    this.prev=obs;
    if(!ready) return true;
    const {frame}=change;
    const weak=danger(obs);
    const row=[Math.round(obs.input[0]*10),...obs.input.slice(1).map(v=>Math.round(v*1000)),Math.round(obs.score*1000)];
    if(frame<=this.total) this.trace.push(row);
    else {
      this.tail.push(row);
      if(this.tail.length>12) this.tail.shift();
    }
    this.floor=Math.min(this.floor,row[4]/1000);
    if(weak) this.low++;
    this.bad=(weak && frame>8)?this.bad+1:0;
    if(this.bad>=3 && frame<this.total-2 && this.paths.length<3) {
      this.startRule=this.rule;
      this.at=frame;
      this.code=this.paths.length===1?this.alternate:1;
      this.total=Math.min(this.total,frame+(this.paths.length===1?24:8));
      this.paths.push([frame,this.code,this.total]);
      this.bad=0;
    }
    return true;
  }
  snapshot() {
    return {fromId:this.fromId,frame:this.frame,total:this.total,paths:this.paths,
      trace:this.trace,tail:this.tail,low:this.low,floor:this.floor};
  }
}

export function completed(events) {
  const undone=new Set(events.filter(e=>e.undo).map(e=>e.undo));
  return events.filter(e=>!e.undo && !undone.has(e.eventId));
}
// Keep transition feedback in the same undo/sync ledger. Only a response
// about the creature itself fills a timeline slot.
export function reviewed(history) {
  return new Set(history.filter(e=>e.subject!=='transition').map(e=>e.index));
}
export function nextOpen(history,after,count) {
  const done=reviewed(history);
  for(let i=1;i<=count;i++) {
    const k=(after+i)%count;
    if(!done.has(k)) return k;
  }
  return count;
}

export function afterFeedback(history,event,count) {
  if(event.subject==='transition') return event.index;
  return nextOpen([...history,event],event.index,count);
}

// The previous player advanced even on transition feedback. Recover the
// most recent missed destination once without changing any recorded vote.
export function resumeIndex(state,count) {
  const history=completed(state.events);
  const last=history.at(-1);
  if(!state.separateReviews && last?.subject==='transition' &&
      last.index>=0 && last.index<count && !reviewed(history).has(last.index)) {
    return last.index;
  }
  return state.index===count ? nextOpen(history,-1,count) : state.index;
}

// The route source and the genetic parent can be different creatures.
export function parentsOf(line) {
  return line==='Cross' ? ['Glasswing','Lightning Orchard'] : [line];
}
export function lineage(line) {
  return 'Child of '+parentsOf(line).join(' × ');
}
export function studioUrl(name,fragment,square=false) {
  const aspect=square?'1':'0.5';
  return './?noevolve&nocamera&worldSize=0.5&canvasAspect='+aspect+
    '&name='+encodeURIComponent(name)+fragment;
}
