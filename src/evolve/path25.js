// Path 25 uses one shared network to forecast motion and rank candidate
// changes. Candidate shapes are analytic. Neither legacy network votes.
import { makeProject } from '../project/project.ts';
import { response, project } from './motionWindow.js';
import { encode, interval, forward, pool } from './motion25.js';
import weights from './path25Weights.js';

const N = 54;
const arc = x => x - Math.round(x);
const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t*t*(3-2*t);
const blend = (a,b,u) => a + (b-a)*u;
const fields = ['sensorGain','sensorAngle','sensorDistance','globalForceMult',
  'drag','strafePower','axialForce','lateralForce','sensorAngleJitter',
  'sensorDistanceJitter','gravityForce','gravityStrafe','gravityTrails',
  'hazardRate','colorSensitivity','trailWeight','mutationScale'];

function valid(p) {
  const c=p.configs[0];
  return c.rule.length===80 && [...c.rule,...Object.values(c),...Object.values(p.world)]
    .every(v=>typeof v!=='number'||Number.isFinite(Math.fround(v)));
}
function mix(a,b,t) {
  const c={...a,rule:a.rule.map((v,i)=>blend(v,b.rule[i],t))};
  for(const k of fields)c[k]=blend(a[k],b[k],t);
  return c;
}
function hue(c) { return c.colorOffset + c.colorSensitivity * response(c)[2]; }
function travel(c) {
  const [a,s]=response(c);
  return s+a/Math.max(.12,1-c.drag);
}
function drive(c, min, w, limit=2.4) {
  return project(c,512*c.globalForceMult*c.axialForce/400,
    Math.max(0,min-response(c)[0]),4,w,limit);
}
function slide(c, speed, w) {
  return project(c,512*c.globalForceMult*c.axialForce*c.strafePower/20,
    speed-travel(c),6,w,1.65);
}
function forecast(c, world, starts) {
  return encode({...c,trailPersistence:world.trailPersistence,
    trailDiffusion:world.trailDiffusion},starts);
}

// A rule with negative forward drive can alternate headings indefinitely.
// For at-risk arrivals, pass through a nearby moving variant instead of
// fading every force toward zero. Only the automatic journey uses it. Keep
// the saved project intact and start the next leg from the same variant.
export function passingTarget(p, starts, model=weights, retry=false) {
  if(!valid(p))return p;
  const c=p.configs[0], [a,s]=response(c);
  if(a>=.065 || !c.axialForce || !c.globalForceMult)return p;
  const x=forecast(c,p.world,starts);
  const y=forward(model,interval(x,x)).y;
  const risk=Math.max(y[0],y[5]);
  // A weak positive drive can also lose its heading in the sparse
  // outskirts. Keep the signed glide in that case, adding only thrust.
  const fragile=a>=0 && a<.065 && Math.abs(travel(c))<1;
  if(!fragile && risk<.43)return p;
  let raised=drive(c,fragile ? .16 : .26,1);
  // A saturated correction can leave the heading alternating even when
  // lateral travel looks fine. Only accept a retry that restores thrust.
  if(retry && response(raised)[0]<0) {
    const retryDrive=drive(c,.26,1,3);
    if(response(retryDrive)[0]>=.065)raised=retryDrive;
  }
  const dest=fragile ? Math.sign(travel(c)||1)*Math.max(.26,Math.abs(travel(c)))
                     : Math.max(.32,Math.min(.72,Math.abs(s)));
  const adjusted=slide(raised,dest,1);
  if(Math.abs(travel(adjusted))>Math.max(2.5,Math.abs(travel(c))))return p;
  const colorOffset=c.colorOffset+arc(hue(c)-hue(adjusted));
  return makeProject({...p,configs:[{...adjusted,colorOffset}]});
}

function evaluate(curve, worlds, starts, model) {
  const rows=[];
  let prev=forecast(curve[0],worlds[0],starts);
  for(let i=1;i<=N;i++){
    const x=forecast(curve[i],worlds[i],starts);
    rows.push(forward(model,interval(prev,x)));
    prev=x;
  }
  let total=0, peak=0, last=0;
  for(const {y} of rows){
    const [still,stop,start,reverse]=y;
    const cost=still + 1.6*stop + 1.1*start + 4.2*reverse;
    total+=cost + still*last + 2.4*reverse;
    peak=Math.max(peak,cost);
    last=still;
  }
  // The sparse trail target is auxiliary. The subjective noise readout
  // did not transfer across session segments and is excluded from ranking.
  let worst=0,mean=0;
  for(let j=0;j<=N-12;j+=3){
    const clip=rows.slice(j,j+12);
    const risk=pool(clip,5).risk;
    worst=Math.max(worst,risk);
    mean+=risk/15;
  }
  let turns=0;
  for(let j=1;j<=N;j++){
    const a=travel(curve[j-1]), b=travel(curve[j]);
    if(a*b<0) turns+=1;
  }
  return total/N + .38*peak + .6*worst + mean + .1*turns;
}

function corridor(base, floor, sign) {
  const lifted = base.map((c,i) => {
    const edge=ease(Math.min(i,N-i)/3);
    return drive(c,floor,edge);
  });
  if(!sign)return lifted;
  // A forward and a reverse corridor compete. Round the change in
  // *signed* speed over several neighboring knots, so a slow glide is
  // possible even when a candidate must change direction.
  const speeds=lifted.map(travel);
  const targets=speeds.map((v,i)=>blend(v,sign*Math.max(.32,sign*v),ease(Math.min(i,N-i)/9)));
  return lifted.map((c,i)=>{
    if(i===0||i===N)return c;
    let sum=0,norm=0;
    for(let j=Math.max(i-5,0);j<=Math.min(i+5,N);j++){
      const w=1+Math.cos(Math.PI*(i-j)/6);
      sum+=w*Math.asinh(3*targets[j]);norm+=w;
    }
    return slide(c,Math.sinh(sum/norm)/3,ease(Math.min(i,N-i)/3));
  });
}

export function planPath25(from,to,starts,model=weights) {
  if(!valid(from)||!valid(to))return null;
  if(from===to||JSON.stringify([from.configs,from.world])===JSON.stringify([to.configs,to.world]))
    return {code:'hold',via:null,at:t=>t>=1?to:from};
  const a=from.configs[0], b=to.configs[0];
  const origin=hue(a), change=arc(hue(b)-origin);
  function world(u) {
    const out={...from.world};
    for(const key of ['trailPersistence','trailDiffusion'])
      out[key]=blend(from.world[key],to.world[key],u);
    return out;
  }
  const worlds=Array.from({length:N+1},(_,i)=>world(ease(i/N)));
  const base=worlds.map((_,i)=>mix(a,b,ease(i/N)));
  let best=Infinity,code,curve;
  // The slight edit cost favors unmodified travel when predictions tie.
  for(const [name,min,sign,cost] of [
    ['blend',0,0,0],['drift',.08,0,.01],['flow',.19,0,.025],
    ['forward',.16,1,.05],['return',.16,-1,.05],
    ['glide',.32,1,.075],['sail',.32,-1,.075],
  ]){
    const candidate=min?corridor(base,min,sign):base;
    // For a direct reversal, prefer a candidate that gives the signed
    // travel more time to cross zero.
    let jump=0;
    for(let j=1;j<=N;j++){
      const l=travel(candidate[j-1]),r=travel(candidate[j]);
      if(l*r<0)jump=Math.max(jump,Math.abs(l-r));
    }
    const value=evaluate(candidate,worlds,starts,model)+cost+.16*Math.min(1,jump);
    if(value<best){best=value;code=name;curve=candidate;}
  }
  if(!curve)return null;
  // At startup an unmodified save can already be braking. At the first
  // positive drive the heading stops alternating, which can turn a large
  // sideways step into a synchronized launch. Ease the onset only for
  // that initial condition, leaving moving entrances and endpoints alone.
  const launches=[];
  if(response(a)[0]<0) {
    for(let j=1;j<N*.4;j++){
      if(response(curve[j-1])[0]<0 && response(curve[j])[0]>=0) launches.push(j/N);
    }
  }
  return {
    code:'25-'+code,via:null,
    at(t) {
      if(t<=0)return from;
      if(t>=1)return to;
      const tick=t*N, i=Math.floor(tick), f=tick-i;
      const w=i===0?f*f*(2-f):i===N-1?f+f*f*(1-f):f;
      const c=mix(curve[i],curve[i+1],w);
      for(const launch of launches){
        if(t<launch-.09 || t>launch+.20)continue;
        const enter=ease(1-(launch-t)/Math.min(launch,.09));
        const release=ease((t-launch-.085)/.115);
        const ramp=.012+.23*ease((t-launch)/.085);
        const cap=Math.min(1,ramp/Math.max(.18,Math.abs(travel(c))));
        c.globalForceMult*=blend(1,cap,enter*(1-release));
      }
      const u=ease(t);
      const raw=origin+u*change-c.colorSensitivity*response(c)[2];
      c.colorOffset=raw-Math.round(raw-blend(a.colorOffset,b.colorOffset,u));
      return makeProject({configs:[c],world:world(u)});
    }
  };
}
