import data from './undertow.json';
import { ShapeHistory } from './shapeHistory.js';
import { encodeShareLink } from '../config/shareLink.ts';
import { studioUrl } from './core.js';
import { HZ } from './clock.js';
import { mountSpeed } from './speed.js';
import { runFamilyWorld } from './familyWorld.js';
import { SIZE, roundOf, sample } from './familySession.js';
import { PATHS, START, END, atStep, checkQueue, position, ratings } from './undertowSession.js';
import { STUDY as SECOND, CROSSINGS, routeStep, CrossingTrace } from './crossings.js';
const mode=new URLSearchParams(location.search).get('paths');
const second=mode==='2', paths=second||mode==='1';
const trace=second?new CrossingTrace():null;
let revisit=null;
const STUDY=second?SECOND:paths?'undertow-paths-1':15, subject=paths?'transition':'creature';
const KEY='fluoddity.review.'+STUDY, title=second?'Crossings II':paths?'Crossings':'Undertow';
const queue=second?CROSSINGS:paths?PATHS:data.children;
const parents=second?{...data.ancestors,...Object.fromEntries(data.children.map(c=>[c.name,c.doc]))}:data.ancestors;
checkQueue(data.children,parents);
const shapeLog=new ShapeHistory();
const $=id=>document.getElementById(id);
const speed=mountSpeed(document.querySelector('.stage'));
const uuid=()=>crypto.randomUUID();
const cohort=/^#[a-f0-9]{24}$/.test(location.hash)?location.hash.slice(1):null;
const key=KEY+(cohort?'.'+cohort:'');
const sync=location.hostname==='fluoddity-morph.jensenabler.com';
let state={sid:uuid().replaceAll('-',''),cohort,study:STUDY,events:[],sent:0,index:0};
let local=true, stale=false, syncing=false, failed=false, ready=false;
let flash, marks=0, lastMark=-Infinity;
let epoch=0, run=0, since=0, prev=null, tail=[], step=0, draft=null, lastClick=-Infinity;
try {
  const raw=localStorage.getItem(key);
  if(raw) {
    const saved=JSON.parse(raw);
    if(saved.study!==STUDY || saved.cohort!==cohort || !Array.isArray(saved.events) ||
       !Number.isInteger(saved.sent) || saved.sent<0 || saved.sent>saved.events.length)
      throw Error('Incompatible review data');
    saved.index=position(saved.events,queue,STUDY,subject);
    state=saved;
  }
} catch { local=false; }

function status() {
  const pending=state.events.length-state.sent;
  const text=stale?'Updated in another tab · Reload to continue':
    !local?'Storage unavailable · Export before leaving':
    !sync?'Saved in this browser':
    pending?(syncing?'Saving…':pending+' waiting to sync'):
    state.events.length?'Saved to Alpha':paths?'Rate after the crossing':'Vote or comment to advance';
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
const shown=()=>current()||revisit||queue.at(-1);
const fragment=new Map(data.children.map(item=>[item.id,encodeShareLink(item.doc)]));
const childUrl=(item,square=false)=>studioUrl(item.name,fragment.get(item.id),square);
const ancestorUrl=(name,square=false)=>studioUrl(name,encodeShareLink(parents[name]),square);
$('track').hidden=!paths;
$('roster').hidden=paths;
if(paths){
  document.body.classList.add('paths');
  $('heading').textContent=title;
  $('instructions').textContent='Rate the crossing itself. Each of two journeys plays three different ways. The route stays hidden until you finish. The buttons unlock on arrival, and the destination stays alive until you respond.';
  $('tip').textContent='Restart replays the entire crossing. Each trial starts fresh. The field stays continuous throughout the crossing.';
}
for(const link of [$('other'),$('next')]){
  link.href='./undertow.html'+(paths?'':'?paths=1')+location.hash;
  link.textContent=paths?'Open the 12 creatures →':'Review 6 crossings →';
}
if(second) {
  document.body.classList.add('second');
  $('flags').prepend($('mark'));
  $('markTip').textContent='Tap ★ for a highlight, Strays stalled for a few particles, or Scene stalled for a pause in the whole form. These save a timestamp without advancing. Rate the crossing after it arrives.';
  $('other').hidden=true;
  $('next').textContent='See routes and replay';
  $('next').href='#routes';
  $('next').onclick=e=>{e.preventDefault();$('sessions').click();};
}
function compare(item) {
  const rows=$('comparisons');
  rows.replaceChildren();
  const links=[
    [paths?'Arrival':'Review creature',item.name,sq=>paths?ancestorUrl(item.name,sq):childUrl(item,sq)],
    [paths?'Departure':'Parent',item.line,sq=>ancestorUrl(item.line,sq)]
  ];
  for(const [kind,name,url] of links) {
    const entry=document.createElement('div'), caption=document.createElement('div');
    const role=document.createElement('small');
    role.textContent=kind;
    caption.append(role,document.createTextNode(name));
    entry.append(caption);
    for(const square of [false,true]) {
      const a=document.createElement('a');
      const shape=square?'Square':'Portrait';
      a.textContent=shape+' ↗';
      a.setAttribute('aria-label','Open '+name+' in a '+shape.toLowerCase()+' world');
      a.href=url(square);
      a.target='_blank';
      a.rel='noopener';
      entry.append(a);
    }
    rows.append(entry);
  }
}
function enable(value) {
  ready=value && !failed && !stale;
  for(const id of ['up','down','comment']) $(id).disabled=!ready || !current() || (paths && step<END);
  $('mark').disabled=!ready || !current();
  if(second)for(const id of ['stray','scene'])$(id).disabled=$('mark').disabled;
  $('undo').disabled=stale || !state.index;
  $('replay').disabled=!ready;
}
function display(restart=false) {
  if(current())revisit=null;
  const item=shown(), index=state.index;
  const done=!current();
  // The final child stays alive after the final vote.
  const keepPlaying=done && !restart && epoch>0;
  if(!keepPlaying) {
    epoch++;
    run=restart?run+1:1;
    prev=null; tail=[]; step=0; marks=0; lastMark=-Infinity; shapeLog.reset(); trace?.reset();
    for(const id of ['stray','scene'])$(id).classList.remove('flash');
    clearTimeout(flash);
    $('mark').classList.remove('flash');
    $('marked').textContent='Mark moment';
    $('track').firstChild.style.width='0%';
    since=performance.now();
    enable(false);
    $('loading').hidden=false;
    $('loading').textContent=restart?'Restarting…':'Starting '+(paths?item.line:item.name)+'…';
    $('replayText').textContent=restart?'Restarting…':'Restart';
  } else enable(true);
  $('session').textContent=done||paths?title:'Round '+roundOf(index)+' / 2';
  $('sessions').setAttribute('aria-label',$('session').textContent+' · '+title+' review menu');
  $('progress').textContent=done?'Complete':second?(index+1)+' of '+queue.length:(index%SIZE+1)+' of '+SIZE;
  $('actions').hidden=done;
  $('next').hidden=!done;
  $('mark').hidden=done;
  $('flags').hidden=!second || done;
  $('origin').textContent=(done?'All reviewed · ':'')+(paths?'Departure · '+item.line:'Child of '+item.line);
  $('name').textContent=paths?item.line+' → '+item.name:item.name;
  if(paths && done)$('origin').textContent=revisit?'Replay '+(1+queue.indexOf(item))+' · '+item.label:'All crossings reviewed';
  $('run').textContent=run>1?'Run '+run:'';
  $('replay').title=paths?'Restart crossing from '+item.line:'Restart '+item.name+' from seed';
  $('replay').setAttribute('aria-label',$('replay').title);
  $('world').setAttribute('aria-label',item.name+', live simulation, run '+run);
  document.title=$('name').textContent+(run>1?' · Run '+run:'')+' · '+title;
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
  trace?.observe(pos,prev,step);
  shapeLog.observe(pos,step,tail.at(-1));
  if(paths && current()){
    const pct=Math.max(0,Math.min(100,Math.round(100*(step-START)/(END-START))));
    $('track').firstChild.style.width=pct+'%';
    if(step<=END+14)$('origin').textContent=step<=START?'Departure · '+shown().line:
      step<END?'Crossing · '+pct+'%':'Arrived · Rate the crossing';
    if(step===END)enable(true);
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
  return {index:state.index,child:item.id,subject,family:item.line,
    ...(paths?{from:item.line,to:item.name,via:item.via,amount:item.amount,start:START,end:END}:{}),
    ...(second?{route:item.code,trace14:trace.snapshot()}:{}),
    round:roundOf(state.index),run,step,physicsRate:speed.rate,stepsPerSecond:HZ*speed.rate,
    elapsedMs:Math.round(performance.now()-since),mode:paths?'path':'seed',tail:tail.slice(),
    ...(shapeLog?{shapeHistory:shapeLog.snapshot()}:{})};
}
function record(data,advance=true) {
  state.events.push({type:'morph-review',study:STUDY,cohort,eventId:uuid(),
    time:new Date().toISOString(),...data});
  state.index=position(state.events,queue,STUDY,subject);
  persist();
  if(advance)display();
  flush();
}
function submit(vote,comment='',info=null) {
  if(!ready || !current() || (paths && step<END) || (!vote && !comment) ||
     (vote && performance.now()-lastClick<350)) return;
  lastClick=performance.now();
  record({...(info||capture()),vote,comment});
}
function mark(kind) {
  if(!ready||!current()||performance.now()-lastMark<350)return;
  lastMark=performance.now();
  const event=capture();
  record({...event,...(second?{kind}:{}),type:'morph-moment',subject:'moment',context:subject,
    shapeHistory:event.shapeHistory.slice(-24),mark:++marks},false);
  clearTimeout(flash);
  $('mark').classList.add('flash');
  for(const id of ['stray','scene'])$(id).classList.toggle('flash',kind===id);
  const what=kind==='stray'?'Strays':kind==='scene'?'Scene':'Marked';
  $('marked').textContent=what+' · '+marks;
  flash=setTimeout(()=>{
    $('mark').classList.remove('flash');
    for(const id of ['stray','scene'])$(id).classList.remove('flash');
    $('marked').textContent='Mark moment · '+marks;
  },1250);
};
$('mark').onclick=()=>mark('highlight');
$('stray').onclick=()=>mark('stray');
$('scene').onclick=()=>mark('scene');
$('up').onclick=()=>submit(1);
$('down').onclick=()=>submit(-1);
$('comment').onclick=()=>{
  draft=capture();
  $('prompt').textContent='Comment · '+$('name').textContent;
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
  const previous=ratings(state.events).at(-1);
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
  if(paths && current())$('instructions').textContent='Rate the crossing itself. The buttons unlock on arrival. Each route stays hidden until you finish.';
  if(!second && paths && !current())$('instructions').textContent=PATHS.map((r,i)=>
    (i+1)+'. '+r.line+' → '+r.name+' · '+(r.via?'via '+r.via+' ('+Math.round(r.amount*100)+'%)':'direct')).join('\n');
  if(second && !current()){
    $('instructions').textContent='Tap any route to watch it again. Replays leave your ratings unchanged.';
    $('routes').replaceChildren();
    queue.forEach((route,i)=>{
      const btn=document.createElement('button'),col=document.createElement('span'),dir=document.createElement('small');
      dir.textContent=route.line+' → '+route.name;
      col.append(dir,document.createTextNode((i+1)+'. '+route.label));
      btn.append(col,document.createTextNode('↻'));
      btn.onclick=()=>{
        if(current()||stale)return;
        $('drawer').close();
        revisit=route;
        run=0;
        display(true);
      };
      $('routes').append(btn);
    });
  }
  $('routes').hidden=!second || !!current();
  if(paths)$('instructions').style.whiteSpace='pre-line';
  if(!paths)queue.forEach((item,i)=>{
    if(i%SIZE===0) {
      const h=document.createElement('h3');
      h.textContent='Round '+roundOf(i);
      $('lineup').append(h);
    }
    const a=document.createElement('a'), family=document.createElement('span');
    a.href=childUrl(item);
    a.target='_blank';
    a.rel='noopener';
    a.textContent=(i<state.index?'✓ ':'')+item.name;
    a.classList.toggle('now',state.index===i);
    family.textContent=item.line+' ↗';
    a.append(family);
    $('lineup').append(a);
  });
  $('roster').open=!current();
  $('drawer').showModal();
};
$('close').onclick=()=>$('drawer').close();
$('download').onclick=()=>{
  const link=document.createElement('a');
  link.download=title.replaceAll(' ','-')+'-feedback-'+STUDY+'.json';
  link.href=URL.createObjectURL(new Blob([JSON.stringify(state)],{type:'application/json'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
};
if(!sync) $('privacy').textContent='Feedback is stored in this browser. Export it here to keep a copy.';
persist();
flush();
display();
runFamilyWorld($('world'),()=>({
  doc:second?routeStep(shown(),parents,step):paths?atStep(shown(),parents,step):shown().doc,continuous:paths,epoch
}),observe,speed,()=>epoch).catch(e=>{
  failed=true;
  enable(false);
  $('loading').textContent=(e.message||String(e))+' Reload to retry.';
  $('loading').hidden=false;
});
