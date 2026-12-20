import {transfer,sample} from './transfer.js';
import {between,TurnLog} from './substeps.js';
import data from './undertow.json';
import {MODEL,plan,next} from './trajectory.js';
import {mountSpeed} from './speed.js';
import {runFamilyWorld} from './familyWorld.js';
import {ShapeHistory} from './shapeHistory.js';
import {VERSION,Pilot,A,B,LENGTH} from './loopPolicy.js';
import {STUDY as original,attribute,mailbox} from './loopEvents.js';

const $=id=>document.getElementById(id);
export function play({tour=null,extra={},study=original,learned=false,fine=false,adjust=false,joined=false,onFirstFrame,onFailure}={}){
  const sid=crypto.randomUUID().replaceAll('-','');
  const sessionStart=performance.now();
  const speed=mountSpeed(document.querySelector('.stage'));
  const pilot=new Pilot({...data.ancestors,...Object.fromEntries(data.children.map(c=>[c.name,c.doc])),...extra},tour);
  if(learned){pilot.planner=(docs,a,b)=>plan(docs,a,b,adjust,joined?transfer:null);pilot.next=next;}
  const version=joined?'joined-22.1':adjust?'turns-21.1':fine?'smooth-21.1':learned?MODEL:VERSION;
  const turns=fine?new TurnLog():null;
  let lastDraw=null;
  const onDraw=(now,budget,last)=>{
    turns.frame(last===null||lastDraw===null?null:now-lastDraw,budget);
    lastDraw=now;
  };
  const opening=tour?.pair.a??A;
  const countPairs=tour?.pairs.length;
  const geometry=new ShapeHistory();
  const live=location.hostname==='fluoddity-morph.jensenabler.com';
  const send=async e=>{
    const res=await fetch('./api/log',{method:'POST',keepalive:true,
      headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(15000),
      body:JSON.stringify({sid:e.sid,events:[e]})});
    return res.status===204;
  };
  let storage=null;
  try{storage=localStorage;}catch{ /* Visible warning while offline. */ }
  const syncText=({pending,durable,busy,missed})=>{
    const line=!live?'Local test · export available':
      pending?(busy?'Saving…':pending+' queued'+(durable?'':' · keep this page open')):'Synced to Alpha';
    $('sync').textContent=line+(missed?' · '+missed+' summaries skipped':'');
    $('hint').textContent=!live?'Local session':pending && !busy?line:
      pending && !durable?'Saving · keep this page open':'Both marks keep the loop running';
  };
  const outbox=mailbox(storage,live?send:null,syncText,study);
  syncText(outbox.state());
  window.addEventListener('online',outbox.flush);
  window.addEventListener('pagehide',outbox.flush);
  document.addEventListener('visibilitychange',outbox.flush);
  setInterval(outbox.flush,15000);
  void outbox.flush();
  if(!live)$('privacy').textContent='Local test. Export to keep these marks.';
  const recent=[],summaries=[];
  const counts={problem:0,highlight:0};
  const num=x=>String(x).padStart(2,'0');
  const digest=pick=>({leg:pick.leg,route:pick.route,from:pick.line,to:pick.name,
    ...(tour?{pair:pick.pair,held:pick.held,start:tour.start}:{}),via:pick.via??null,peak:pick.peak,...(learned?{plan:version}:{score:pick.merit})});
  let latest=null,previous=null,actions=[],step=0,finished=0,selected=null,draft=null,hide,failed=false;
  function post(type,fields){
    const e={study,version,type,sid,eventId:crypto.randomUUID(),time:new Date().toISOString(),
      elapsedMs:Math.round(performance.now()-sessionStart),step,physicsRate:speed.rate,...fields};
    outbox.add(e);
    return e;
  }
  function compact(){
    return {...digest(latest),block:latest.block,...(fine?{turns14:turns.rows.slice()}:{}),
      trace14:pilot.leg!==latest.leg && latest.leg ? summaries.at(-1).trace14 : pilot.trace.snapshot(),decisions:actions.slice(),shapeHistory:geometry.snapshot()};
  }
  function observe(pos,change){
    turns?.observe(pos,change.block);
    step=change.step;
    latest=change;
    if(change.block===1){
      actions=[];
      geometry.reset();
    }
    const row=pilot.observe(pos,step);
    if(row){
      geometry.observe(pos,step,[Math.round(row[4]/10),Math.round(1000*(1-row[2]/row[1]))]);
      if(!learned)actions.push([change.block,change.amount,change.alarm,change.pressure,Number(change.guard)]);
    }
    if(change.block===LENGTH/14){
      finished=change.leg;
      const pass=post('morph-pass',{subject:'diagnostic',...compact()});
      summaries.push(pass);
      if(summaries.length>24)summaries.shift();
    }
    if(change.block===1)previous=summaries.at(-1)||null;
    const reverse=tour?change.reverse:change.line===B;
    if(tour){
      $('a').textContent=reverse?change.name:change.line;
      $('b').textContent=reverse?change.line:change.name;
      if(change.block===1){
        // Each new pair starts at the current creature. Avoid animating back
        // across the whole track when the pair labels switch sides.
        $('dot').style.transitionDuration='0s';
        $('dot').style.left=reverse?'100%':'0%';
        $('dot').getBoundingClientRect();
      }
    }
    const progress=change.block/(LENGTH/14);
    document.querySelector('main').classList.toggle('reverse',reverse);
    $('dot').style.left=((reverse?1-progress:progress)*100)+'%';
    $('dot').style.transitionDuration=Math.min(.24,14/(60*speed.rate))+'s';
    $('number').textContent=tour?'Pair '+change.pair.slice(1)+' / '+countPairs:change.leg?'Crossing '+num(change.leg):'Opening';
    $('world').setAttribute('aria-label',change.leg?change.line+' to '+change.name:'Opening in '+opening);
    $('loading').hidden=true;
    $('problem').disabled=$('star').disabled=false;
    if($('drawer').open)totals();
  }
  function dismiss(){
    clearTimeout(hide);$('receipt').hidden=true;selected=null;
  }
  function receipt(mark,text,details=false){
    clearTimeout(hide);selected=mark;
    $('receipt').hidden=false;
    $('receipt').classList.toggle('issue',details);
    $('ack').textContent=text;
    $('categories').hidden=!details;
    hide=setTimeout(dismiss,details?7200:3200);
  }
  function count(){
    $('problems').textContent=counts.problem;
    $('stars').textContent=counts.highlight;
  }
  function mark(kind){
    if(!latest||failed)return;
    const now=compact(),focus=attribute(now,previous);
    const prevContext=focus===now?null:previous;
    const e=post('morph-moment',{subject:'moment',context:'transition',kind,...now,
      focusLeg:focus.leg,focusRoute:focus.route,
      ...(tour?{focusPair:focus.pair,focusFrom:focus.from,focusTo:focus.to}:{}),
      ...(prevContext?{previousEvent:prevContext.eventId,previousTail:prevContext.trace14.slice(-9)}:{})});
    const m={event:e,category:null,note:'',edits:[],undone:false};
    recent.push(m);
    if(recent.length>160)recent.shift();
    counts[kind]++;count();
    const what=kind==='highlight'?'Starred':'Flagged';
    receipt(m,what+' · '+(focus.leg?(tour?'Pair '+focus.pair.slice(1):'Crossing '+num(focus.leg)):'Opening'),kind==='problem');
  }
  $('star').onclick=()=>mark('highlight');
  $('problem').onclick=()=>mark('problem');
  function edit(m,data){
    if(!m||m.undone)return;
    m.edits.push(post('morph-annotation',{target:m.event.eventId,leg:m.event.focusLeg,...data}));
  }
  function undo(m){
    if(!m||m.undone)return;
    edit(m,{undo:m.event.eventId});
    m.undone=true;
    counts[m.event.kind]--;count();
    if(selected===m)dismiss();
    if($('drawer').open)historyRows();
  }
  $('undo').onclick=()=>undo(selected);
  for(const b of document.querySelectorAll('[data-issue]'))b.onclick=()=>{
    if(!selected)return;
    selected.category=b.textContent;
    edit(selected,{category:b.dataset.issue});
    receipt(selected,b.textContent+' · marked');
  };
  $('other').onclick=()=>{
    if(!selected)return;
    draft=selected;dismiss();
    $('words').value='';
    $('note').showModal();
    $('words').focus();
  };
  $('message').onsubmit=e=>{
    e.preventDefault();
    const comment=$('words').value.trim();
    if(!comment||!draft)return;
    draft.note=comment;
    edit(draft,{comment});
    $('note').close();
    receipt(draft,'Note added');
    draft=null;
  };
  $('cancel').onclick=()=>$('note').close();
  function totals(){
    $('totals').textContent=finished+' completed · '+counts.highlight+' starred · '+counts.problem+' flagged';
    $('direction').textContent=latest?.leg?'Crossing '+num(latest.leg)+' · '+latest.line+' → '+latest.name:'Opening in '+opening;
  }
  function historyRows(){
    totals();
    const panel=$('marks');
    panel.replaceChildren();
    for(const m of recent.filter(r=>!r.undone).slice(-12).reverse()){
      const row=document.createElement('div'),text=document.createElement('span'),btn=document.createElement('button');
      const e=m.event;
      text.textContent=(e.focusLeg?(tour?e.focusFrom+' → '+e.focusTo:'#'+num(e.focusLeg)):'Opening')+' · '+
        (e.kind==='highlight'?'Star':m.category||m.note||'Problem');
      btn.textContent='Undo';btn.onclick=()=>undo(m);
      row.append(text,btn);panel.append(row);
    }
    if(!panel.children.length)panel.textContent='Nothing marked yet.';
  }
  $('open').onclick=()=>{historyRows();$('drawer').showModal();};
  $('close').onclick=()=>$('drawer').close();
  $('export').onclick=()=>{
    const a=document.createElement('a');
    const data={sid,study,version,finished,counts,latestPasses:summaries,recent,pending:outbox.snapshot()};
    a.download='Boomerang-'+sid.slice(0,8)+'.json';
    a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  };
  function advance(){
    const change=pilot.next();
    if(tour)Object.assign(change,{pair:tour.pair.id,reverse:tour.reverse,held:tour.hold});
    return {...change,continuous:true,epoch:1};
  }
  runFamilyWorld($('world'),advance,observe,speed,()=>1,{onFirstFrame,...(fine?{between:joined?sample:between,onDraw}:{})}).catch(e=>{
    failed=true;
    $('problem').disabled=$('star').disabled=true;
    if(onFailure){onFailure(e);return;}
    $('loading').textContent=(e.message||String(e))+' Reload to retry.';
    $('loading').hidden=false;
  });
}
