import type { CameraState } from './camera/cameraState.ts';
import type { InspectionView } from './camera/cameraUniforms.ts';
import { GLOBE_RADIUS } from './camera/sphere.ts';
import { onGlobe } from './particleSystem/globe.ts';
import { letterboxScale, worldToScreenNdc, worldToUv, type Vec2 } from './particleSystem/coords.ts';
import type { InspectSnapshot } from './particleSystem/inspection.ts';
import type { InspectDiagramData } from './inspectDiagram.ts';

type Normal = readonly [number,number,number];
export type Reading = InspectSnapshot & { guided?: boolean };
const clamp = (x:number, a=0, b=1) => Math.min(b,Math.max(a,x));
export function smooth(x:number):number { const v=clamp(x); return v*v*(3-2*v); }
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const tau=Math.PI*2;
const radius=1/Math.sqrt(Math.PI);
function unit(x:number,y:number):Vec2 {
  const n=Math.hypot(x,y);
  return n>1e-12 ? [x/n,y/n] : [1,0];
}

export interface Scene {
  state: CameraState;
  canvas: Vec2;
  viewport: Vec2;
  trail: boolean;
  wrap: boolean;
}

export function normalAt(uv:Vec2): Normal {
  const n=new Float32Array(3);
  onGlobe(uv[0],uv[1],n);
  return [n[0]!,n[1]!,n[2]!];
}

// Same tangent basis and exponential map as sphere_step in surface.wgsl.
export function sphereStep(n:Normal, [dx,dy]:Vec2):Normal {
  const d=Math.hypot(dx,dy);
  if (!d) return n;
  const [x,y,z]=n, [a,b]=unit(x,y);
  const k=(1-z)*(a*dx+b*dy), cs=Math.cos(d/radius), sn=Math.sin(d/radius)/d;
  return [x*cs+(dx-a*k)*sn,y*cs+(dy-b*k)*sn,z*cs-(x*dx+y*dy)*sn];
}

// The same camera as camera.wgsl, camBrush.wgsl and depth.wgsl. Depth
// relief is display-only, and fades to zero before sensors are shown.
export function project(scene: Scene, pos: Vec2, yaw=scene.state.sphere.yaw,
  pitch=scene.state.sphere.pitch, normal?:Normal): Normal {
  const {state,canvas,viewport:[w,h]}=scene, orbit=state.sphere;
  if (!orbit.enabled) {
    const ndc=worldToScreenNdc(pos,canvas,[w,h],state.pan,state.zoom);
    return [ndc[0],ndc[1],1];
  }
  const uv=worldToUv(pos,canvas);
  const cp=Math.cos(pitch), sp=Math.sin(pitch);
  let x:number,y:number,z:number;
  let scale=GLOBE_RADIUS*orbit.zoom*Math.min(w,h);
  if(orbit.spherical){
    const [a,b,c]=normal??normalAt(uv);
    x=a*Math.cos(yaw)+c*Math.sin(yaw);
    const depth=c*Math.cos(yaw)-a*Math.sin(yaw);
    y=cp*b+sp*depth;
    z=cp*depth-sp*b;
    if (!scene.trail) scale*=.75/(1-orbit.depth.mix.perspective*z);
  }else{
    const u=tau*(uv[0]-.5)+yaw, v=tau*(uv[1]-.5);
    const r=.69+.31*Math.cos(v), b=.31*Math.sin(v);
    x=r*Math.sin(u);
    y=cp*b+sp*r*Math.cos(u);
    z=cp*r*Math.cos(u)-sp*b;
  }
  return [scale*x/w,scale*y/h,z];
}

// The closest periodic image is the one actually drawn by camBrush.wgsl.
function inView(scene:Scene, x:number, y:number, view:InspectionView):Vec2 {
  let dx=x-view.center[0],dy=y-view.center[1];
  if(view.wrap) {
    const [sx,sy]=letterboxScale(scene.canvas,scene.viewport);
    const period=2*scene.state.zoom;
    dx-=sx*period*Math.round(dx/(sx*period));
    dy-=sy*period*Math.round(dy/(sy*period));
  }
  return [dx*view.zoom,dy*view.zoom];
}

export function pickVisible(scene:Scene, candidates:readonly {index:number,pos:Vec2,size:number}[],
  exclude=-1, view?:InspectionView):number|null {
  let best=Infinity, id:number|null=null;
  for (const c of candidates) {
    if (!(c.size>0)) continue;
    const [a,b,z]=project(scene,c.pos,view?.yaw,view?.pitch);
    const [x,y]:Vec2=view?inView(scene,a,b,view):[a,b];
    if(view && (c.index===exclude || Math.abs(x)>1 || Math.abs(y)>1)) continue;
    const score=x*x+y*y+.53*(1-z)+(Math.max(Math.abs(x),Math.abs(y))>1?5:0)+(c.index===exclude?100:0);
    if (score<best) { id=c.index; best=score; }
  }
  return id;
}

// Full zoom advances 0.8 ordinary ticks per wall second, down from 4.
// Divide the interval into actual solver calls; never skip a display frame
// or advance by more than one native tick in a call.
export const INSPECT_TICKS_PER_SECOND = .8;
export class InspectionClock {
  timestep = 1;
  rate = 1;
  schedule(normal:number, progress:number, dt:number, paused=false):number {
    if (progress<=0) { this.rate=1; this.timestep=1; return normal; }
    if (paused) return 0;
    const seconds=dt>0 ? Math.min(.1,dt) : 1/60;
    const target=seconds*INSPECT_TICKS_PER_SECOND;
    const interval=target*(Math.max(target,normal)/target)**(1-clamp(progress));
    const steps=Math.max(1,Math.ceil(interval));
    this.rate=interval/Math.max(target,normal);
    this.timestep=interval/steps;
    return steps;
  }
}

export class FollowLens {
  private yawOffset=0;
  private maxPower=0;
  private lastPoint:Vec2|null=null;
  private drift:Vec2=[0,0];
  private lastCenter:Vec2|null=null;
  private slide?:{
    from:InspectionView, duration:number, elapsed:number, turn:number, offset:Vec2
  };

  private held?:{view:InspectionView, amount:number};

  get attached():boolean { return !this.held; }

  // Freeze the lens, never the reading. A tap or a rule change can replace
  // the inspected particle without changing this world-space viewpoint.
  detach(view:InspectionView, amount=1):void {
    this.slide=undefined;
    this.held={view,amount};
  }

  private detachedView(scene:Scene,t:number):InspectionView|undefined {
    const hold=this.held;
    if(!hold) return;
    const v=hold.view;
    // Detaching during the approach holds the current zoom. Continue the
    // slowdown and the return to the native sensing surface independently.
    hold.amount=Math.max(hold.amount,t);
    const flatten=smooth(t/.69);
    if(t===hold.amount) return {...v,flatten};

    // On exit unwind the fixed view directly to the ordinary camera, even
    // if the selected particle has since left the screen.
    const k=t/hold.amount;
    const {state,canvas,viewport}=scene, orbit=state.sphere;
    const zoom=v.zoom**k;
    const box=letterboxScale(canvas,viewport);
    const wrap=v.wrap && Math.min(...box)*zoom*state.zoom>1.5;
    const center=(i:0|1)=>{
      const d=v.center[i],period=2*box[i]*state.zoom;
      return k*(v.wrap ? d-period*Math.round(d/period) : d);
    };
    const diff=v.yaw-orbit.yaw;
    return {center:[center(0),center(1)],zoom,wrap,flatten,
      yaw:orbit.yaw+k*Math.atan2(Math.sin(diff),Math.cos(diff)),pitch:mix(orbit.pitch,v.pitch,k)};
  }

  // Start again at the view actually displayed, including a partially
  // completed glide. The camera's inspection phase (and time scale) stays put.
  retarget(view:InspectionView,reduced:boolean):void {
    this.held=undefined;
    this.slide={from:view,duration:reduced?.12:.72,elapsed:0,turn:0,offset:[0,0]};
    this.lastCenter=view.center;
    this.lastPoint=null;
    this.drift=[0,0];
    this.maxPower=0;
  }

  frame(scene:Scene,p:Reading,t:number,reach:number,dt:number):
      {view:InspectionView, diagram:InspectDiagramData, handover:number} {
    const {state,canvas,viewport:[w,h]}=scene, orbit=state.sphere;
    const slide=this.slide;
    const handover=slide && t>0 ? smooth((slide.elapsed+=dt)/slide.duration) : 1;
    if(handover===1) this.slide=undefined;
    const uv=worldToUv(p.pos,canvas);
    const n=orbit.spherical?normalAt(uv):undefined;
    const fixed=this.detachedView(scene,t);
    let yaw=fixed?.yaw??orbit.yaw,pitch=fixed?.pitch??orbit.pitch;
    if (!fixed && orbit.enabled) {
      // Follow the actual surface without changing the user's orbit.
      const target=n?-Math.atan2(n[0],n[2]):-tau*(uv[0]-.5);
      const goal=n?-Math.asin(clamp(n[1],-1,1)):clamp(-tau*(uv[1]-.5),-1.45,1.45);
      const diff=target-yaw-this.yawOffset;
      this.yawOffset+=Math.atan2(Math.sin(diff),Math.cos(diff));
      yaw+=this.yawOffset*t;
      pitch=mix(pitch,goal,t);
    }
    let [px,py]=project(scene,p.pos,yaw,pitch,n);
    const displacement=([dx,dy]:Vec2):Vec2=>{
      const q:Vec2=[p.pos[0]+dx,p.pos[1]+dy];
      const tip=project(scene,q,yaw,pitch,n?sphereStep(n,[dx,dy]):undefined);
      return [(tip[0]-px)*w/2,(py-tip[1])*h/2];
    };
    const [vx,vy]=unit(p.vel[0],p.vel[1]);
    const eps=.0001, side=p.guided?-1:1;
    let f=displacement([vx*eps,vy*eps]);
    let l=displacement([vy*eps*side,-vx*eps*side]);
    const axis=Math.atan2(f[1],f[0]);
    const compact=h<=550 && w>h;
    const top=compact?72:92, bottom=compact?88:206;
    const available=Math.max(112,h-top-bottom);
    const span=Math.min(.92*w,available);
    const diagram=(x:number,y:number,zoom:number):InspectDiagramData=>{
      const sensor=(off:Vec2):Vec2=>{
        const d=displacement(off);
        return [x+zoom*d[0],y+zoom*d[1]];
      };
      const flow=(i:number):Vec2=>{
        const u=p.inputs[i]!, v=p.inputs[i+1]!;
        return [u*f[0]+v*l[0],u*f[1]+v*l[1]];
      };
      return {x,y,heading:Math.atan2(f[1],f[0]),size:span*.50,left:sensor(p.leftOffset),right:sensor(p.rightOffset),
        leftFlow:flow(0),rightFlow:flow(2),flipped:f[0]*l[1]-f[1]*l[0]>0,sample:p};
    };
    if(fixed) {
      const [u,v]=inView(scene,px,py,fixed);
      return {handover:1,view:fixed,diagram:diagram(w/2*(1+u),h/2*(1-v),fixed.zoom)};
    }
    // Fit a full turn without making the camera breathe with the random
    // distance jitter. Only the rule's envelope sets the magnification.
    const target=clamp(span*.34/(Math.max(.00001,reach)*Math.max(Math.hypot(...f),Math.hypot(...l))/eps),1.4,125);
    if (!this.maxPower) this.maxPower=target;
    this.maxPower=mix(this.maxPower,target,1-Math.exp(-dt*3));
    const zoom=slide ? Math.exp(mix(Math.log(slide.from.zoom),t*Math.log(this.maxPower),handover)) : this.maxPower**t;
    const box=letterboxScale(canvas,[w,h]);
    const wrap=scene.wrap && !orbit.enabled && Math.min(...box)*zoom*state.zoom>1.5;
    // A small amount of lag preserves the motion of the tracked particle.
    // Large jumps at world seams are never interpolated across the whole map.
    const last=this.lastPoint;
    this.lastPoint=[px,py];
    const lag= Math.exp(-dt*6);
    let [dx,dy]=this.drift;
    if(last){
      const ax=(px-last[0])*w*.5*zoom, ay=(last[1]-py)*h*.5*zoom;
      if(Math.hypot(ax,ay)<span*1.25){dx+=ax;dy+=ay;}
    }
    const lim=lag*Math.min(1,.043*span/Math.max(.001,Math.hypot(dx,dy)));
    this.drift=[dx*=lim,dy*=lim];
    // Shift the tracked point just enough to fit the trailing outputs
    // when the particle turns across the short dimension of the display.
    const sideRoom=clamp(.58*span-w/2,0,.08*span);
    const verticalRoom=clamp(.58*span-available/2,0,.08*span);
    let x=w/2+px*(1-t)*w/2+(dx+sideRoom*Math.cos(axis))*t;
    let y=h/2-py*(1-t)*h/2+(dy+(top-bottom)/2+verticalRoom*Math.sin(axis))*t;
    let flatten=smooth(t/.69);
    const period=(i:0|1)=>2*state.zoom*box[i];
    // Choose the image nearest the previous one, exactly one map apart.
    const unwrap=(v:number,prev:number,i:0|1)=>v-period(i)*Math.round((v-prev)/period(i));
    if(slide && handover<1) {
      // Interpolate the screen point, then solve for the camera center.
      // Interpolating only yaw and pitch can send the selected particle off
      // screen midway across a curved surface at high magnification.
      const a=slide.from;
      const start=project(scene,p.pos,a.yaw,a.pitch,n);
      const delta=(i:0|1)=>{
        const d=start[i]-a.center[i];
        return a.wrap ? unwrap(d,slide.offset[i],i) : d;
      };
      slide.offset=[delta(0),delta(1)];
      x=mix(w/2*(1+slide.offset[0]*a.zoom),x,handover);
      y=mix(h/2*(1-slide.offset[1]*a.zoom),y,handover);
      flatten=mix(a.flatten,flatten,handover);
      if(orbit.enabled) {
        const angle=yaw-a.yaw-slide.turn;
        slide.turn+=Math.atan2(Math.sin(angle),Math.cos(angle));
        yaw=a.yaw+handover*slide.turn;
        pitch=mix(a.pitch,pitch,handover);
        [px,py]=project(scene,p.pos,yaw,pitch,n);
        f=displacement([vx*eps,vy*eps]);
        l=displacement([vy*eps*side,-vx*eps*side]);
      }
    }
    let center:Vec2=[px-(x*2/w-1)/zoom,py-(1-y*2/h)/zoom];
    const prior=this.lastCenter;
    if(wrap && prior) center=[unwrap(center[0],prior[0],0),unwrap(center[1],prior[1],1)];
    this.lastCenter=center;
    return {handover,view:{center,zoom,yaw,pitch,flatten,wrap},diagram:diagram(x,y,zoom)};
  }
}
