import type { Orchestrator } from './orchestrator/orchestrator.ts';
import type { Status } from './orchestrator/commands.ts';
import type { ParticleSystem } from './particleSystem/particleSystem.ts';
import { FollowLens, pickVisible, smooth, type Scene } from './inspectLens.ts';
import { drawInspectDiagram, type InspectHit } from './inspectDiagram.ts';
import { createInspectRules } from './inspectRules.ts';
import './inspect.css';

const scope = '<circle cx="12" cy="12" r="7"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/><circle cx="12" cy="12" r="1.6"/>';
const eye = '<path d="M2 12S5 5 12 5s10 7 10 7-3 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3.5"/>';
const next = '<path d="M5 5v14l11-7zM19 5v14"/>';
const pause = '<path stroke-width="3" d="M8 5v14M16 5v14"/>';
const play = '<path d="m6 4 13 8-13 8z"/>';
const icon=(body:string)=>'<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linejoin="round" stroke-linecap="round">'+body+'</svg>';
const put=(el:HTMLElement,s:string)=>{if(el.textContent!==s) el.textContent=s;};

export function createInspector(bus:Orchestrator, source:HTMLCanvasElement) {
  const root=document.createElement('div');
  root.dataset.inspectUi='';
  root.id='particle-inspect';
  root.innerHTML=`
    <canvas hidden aria-label="Live neural activations of the tracked particle"></canvas>
    <div class="inspect-tools" role="group" aria-label="Inspect a particle"></div>
    <aside hidden>
      <div class="inspect-caption"><strong></strong><span></span></div>
      <div class="inspect-detail"><span></span><output></output></div>
      <div class="inspect-key"><span>Inputs</span><span>Fourier</span><span>Outputs</span><span>Tap a node</span></div>
    </aside>`;
  document.body.append(root);
  const canvas=root.querySelector('canvas')!;
  const ctx=canvas.getContext('2d')!;
  const ui=root.querySelector<HTMLElement>('.inspect-tools')!;
  const card=root.querySelector('aside')!;
  const name=root.querySelector('strong')!;
  const meta=root.querySelector<HTMLElement>('.inspect-caption span')!;
  const label=root.querySelector<HTMLElement>('.inspect-detail span')!;
  const live=root.querySelector('output')!;
  const key=root.querySelector<HTMLElement>('.inspect-key')!;
  const rules=createInspectRules(bus);
  ui.append(rules.button);
  function control(text:string,path:string,visible=false) {
    const b=document.createElement('button');
    b.type='button'; b.title=text; b.setAttribute('aria-label',text);
    b.innerHTML=icon(path)+(visible?text:'');
    ui.append(b);
    return b;
  }
  const inspect=control('Inspect',scope,true);
  inspect.id='inspect';
  const diagram=control('Show neural network',eye);
  const another=control('Follow another particle',next);
  const freeze=control('Pause',pause);
  let enabled=false, shown=true, selected=-1, paused=false, phase=0;
  let hits:InspectHit[]=[], id:number|null=null;
  let system:ParticleSystem|null=null, guided=false;
  let lens=new FollowLens(), generation=0, pending=false, waiting=0;
  let lastFrame:Status|undefined, oldID=-1;
  let searchSeconds=0;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const scene=():Scene=>({
    state:bus.cameraState, canvas:bus.canvasDimensions,
    viewport:[source.clientWidth,source.clientHeight],trail:bus.showingTrailMap,wrap:bus.inspectionWrap,
  });
  function sync() {
    inspect.setAttribute('aria-pressed',String(enabled));
    inspect.title=enabled?'Return to the full simulation':'Inspect a particle';
    diagram.setAttribute('aria-pressed',String(shown));
    diagram.title=shown?'Hide neural network':'Show neural network';
    diagram.setAttribute('aria-label',diagram.title);
    for (const b of [diagram,another,freeze]) b.hidden=!enabled;
    root.classList.toggle('tracking',enabled || phase>0);
    canvas.hidden=card.hidden=!enabled && phase===0;
    if (canvas.hidden) {
      canvas.width=canvas.height=1;
      hits=[];
    }
  }
  function clearTarget() {
    generation++; pending=false; waiting=0;
    if(system)system.inspectIndex=null;
    if(id!==null)oldID=id;
    id=null;
    hits=[];
    selected=-1;
    lens=new FollowLens();
  }
  function change(on:boolean) {
    enabled=on;searchSeconds=0;
    if(on) shown=true;
    if (!on && phase===0) { clearTarget();bus.setInspection(undefined,0); }
    sync();
  }
  inspect.onclick=()=>change(!enabled);
  diagram.onclick=()=>{shown=!shown;selected=-1;sync();};
  another.onclick=()=>{ clearTarget(); };
  freeze.onclick=()=>bus.dispatch({kind:'togglePause'});
  ui.onkeydown=e=>{if (e.key===' '||e.key==='Enter') e.stopPropagation();};
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && enabled && !document.querySelector('dialog[open]')){
      e.stopPropagation(); change(false);
    }
  },true);
  canvas.onclick=e=>{
    const rect=canvas.getBoundingClientRect();
    const x=e.clientX-rect.left,y=e.clientY-rect.top;
    let nearest=-1,d=Infinity;
    for (const hit of hits) {
      const dist=Math.hypot(x-hit.x,y-hit.y);
      if (dist<=Math.max(18,hit.radius*1.3) && dist<d) { nearest=hit.id;d=dist; }
    }
    selected=selected===nearest?-1:nearest;
  };
  async function acquire(ps:ParticleSystem) {
    const ticket=++generation;
    pending=true;
    try {
      const candidates=await ps.inspectCandidates();
      if (generation!==ticket || ps!==bus.inspectedSystem || !enabled) return;
      const count=bus.inspectionCount;
      id=pickVisible(scene(),candidates.filter(c=>c.index<count),oldID);
      if (id!==null && !guided) ps.inspectIndex=id;
    } catch(error) {
      if (ticket===generation) console.warn('Particle selection unavailable',error);
    } finally {
      if(ticket===generation) pending=false;
    }
  }

  function beforeFrame(elapsed:number) {
    if(!enabled && phase===0)return;
    const dt=Math.max(0,Math.min(.1,elapsed));
    if(bus.activeRecorder) { phase=0; change(false); return; }
    const ps=bus.inspectedSystem;
    if (system!==ps || guided!==bus.guidedInspection || (id!==null && id>=bus.inspectionCount)) {
      clearTarget();system=ps;guided=bus.guidedInspection;
    }
    if (enabled && id===null && !pending && waiting===0) void acquire(ps);
    const p=id===null?null:bus.inspectionReading(id);
    if(enabled && p) phase=Math.min(1,phase+dt/(reduced.matches?.25:2.85));
    if(!enabled) phase=Math.max(0,phase-dt/(reduced.matches?.2:1.85));
    if(!enabled && phase===0){ change(false);return; }
    const [w,h]=[source.clientWidth,source.clientHeight];
    if(!w||!h)return;
    const d=Math.min(2,devicePixelRatio||1);
    if(canvas.width!==Math.round(w*d) || canvas.height!==Math.round(h*d)){
      canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
    }
    ctx.setTransform(d,0,0,d,0,0);
    ctx.clearRect(0,0,w,h);
    hits=[];
    if(!p) {
      waiting+=dt; searchSeconds+=dt;
      if(searchSeconds>5 && !pending){
        put(name,'No live particle yet');
        put(meta,'');
        put(label,'Start playback or choose a rule.');
        put(live,'');
        key.hidden=true;
        if (waiting>2) clearTarget();
        if (!enabled) {phase=0;change(false);}
        return;
      }
      key.hidden=true;
      put(name,'Finding a live particle'); put(meta,''); put(label,'');put(live,'');
      if(waiting>1.5 && !pending)clearTarget();
      if(!enabled){phase=0;change(false);}
      return;
    }
    waiting=0;searchSeconds=0;
    const amount=smooth(phase);
    const frame=lens.frame(scene(),p,amount,p.guided?.028:bus.inspectionRange(p.slot),dt);
    bus.setInspection(frame.view,amount);
    const {x,y}=frame.diagram;
    const reveal=smooth((amount-.55)/.38);
    const opacity=shown?smooth((amount-.64)/.33):0;
    root.dataset.particle=String(p.index);
    root.dataset.zoom=frame.view.zoom.toFixed(3);
    root.dataset.frame=String(p.frame);
    // Keep the underlying world visible throughout the approach.
    ctx.save();
    ctx.fillStyle='rgba(1,4,12,'+(.15*amount+.38*opacity)+')';
    ctx.fillRect(0,0,w,h);
    ctx.globalAlpha=1-.68*opacity;
    ctx.beginPath();
    ctx.arc(x,y,5+15*(1-amount),0,Math.PI*2);
    ctx.lineWidth=1.5;ctx.strokeStyle='#cafff3';ctx.stroke();
    ctx.restore();
    if(opacity>0) {
      ctx.save();ctx.globalAlpha=opacity;
      hits=drawInspectDiagram(ctx,{...frame.diagram,selected});
      ctx.restore();
    }
    const focused=hits.find(n=>n.id===selected);
    put(name,'Particle '+(p.index+1).toLocaleString('en-US'));
    put(meta,(p.guided?'Guided':'Cohort '+(1+Math.floor(p.cohort)))+' · '+frame.view.zoom.toFixed(1)+'× zoom');
    if(focused) {
      put(label,focused.label);put(live,focused.value);
    }else if(!shown) {
      put(label,'Network hidden');put(live,'Tap the eye to show');
    }else if(reveal<.1){
      put(label,'Following');put(live,lastFrame?.projectName || lastFrame?.preset || '');
    }else{
      put(label,'Antennae');
      put(live,(180*p.angle/Math.PI).toFixed(2)+'°  ·  '+p.distance.toFixed(5)+' world units');
    }
    key.hidden=!shown||!!focused||reveal<.1;
    root.dataset.nodes=String(hits.filter(h=>h.id<18).length);
  }
  function update(status:Status,hidden:boolean) {
    lastFrame=status;
    rules.update(status);
    if(paused!==status.paused){
      paused=status.paused;
      freeze.innerHTML=icon(paused?play:pause);
      freeze.title=paused?'Play':'Pause';freeze.setAttribute('aria-label',freeze.title);
    }
    root.hidden=hidden || bus.activeRecorder!==null;
  }
  sync();
  return {beforeFrame,update};
}
