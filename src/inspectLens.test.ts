import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraState } from './camera/cameraState.ts';
import { packCameraViewUniforms, packCamBrushUniforms } from './camera/cameraUniforms.ts';
import { FollowLens, InspectionClock, normalAt, pickVisible, project, sphereStep, type Scene, type Reading } from './inspectLens.ts';
import { ndcToScreen, worldToScreenNdc } from './particleSystem/coords.ts';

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
