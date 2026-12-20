import {play} from './loopPlayer.js';
import {Tour} from './tour.js';
import config from './tourPairs.json';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(location.search);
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
$('loading').textContent='Starting '+tour.pair.a+'…';
for(const pair of config.pairs){
  const a=document.createElement('a');
  a.href='?start='+pair.id;
  a.textContent=pair.id.slice(1)+' · '+pair.a+' → '+pair.b;
  $('pairs').append(a);
}
$('drawer').addEventListener('toggle',()=>{
  for(const a of $('pairs').children){
    if(a.search==='?start='+tour.pair.id)a.setAttribute('aria-current','step');
    else a.removeAttribute('aria-current');
  }
});
play({tour,extra:config.saves,study:'boomerang-tour-18'});
