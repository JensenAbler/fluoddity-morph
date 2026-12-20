import indigo from '../../configs/Jensen/Indigo-flame-society.json';
import glass from '../../configs/Jensen/Glasswing.json';
import orchard from '../../configs/Jensen/Lightning Orchard.json';
import deltas from './children.json';
import routes from './routes.json';
import alternatives from './alternatives.json';
import { encodeShareLink } from '../config/shareLink.ts';
import { HZ } from './clock.js';
import { mountSpeed } from './speed.js';
import { runWorld } from './world.js';
import { SESSION, Journey, lineage, parentsOf, studioUrl, completed, reviewed, afterFeedback, resumeIndex, mergeApprovals } from './core.js';

const $=id=>document.getElementById(id);
const pad=n=>String(n).padStart(2,'0');
const rule=doc=>doc.configs[0].rule;
const queue=deltas.map(([id,name,line,edits])=>({
  id,name,line,rule:new Float32Array(Object.assign([...rule(indigo)],edits))
}));
const speed=mountSpeed(document.querySelector('.stage'));
const founders=new Map([['Indigo Flame Society',indigo],['Lightning Orchard',orchard],['Glasswing',glass]]);
const journey=new Journey([indigo,orchard,glass].map(d=>new Float32Array(rule(d))));
const key='fluoddity.review.07';
const sync=location.hostname==='fluoddity-morph.jensenabler.com';
const uuid=()=>crypto.randomUUID();
const cohort=/^#[a-f0-9]{24}$/.test(location.hash)?location.hash.slice(1):null;
let state={sid:uuid().replaceAll('-',''),cohort,index:0,events:[],sent:0};
let local=true, warning='', syncing=false, stale=false;
let subject='creature', ready=false, since=0, draft=null, lastClick=0, unavailable=false;
try {
  const raw=localStorage.getItem(key);
  if(raw) {
    const saved=JSON.parse(raw);
    if(!Array.isArray(saved.events)||!Number.isInteger(saved.index)||saved.index<0||saved.index>queue.length)
      throw Error('Unreadable review data');
    state=saved;
    if(cohort) state.cohort=cohort;
  }
} catch { local=false; }
try {
  if(state.cohort) mergeApprovals(localStorage,[['Glasswing',glass],['Lightning Orchard',orchard]]);
} catch { warning='Couldn’t update favorites'; }
state.index=resumeIndex(state,queue.length);
state.separateReviews=true;
const active=()=>completed(state.events);
const current=()=>queue[state.index];
const session=i=>Math.floor(i/SESSION);
function status() {
  const pending=state.events.length-state.sent;
  $('status').textContent=stale?'Updated in another tab · Reload this page':
    !local?'Storage unavailable · Export before leaving':
    warning || (!sync?'Saved in this browser':
    pending?(syncing?'Saving…':pending+' waiting to sync'):
    subject==='transition'?'Rate the handoff · Stay on this creature':
    state.events.length?reviewed(active()).size+' of '+queue.length+' reviewed · Saved to Alpha':
    'Rate the creature to advance · Feedback syncs to Alpha');
}
function persist() {
  if(local && !stale) {
    try {localStorage.setItem(key,JSON.stringify(state));}
    catch {local=false;}
  }
  status();
}
async function flush() {
  if(!sync || syncing || stale || state.sent>=state.events.length) return;
  syncing=true;
  status();
  try {
    while(!stale && state.sent<state.events.length) {
      const event=state.events[state.sent];
      const result=await fetch('./api/log',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({sid:state.sid,events:[event]}),keepalive:true,
        signal:AbortSignal.timeout(16000)});
      if(result.status!==204) break;
      state.sent++;
      persist();
    }
  } catch { /* Keep outbox until acknowledged. */ }
  finally { syncing=false; status(); }
}
window.addEventListener('storage',e=>{
  if(e.key===key) {stale=true; status(); enable(false);}
});
window.addEventListener('online',flush);
window.addEventListener('pagehide',flush);
setInterval(flush,20000);

function setSubject(value) {
  subject=value;
  status();
  for(const id of ['transition','creature']) $(id).setAttribute('aria-pressed',String(id===subject));
}
function updateTransition() {
  const rated=active().some(e=>e.subject==='transition' && e.index===state.index &&
    (!journey.fromId || e.fromId===journey.fromId));
  $('transition').textContent=rated?'Transition ✓':'Transition';
  $('transition').disabled=rated || !journey.fromId || !current();
}
function enable(value) {
  ready=value && !!current() && !stale && !unavailable;
  for(const id of ['down','up','comment']) $(id).disabled=!ready;
  $('undo').disabled=!active().length || stale;
  $('replay').disabled=!ready;
}
function compareLinks(item) {
  const doc=structuredClone(indigo);
  doc.configs[0].rule=Array.from(item.rule);
  const rows=$('comparisons');
  rows.replaceChildren();
  function row(role,name,config) {
    const entry=document.createElement('div');
    const caption=document.createElement('div'), heading=document.createElement('small');
    heading.textContent=role;
    caption.append(heading,document.createTextNode(name));
    entry.append(caption);
    const fragment=encodeShareLink(config);
    for(const square of [false,true]) {
      const link=document.createElement('a');
      const shape=square?'Square':'Portrait';
      link.textContent=shape+' ↗';
      link.setAttribute('aria-label','Open '+name+' in a '+shape.toLowerCase()+' world');
      link.href=studioUrl(name,fragment,square);
      link.target='_blank';
      link.rel='noopener';
      entry.append(link);
    }
    rows.append(entry);
  }
  row('Review creature',item.name,doc);
  for(const parent of parentsOf(item.line)) row('Parent',parent,founders.get(parent));
}
let run=1;
function display(old=null,restart=false) {
  const item=current(), index=state.index, s=session(index);
  const done=reviewed(active());
  const onLeg=!!old && old.id!==item?.id;
  run=restart?run+1:1;
  $('run').textContent=restart?'Run '+run:'';
  $('replayText').textContent=restart?'Restarting…':'Restart';
  $('replay').title=item?'Restart '+item.name+' from seed':'Restart';
  $('replay').setAttribute('aria-label',$('replay').title);
  document.title=(item?item.name+(restart?' · Run '+run:''):'Complete')+' · Morph review';
  $('world').setAttribute('aria-label',item?item.name+', live simulation, run '+run:'Review complete');
  $('compare').hidden=!item;
  enable(false);
  $('loading').hidden=true;
  $('actions').hidden=$('target').hidden=$('replay').hidden=!item;
  $('session').textContent=item?'Session '+pad(s+1)+' / '+queue.length/SESSION:'Sessions';
  $('progress').textContent=item?pad(index%SESSION+1)+' / '+SESSION:'Complete';
  $('name').textContent=item?.name||'All sessions complete';
  $('segments').replaceChildren();
  for(let j=0;j<SESSION;j++){
    const node=document.createElement('i'), k=s*SESSION+j;
    node.className=!item || done.has(k)?'done':k===index?'active':'';
    $('segments').append(node);
  }
  $('track').firstChild.style.width='0';
  setSubject('creature');
  if(!item) { $('origin').textContent=done.size+' reviewed · Export in Sessions'; return; }
  const planned=onLeg && queue[index-1]===old && journey.frame>=journey.total;
  journey.start(item.rule,onLeg?old.id:null,planned?routes[index]:0,planned?alternatives[index]:1);
  updateTransition();
  journey.planned=planned;
  journey.sourceName=onLeg?old.name:null;
  journey.initial=onLeg&&!planned ? Array.from(journey.startRule) : null;
  $('origin').textContent=onLeg?'Morphing from '+old.name:lineage(item.line);
  since=performance.now();
  compareLinks(item);
}
function observe(pos,change) {
  if(!current() || !journey.observe(pos,change)) return;
  if(!ready && !stale) {
    $('loading').hidden=true;
    $('replayText').textContent='Restart';
    enable(true);
  }
  if(change.frame<=journey.total) {
    $('track').firstChild.style.width=(change.frame===journey.total?0:100*change.frame/journey.total)+'%';
    if(change.frame===journey.total) $('origin').textContent='Arrived · From '+journey.sourceName;
    else if(journey.paths.length>1) $('origin').textContent='Adjusting transition';
  }
}
function capture() {
  return structuredClone({index:state.index,child:current().id,subject,physicsRate:speed.rate,stepsPerSecond:HZ*speed.rate,
    elapsedMs:Math.round(performance.now()-since),...journey.snapshot(),
    planned:journey.planned,initial:journey.initial});
}
function record(data,next,hold=false) {
  const old=current();
  state.events.push({type:'morph-review',study:7,cohort:state.cohort,eventId:uuid(),
    time:new Date().toISOString(),...data});
  state.index=next;
  persist();
  if(hold) {
    // Do not restart the controller or reset the ongoing transfer and trails.
    updateTransition();
    setSubject(data.undo && !$('transition').disabled?'transition':'creature');
    enable(ready);
  } else {
    display(data.undo?null:old);
  }
  flush();
}
function submit(vote,comment='',info=null) {
  if(!ready || (!vote && !comment) || (vote && lastClick && performance.now()-lastClick<350)) return;
  lastClick=performance.now();
  const event={...(info||capture()),vote,comment};
  record(event,afterFeedback(active(),event,queue.length),event.subject==='transition');
}
$('creature').onclick=()=>setSubject('creature');
$('transition').onclick=()=>setSubject('transition');
$('up').onclick=()=>submit(1);
$('down').onclick=()=>submit(-1);
$('comment').onclick=()=>{
  draft=capture();
  $('send').textContent=draft.subject==='transition'?'Save transition':'Send & advance';
  $('prompt').textContent=subject==='creature'
    ? 'Creature · '+current().name : journey.sourceName+' → '+current().name;
  $('words').value='';
  $('note').showModal();
  $('words').focus();
};
$('cancel').onclick=()=>$('note').close();
$('message').onsubmit=e=>{
  e.preventDefault();
  const comment=$('words').value.trim();
  if(!comment || !ready) return;
  $('note').close();
  submit(null,comment,draft);
};
$('undo').onclick=()=>{
  const previous=active().at(-1);
  if(previous && !stale) {
    lastClick=0;
    const hold=previous.subject==='transition' && previous.index===state.index;
    record({undo:previous.eventId},previous.index,hold);
  }
};
$('replay').onclick=()=>display(null,true);
$('sessions').onclick=()=>{
  const done=reviewed(active());
  $('count').textContent=done.size+' of '+queue.length+' reviewed · '+SESSION+' per session';
  const missed=active().find(e=>e.subject==='transition' && !done.has(e.index) && e.index!==state.index);
  $('missed').hidden=!missed;
  if(missed) {
    $('missed').textContent='Review '+queue[missed.index].name;
    $('missed').disabled=stale;
    $('missed').onclick=()=>{
      $('drawer').close();
      state.index=missed.index;
      persist();
      display();
    };
  }
  $('list').replaceChildren();
  for(let i=0;i<queue.length;i+=SESSION) {
    const b=document.createElement('button');
    const k=queue.findIndex((_,j)=>j>=i && j<i+SESSION && !done.has(j));
    const n=Array.from({length:SESSION},(_,j)=>done.has(i+j)).filter(Boolean).length;
    b.textContent=pad(session(i)+1)+(k<0?' ✓':'');
    b.disabled=k<0 || stale;
    b.className=session(i)===session(state.index)?'here':n?'partial':'';
    b.setAttribute('aria-label','Session '+(session(i)+1)+', '+n+' reviewed');
    b.onclick=()=>{
      $('drawer').close();
      if(k!==state.index) {state.index=k; persist(); display();}
    };
    $('list').append(b);
  }
  $('drawer').showModal();
};
$('close').onclick=()=>$('drawer').close();
$('download').onclick=()=>{
  const link=document.createElement('a');
  link.download='Fluoddity-feedback-07.json';
  link.href=URL.createObjectURL(new Blob([JSON.stringify(state)],{type:'application/json'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
};
if(!sync) $('privacy').textContent='Feedback is stored in this browser. Export it here to keep a copy.';
persist();
flush();
display();
if(current()) $('loading').hidden=false;
runWorld($('world'),indigo,()=>current()?journey.next():{},observe,speed).catch(e=>{
  unavailable=true;
  enable(false);
  $('loading').textContent=e.message+' Reload to retry.';
  $('loading').hidden=false;
});
