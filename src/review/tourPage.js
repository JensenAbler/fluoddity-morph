import {play} from './loopPlayer.js';
import {Tour} from './tour.js';
import config from './tourPairs.json';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(location.search);
const learned=query.get('classic')!=='1';
const index=config.pairs.findIndex(p=>p.id===query.get('start'));
const tour=new Tour(config.pairs,Math.max(0,index));
tour.hold=query.get('loop')==='1';
function mode(){
  $('hold').setAttribute('aria-pressed',String(tour.hold));
  $('mode').textContent=tour.hold?'Resume tour':'Loop pair';
}
$('hold').onclick=()=>{tour.hold=!tour.hold;mode();};
mode();
$('a').textContent=tour.pair.a;
$('b').textContent=tour.pair.b;
$('status').textContent='Starting '+tour.pair.a+'…';
$('help').hidden=true;
const timer=setTimeout(()=>{
  if($('loading').hidden)return;
  $('status').textContent='Still waiting for the first frame. If this is a preview, open the tour in Safari.';
  $('help').hidden=false;
},12000);
function onFirstFrame(){
  clearTimeout(timer);
  $('loading').hidden=true;
}
function onFailure(e){
  clearTimeout(timer);
  $('status').textContent=e?.message||'Unable to start the tour.';
  $('help').hidden=false;
  $('loading').hidden=false;
}
$('variant').textContent=learned?'Neural paths · 20':'Original tour · Unassisted';
if(!learned)$('method').textContent='Original tour. The controller can soften a detour every 14 steps. The simulation runs without motion assistance.';
for(const pair of config.pairs){
  const a=document.createElement('a');
  a.href='?start='+pair.id+(learned?'':'&classic=1');
  a.textContent=pair.id.slice(1)+' · '+pair.a+' → '+pair.b;
  $('pairs').append(a);
}
$('drawer').addEventListener('toggle',()=>{
  for(const a of $('pairs').children){
    if(new URL(a.href).searchParams.get('start')===tour.pair.id)a.setAttribute('aria-current','step');
    else a.removeAttribute('aria-current');
  }
});
try{
  play({tour,extra:config.saves,learned,onFirstFrame,onFailure,
    study:learned?'boomerang-policy-20':'boomerang-tour-18'});
}catch(e){onFailure(e);}
