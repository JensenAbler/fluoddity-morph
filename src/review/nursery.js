import lineup from './nursery.json';
import { decodeShareLink, encodeShareLink } from '../config/shareLink.ts';
import { completed, studioUrl } from './core.js';
import { HZ } from './clock.js';
import { mountSpeed } from './speed.js';
import { runFamilyWorld } from './familyWorld.js';
import { label, sample } from './familySession.js';
import { KEY, PAIRS, STUDY, checkQueue, pairOf, position } from './nurserySession.js';

// Two Nurseries. ChatGPT's and Claude's child of the same parent play back to
// back, labelled with who bred them. The engine, clock, speed control and
// feedback ledger are the Beyond Indigo review's, unchanged.

// Each creature is stored as its share-link fragment, the same bytes the studio opens.
const queue=lineup.map(item=>({...item,doc:decodeShareLink(item.link)}));
checkQueue(queue);
const $=id=>document.getElementById(id);
const speed=mountSpeed(document.querySelector('.stage'));
const uuid=()=>crypto.randomUUID();
const cohort=/^#[a-f0-9]{24}$/.test(location.hash)?location.hash.slice(1):null;
const key=KEY+(cohort?'.'+cohort:'');
const sync=location.hostname==='fluoddity-morph.jensenabler.com';
let state={sid:uuid().replaceAll('-',''),cohort,study:STUDY,events:[],sent:0,index:0};
let local=true, stale=false, syncing=false, failed=false, ready=false;
let epoch=0, run=0, since=0, prev=null, tail=[], step=0, draft=null, lastClick=-Infinity;
try {
  const raw=localStorage.getItem(key);
  if(raw) {
    const saved=JSON.parse(raw);
    if(saved.study!==STUDY || saved.cohort!==cohort || !Array.isArray(saved.events) ||
       !Number.isInteger(saved.sent) || saved.sent<0 || saved.sent>saved.events.length)
      throw Error('Incompatible review data');
    saved.index=position(saved.events,queue);
    state=saved;
  }
} catch { local=false; }

function status() {
  const pending=state.events.length-state.sent;
  const text=stale?'Updated in another tab · Reload to continue':
    !local?'Storage unavailable · Export before leaving':
    !sync?'Saved in this browser':
    pending?(syncing?'Saving…':pending+' waiting to sync'):
    state.events.length?'Saved to Alpha':'Vote or comment to advance';
  $('status').textContent=state.index+' of '+queue.length+' reviewed · '+text;
}
function persist() {
  if(local && !stale) {
    try { localStorage.setItem(key,JSON.stringify(state)); } catch { local=false; }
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
  } catch { /* Keep the outbox until acknowledged. */ }
  finally { syncing=false; status(); }
}
window.addEventListener('storage',e=>{
  if(e.key===key) { stale=true; status(); enable(false); }
});
window.addEventListener('online',flush);
window.addEventListener('pagehide',flush);
setInterval(flush,20000);

const current=()=>queue[state.index];
const shown=()=>current()||queue.at(-1);
const fragment=new Map(queue.map(item=>[item.id,encodeShareLink(item.doc)]));
const childUrl=(item,square=false)=>studioUrl(item.name,fragment.get(item.id),square);
function compare(item) {
  const rows=$('comparisons');
  rows.replaceChildren();
  for(const child of [true,false]) {
    const grand=!child && item.code==='N02';
    const name=child?item.name:label(item.line);
    const entry=document.createElement('div'), caption=document.createElement('div');
    const role=document.createElement('small');
    role.textContent=child?item.breeder+'\u2019s creature':grand?'Grandparent':'Parent';
    caption.append(role,document.createTextNode(name));
    entry.append(caption);
    for(const square of [false,true]) {
      const a=document.createElement('a');
      const shape=square?'Square':'Portrait';
      a.textContent=shape+' ↗';
      a.setAttribute('aria-label','Open '+name+' in a '+shape.toLowerCase()+' world');
      a.href=child?childUrl(item,square):'./?preset='+encodeURIComponent(item.line)+
        '&noevolve&nocamera&worldSize=0.5&canvasAspect='+(square?'1':'0.5');
      a.target='_blank';
      a.rel='noopener';
      entry.append(a);
    }
    rows.append(entry);
  }
}
function enable(value) {
  ready=value && !failed && !stale;
  for(const id of ['up','down','comment']) $(id).disabled=!ready || !current();
  $('undo').disabled=stale || !state.index;
  $('replay').disabled=!ready;
}
function display(restart=false) {
  const item=shown(), index=state.index;
  const done=!current();
  // The final child stays alive after the final vote.
  const keepPlaying=done && !restart && epoch>0;
  if(!keepPlaying) {
    epoch++;
    run=restart?run+1:1;
    prev=null; tail=[]; step=0;
    since=performance.now();
    enable(false);
    $('loading').hidden=false;
    $('loading').textContent=restart?'Restarting…':'Starting '+item.name+'…';
    $('replayText').textContent=restart?'Restarting…':'Restart';
  } else enable(true);
  $('session').textContent=done?'Two Nurseries':'Pair '+pairOf(index)+' / '+PAIRS;
  $('sessions').setAttribute('aria-label',$('session').textContent+' · Two Nurseries review menu');
  $('progress').textContent=done?'Complete':(index%2+1)+' of 2';
  $('actions').hidden=done;
  $('origin').textContent=(done?'All reviewed · ':'')+item.breeder+'\u2019s child of '+item.parent;
  $('name').textContent=item.name+' ';
  const badge=document.createElement('span');
  badge.id='breeder'; badge.className=item.breeder; badge.textContent=item.code;
  $('name').append(badge);
  $('run').textContent=run>1?'Run '+run:'';
  $('replay').title='Restart '+item.name+' from seed';
  $('replay').setAttribute('aria-label',$('replay').title);
  $('world').setAttribute('aria-label',item.name+', live simulation, run '+run);
  document.title=item.name+(run>1?' · Run '+run:'')+' · Two Nurseries';
  $('segments').replaceChildren();
  for(let i=0;i<queue.length;i++) {
    const marker=document.createElement('i');
    marker.className=i<index?'done':i===index?'active':'';
    $('segments').append(marker);
  }
  status();
}

function observe(pos,change) {
  if(change.epoch!==epoch || stale) return;
  step=change.step;
  if(prev) {
    tail.push(sample(pos,prev,change.doc.world.boundary_conditions===1));
    if(tail.length>12) tail.shift();
  }
  prev=pos;
  if(!ready) {
    $('loading').hidden=true;
    $('replayText').textContent='Restart';
    enable(true);
  }
}
function capture() {
  const item=current();
  return {index:state.index,child:item.id,subject:'creature',family:item.line,
    breeder:item.breeder,code:item.code,name:item.name,pair:pairOf(state.index),run,step,physicsRate:speed.rate,stepsPerSecond:HZ*speed.rate,
    elapsedMs:Math.round(performance.now()-since),mode:'seed',tail:tail.slice()};
}
function record(data) {
  state.events.push({type:'morph-review',study:STUDY,cohort,eventId:uuid(),
    time:new Date().toISOString(),...data});
  state.index=position(state.events,queue);
  persist();
  display();
  flush();
}
function submit(vote,comment='',info=null) {
  if(!ready || !current() || (!vote && !comment) ||
     (vote && performance.now()-lastClick<350)) return;
  lastClick=performance.now();
  record({...(info||capture()),vote,comment});
}
$('up').onclick=()=>submit(1);
$('down').onclick=()=>submit(-1);
$('comment').onclick=()=>{
  draft=capture();
  $('prompt').textContent='Comment · '+current().name;
  $('words').value='';
  $('note').showModal();
  $('words').focus();
};
$('cancel').onclick=()=>$('note').close();
$('message').onsubmit=e=>{
  e.preventDefault();
  const comment=$('words').value.trim();
  if(!comment || !ready || draft?.child!==current()?.id) return;
  $('note').close();
  submit(null,comment,draft);
};
$('undo').onclick=()=>{
  const previous=completed(state.events).at(-1);
  if(previous && !stale) {
    lastClick=-Infinity;
    record({undo:previous.eventId});
  }
};
$('replay').onclick=()=>display(true);
$('sessions').onclick=()=>{
  $('count').textContent=state.index+' of '+queue.length+' reviewed';
  compare(shown());
  $('lineup').replaceChildren();
  queue.forEach((item,i)=>{
    if(i%2===0) {
      const h=document.createElement('h3');
      h.textContent='Pair '+pairOf(i);
      $('lineup').append(h);
    }
    const a=document.createElement('a'), family=document.createElement('span');
    a.href=childUrl(item);
    a.target='_blank';
    a.rel='noopener';
    a.textContent=(i<state.index?'✓ ':'')+item.name;
    a.classList.toggle('now',state.index===i);
    a.classList.add(item.breeder);
    family.textContent=item.code+' ↗';
    a.append(family);
    $('lineup').append(a);
  });
  $('roster').open=!current();
  $('drawer').showModal();
};
$('close').onclick=()=>$('drawer').close();
$('download').onclick=()=>{
  const link=document.createElement('a');
  link.download='Two-Nurseries-feedback.json';
  link.href=URL.createObjectURL(new Blob([JSON.stringify(state)],{type:'application/json'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
};
if(!sync) $('privacy').textContent='Feedback is stored in this browser. Export it here to keep a copy.';
persist();
flush();
display();
runFamilyWorld($('world'),()=>({doc:shown().doc,epoch}),observe,speed,()=>epoch).catch(e=>{
  failed=true;
  enable(false);
  $('loading').textContent=(e.message||String(e))+' Reload to retry.';
  $('loading').hidden=false;
});
