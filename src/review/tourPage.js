import {play} from './loopPlayer.js';
import {Tour} from './tour.js';
import config from './tourPairs.json';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(location.search);
const learned=query.get('classic')!=='1';
const joined=learned&&query.get('study')==='22';
const fine=joined||(learned&&query.get('study')==='21');
const adjust=joined||(fine&&query.get('timing')!=='1');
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
if(fine){
  document.querySelector('h1').lastChild.textContent=joined?'Tour 22':'Tour 21';
  $('variant').textContent=joined?'Continuous paths · 22':adjust?'Continuous paths · 21':'Continuous paths · Timing only';
  $('method').textContent='The rules and camera change every simulation step. Particles and trails continue across each arrival. '+
    (joined?'The network plans the approach and departure at Snow Waltz and three turns elsewhere. Both saved creatures stay intact.':adjust?'Three return paths use a newly trained readout.':'The network weights are identical to Tour 20.');
  $('privacy').textContent='Marks, movement summaries, direction changes and frame timing sync to Alpha. Unmarked crossings carry no vote.';
}
if(!learned)$('method').textContent='Original tour. The controller can soften a detour every 14 steps. The simulation runs without motion assistance.';
for(const pair of config.pairs){
  const a=document.createElement('a');
  a.href='?start='+pair.id+(joined?'&study=22':fine?'&study=21'+(adjust?'':'&timing=1'):learned?'':'&classic=1');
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
  play({tour,extra:config.saves,learned,fine,adjust,joined,onFirstFrame,onFailure,
    study:joined?'boomerang-joined-22':adjust?'boomerang-turns-21':fine?'boomerang-smooth-21':learned?'boomerang-policy-20':'boomerang-tour-18'});
}catch(e){onFailure(e);}
