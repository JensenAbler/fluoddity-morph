import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraState } from './camera/cameraState.ts';
import { packCameraViewUniforms, packCamBrushUniforms } from './camera/cameraUniforms.ts';
import { FollowLens, InspectionClock, normalAt, pickVisible, project, sphereStep, type Scene, type Reading } from './inspectLens.ts';
import { ndcToScreen, uvToWorld, worldToScreenNdc } from './particleSystem/coords.ts';

const near=(a:number,b:number,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol,a+' != '+b);
function scene():Scene {
  return {state:new CameraState(),canvas:[1024,768],viewport:[390,844],trail:false,wrap:true};
}
const point: Reading={
 index:12,frame:9,slot:0,cohort:0, pos:[.07,.24],vel:[.01,0],size:.003,normal:[0,0,1],
 color:[.5,.6],leftOffset:[.012,-.009],rightOffset:[.012,.009],angle:Math.atan2(.009,.012),distance:.015,
 inputs:new Float32Array(4),rule:new Float32Array(80),terms:new Float32Array(40),outputs:new Float32Array(4)
};
test('Inspect slows progressively at 1 or many steps per frame, with a clean exit',()=>{
 for (const steps of [1,5,30]) {
   const c=new InspectionClock();
   let last=Infinity;
   for(let i=0;i<11;i++){
     const ticks=Array.from({length:180},()=>c.schedule(steps,i/10,1/60));
     const sum=ticks.reduce((a,b)=>a+b,0);
     assert.ok(ticks.every(n=>n>=0&&Number.isInteger(n)));
     assert.ok(sum<last);
     if(i===10)assert.ok(Math.abs(sum-12)<=1);
     last=sum;
   }
   assert.equal(c.schedule(steps,0,1/60),steps);
   assert.equal(c.rate,1);
 }
});
test('A visible live particle is preferred above dead and offscreen candidates',()=>{
 const s=scene();
 assert.equal(pickVisible(s,[{...point,index:4,pos:[0,0],size:0},{...point,index:3,pos:[2,0]},point]),12);
 assert.equal(pickVisible(s,[]),null);
});
test('Inspection keeps the sensor endpoints and the actual particle in one coordinate system',()=>{
 for(const surface of ['plane','sphere','torus'] as const)for(const trail of [false,true]){
   const s=scene();s.trail=trail;
   if(surface!=='plane')s.state.sphere.toggle(surface);
   s.state.zoom=1.2;s.state.pan=[.16,.28];
   const initial=JSON.stringify(s.state);
   const lens=new FollowLens();
   for(const t of [0,.3,.8,1,.2,0]){
     const {diagram:d,view:v}=lens.frame(s,point,t,.018,1/60);
     const [x,y]=project(s,point.pos,v.yaw,v.pitch);
     const screen=ndcToScreen([(x-v.center[0])*v.zoom,(y-v.center[1])*v.zoom],s.viewport);
     near(screen[0],d.x);near(screen[1],d.y);
     if(t===0){ near(v.zoom,1);near(v.center[0],0);near(v.center[1],0); }
     if(surface==='plane'){
       const end=worldToScreenNdc([point.pos[0]+.012,point.pos[1]-.009],s.canvas,s.viewport,s.state.pan,s.state.zoom);
       const tip=ndcToScreen([(end[0]-v.center[0])*v.zoom,(end[1]-v.center[1])*v.zoom],s.viewport);
       near(tip[0],d.left[0]);near(tip[1],d.left[1]);
     }
     const uniforms={canvasSize:s.canvas,windowSize:s.viewport,pan:s.state.pan,zoom:s.state.zoom,sphere:s.state.sphere,inspection:v};
     const a=new Float32Array(packCameraViewUniforms(uniforms));
     const b=new Float32Array(packCamBrushUniforms(uniforms,0));
     assert.deepEqual(a.slice(-4),b.slice(-4));
     near(a[10]!,v.zoom,1e-4);
   }
   assert.equal(initial,JSON.stringify(s.state));
 }
});
test('Antennae follow geodesics on the native sphere at seams and poles',()=>{
 for (const x of [.001,.1,.5,1]) for(const y of [0,.23,.5,1]) {
   const n=normalAt([x,y]),tip=sphereStep(n,point.leftOffset);
   near(Math.hypot(...tip),1);
   near(n[0]*tip[0]+n[1]*tip[1]+n[2]*tip[2],Math.cos(.015*Math.sqrt(Math.PI)));
 }
});

test('Retarget glides from the view on screen, even if interrupted during the approach',()=>{
 for(const surface of ['plane','sphere','torus'] as const) {
   const s=scene(),lens=new FollowLens();
   if(surface!=='plane')s.state.sphere.toggle(surface);
   const other:Reading={...point,index:14,pos:[.103,.224]};
   const initial=lens.frame(s,point,.77,.04,1/60).view;
   lens.retarget(initial,false);
   let view=initial;
   for(let i=0;i<=20;i++){
     const f=lens.frame(s,other,.77+i/100,.04,i?1/60:0);
     const v=f.view;
     const [x,y]=project(s,other.pos,v.yaw,v.pitch);
     const screen=ndcToScreen([(x-v.center[0])*v.zoom,(y-v.center[1])*v.zoom],s.viewport);
     near(screen[0],f.diagram.x);near(screen[1],f.diagram.y);
     if(!i) {
       near(v.zoom,initial.zoom);
       near(v.center[0],initial.center[0]);near(v.center[1],initial.center[1]);
       near(v.yaw,initial.yaw);near(v.pitch,initial.pitch);
     }
     assert.ok(v.zoom>1 && f.handover<.5);
     view=v;
   }
   lens.retarget(view,false);
   const start=lens.frame(s,point,1,.04,0);
   near(start.view.center[0],view.center[0]);near(start.view.center[1],view.center[1]);
   near(start.view.yaw,view.yaw);near(start.view.pitch,view.pitch);near(start.view.zoom,view.zoom);
   assert.equal(start.handover,0);
   let last=0;
   for(let i=0;i<45;i++){
     const f=lens.frame(s,point,1,.04,1/60);
     assert.ok(f.handover>=last);last=f.handover;
     assert.ok(f.view.zoom>1);
   }
   assert.equal(last,1);
   lens.retarget(view,true);
   assert.equal(lens.frame(s,other,1,.04,.125).handover,1);
 }
});

test('The glide takes the short path across periodic edges and orbit seams',()=>{
 for (const mode of ['plane','sphere','torus'] as const) {
   const s=scene(),lens=new FollowLens();
   if(mode!=='plane')s.state.sphere.toggle(mode);
   const y=mode==='sphere'?.997:.5; // the atlas corners meet at the far pole
   const a:Reading={...point,pos:[...uvToWorld([.997,y],s.canvas)]};
   const b:Reading={...point,index:10,pos:[...uvToWorld([.003,y],s.canvas)]};
   const start=lens.frame(s,a,1,.02,.01).view;
   lens.retarget(start,false);
   for(let i=0;i<50;i++){
     const f=lens.frame(s,b,1,.02,1/60);
     if(mode==='plane'){
       assert.equal(f.view.wrap,true);
       assert.ok(Math.abs(f.view.center[0]-start.center[0])<.03);
       const [x]=project(s,b.pos);
       const delta=x-f.view.center[0];
       near(f.diagram.x,(1+(delta-2*Math.round(delta/2))*f.view.zoom)*s.viewport[0]/2);
     } else {
       const dyaw=f.view.yaw-start.yaw;
       assert.ok(Math.abs(Math.atan2(Math.sin(dyaw),Math.cos(dyaw)))<.05);
     }
   }
 }
});

test('Inspection playback advances on every refresh and freezes the fractional tick on pause',()=>{
 for(const hz of [30,60,90,120]){
   const c=new InspectionClock();
   let ticks=0;
   for(let i=1;i<=2*hz;i++){
     ticks+=c.schedule(12,1,1/hz);
     near(ticks+c.fraction,4*i/hz);
     if(i===8){
       const prior=c.fraction;
       for(let j=0;j<120;j++)assert.equal(c.schedule(12,1,1/hz,true),0);
       near(c.fraction,prior);
     }
   }
   assert.equal(ticks,8);
   c.schedule(12,0,1/hz);
   near(c.fraction,0);
 }
});
