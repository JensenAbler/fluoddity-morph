import { PhysicsSlider } from '../ui/physicsSlider.ts';
import { startBand, stepBand } from '../perf/fpsBand.ts';

// Use the studio widget. Keep review preferences outside both the studio
// settings and the feedback ledger so dragging never creates a review.
const key='fluoddity.review.speed';
export function mountSpeed(container) {
  const mobile=matchMedia('(pointer: coarse), (max-width: 679px)').matches;
  const prefs={physicsSteps:1,physicsSliderOpen:true,showPhysicsSlider:true};
  let band=startBand(), since=null, frames=0;
  const slider=new PhysicsSlider({mobile,container,send(command) {
    if(command.kind==='editSetting' && command.setting.field==='physicsSteps') {
      prefs.physicsSteps=command.value;
    } else if(command.kind==='editViewPref' && command.field==='physicsSliderOpen') {
      prefs.physicsSliderOpen=command.value;
    } else return;
    try { localStorage.setItem(key,JSON.stringify(prefs)); } catch { /* session only */ }
  }});
  slider.element.classList.toggle('touch-rate',mobile);
  const input=slider.element.querySelector('input[type=range]');
  try {
    const saved=JSON.parse(localStorage.getItem(key) || 'null');
    const n=saved?.physicsSteps;
    if(Number.isInteger(n) && n>=Number(input.min) && n<=Number(input.max)) prefs.physicsSteps=n;
    if(saved?.physicsSliderOpen===false) prefs.physicsSliderOpen=false;
  } catch { /* retain real-time defaults */ }
  slider.setUiHidden(true);
  slider.refresh(prefs,band.band);
  document.addEventListener('visibilitychange',()=>{ since=null; frames=0; });
  return {
    get rate() { return prefs.physicsSteps; },
    presented(now) {
      if(since===null) { since=now; return; }
      frames++;
      const elapsed=now-since;
      if(elapsed<250) return;
      band=stepBand(band,1000*frames/elapsed,now,input.matches(':active'));
      slider.refresh(prefs,band.band);
      frames=0;
      since=now;
    }
  };
}
