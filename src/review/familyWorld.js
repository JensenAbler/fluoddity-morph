// Independent family trials. Share pipelines and buffers across all visits,
// but load each child's full studio configuration before its frame-zero reset.
import cohortRules from '../particleSystem/shaders/cohortRules.wgsl';
import entityUpdate from '../particleSystem/shaders/entityUpdate.wgsl';
import canvasShader from '../particleSystem/shaders/canvas.wgsl';
import camBrush from '../camera/shaders/camBrush.wgsl';
import bloomDownsample from '../assembler/shaders/bloomDownsample.wgsl';
import bloomUpsample from '../assembler/shaders/bloomUpsample.wgsl';
import frameAssembly from '../assembler/shaders/frameAssembly.wgsl';
const shader={cohortRules,entityUpdate,canvas:canvasShader,camBrush,bloomDownsample,bloomUpsample,frameAssembly};
import { ReviewClock, STRIDE, splitSteps } from './clock.js';
const W=512, H=1024, N=300000;
  const FLAT=[
    ['sensor','gain angle distance mutation_scale'],
    ['force','global_mult drag strafe axial'],
    ['misc','lateral hazard_rate cohorts mutation_seed'],
    ['force2','gravity_force gravity_strafe initial_conditions cohort_fences'],
    ['misc2','color_sensitivity color_by_cohort sensor_angle_jitter sensor_distance_jitter'],
    ['misc3','radial_gravity gravity_trails color_offset trail_weight']
  ];
  function pack(c) {
    if(!Array.isArray(c?.rule)||c.rule.length!==80||!c.rule.every(Number.isFinite)||
       !Number.isInteger(c.misc.cohorts)||c.misc.cohorts<1||c.misc.cohorts>40) {
      throw Error('Invalid cohort configuration.');
    }
    const x=new Float32Array(108), ints=new Int32Array(x.buffer);
    x.set(c.rule);
    let i=80;
    for (const [kind,keys] of FLAT) for(const key of keys.split(' ')) {
      const v=Number(c[kind][key]);
      if(!Number.isFinite(v)) throw Error('Incomplete rule settings.');
      if([90,94,95,97,100].includes(i))ints[i]=v;
      else x[i]=v;
      i++;
    }
    return x;
  }

// advance() returns {doc, reset, ...metadata} for each 14-step observation.
// A null doc idles the player. getEpoch interrupts a partial block immediately
// on a new visit, restart or undo. Observations include the step since reset.
export async function runFamilyWorld(canvas,advance,observe,speed,getEpoch=()=>0,options={}){
    const RW=840, RH=1680;
    if(!navigator.gpu)throw Error('WebGPU is unavailable. Open this page in Safari or Chrome with WebGPU enabled.');
    let d, context, fault;
    const resources=[];
    const clock=new ReviewClock(options.between ? .25 : 0);
    const resetClock=()=>clock.reset();
    document.addEventListener('visibilitychange',resetClock);
    try {
      const adapter=await navigator.gpu.requestAdapter();

      if(!adapter)throw Error('No WebGPU adapter. Try Safari or a WebGPU browser.');
      d=await adapter.requestDevice();

      d.lost.then(info=>{fault=Error(info.message||'Graphics device lost.');});
      d.addEventListener('uncapturederror', e=>{fault=e.error; e.preventDefault();});
      d.pushErrorScope('validation');
      d.pushErrorScope('out-of-memory');
      async function check() {
        const oom=await d.popErrorScope(), validation=await d.popErrorScope();
        if(oom||validation||fault)throw (oom||validation||fault);
      }
      const usage=GPUBufferUsage, tex=GPUTextureUsage;
      const keep=r=>{resources.push(r);return r;};
      const storage=size=>keep(d.createBuffer({size,usage:usage.STORAGE}));
      function upload(arr,u=usage.UNIFORM) {
        const b=keep(d.createBuffer({size:arr.byteLength,usage:u|usage.COPY_DST}));
        d.queue.writeBuffer(b,0,arr);
        return b;
      }
      function texture(x,y,format='rgba16float'){
        return keep(d.createTexture({size:[x,y,1],format,usage:tex.TEXTURE_BINDING|tex.RENDER_ATTACHMENT})).createView();
      }
      function bind(pipe,index,...entries){
        return d.createBindGroup({layout:pipe.getBindGroupLayout(index),entries:entries.map((r,binding)=>({
          binding,resource:r instanceof GPUBuffer ? {buffer:r}:r
        }))});
      }
      const modules={};
      for(const [k,code] of Object.entries(shader))modules[k]=d.createShaderModule({label:k,code});
      const blend={srcFactor:'one',dstFactor:'one',operation:'add'};
      const render=(name,entryPoint='fullscreen_vs',format='rgba16float',add=false)=>{
        const module=modules[name],target={format};
        if(add)target.blend={color:blend,alpha:blend};
        return d.createRenderPipelineAsync({label:name,layout:'auto',vertex:{module,entryPoint},
          fragment:{module,entryPoint:'fs_main',targets:[target]},primitive:{topology:'triangle-strip'}});
      };
      const format=navigator.gpu.getPreferredCanvasFormat();
      const [bake,comp,trail,brush,down,up,assemble]=await Promise.all([
        d.createComputePipelineAsync({label:'cohortRules',layout:'auto',compute:{
          module:modules.cohortRules,entryPoint:'main',constants:{CONFIG_PER_COHORT:1}}}),
        d.createComputePipelineAsync({label:'entityUpdate',layout:'auto',compute:{
          module:modules.entityUpdate,entryPoint:'main',constants:{CONFIG_PER_COHORT:1}}}),
        render('canvas','vs_main','rg16float'),render('camBrush','vs_main','rgba16float',true),
        render('bloomDownsample'),render('bloomUpsample','fullscreen_vs','rgba16float',true),
        render('frameAssembly','fullscreen_vs',format)
      ]);


      canvas.width=RW;canvas.height=RH;
      context=canvas.getContext('webgpu');
      if(!context)throw Error('This browser cannot display WebGPU frames.');
      context.configure({device:d,format,alphaMode:'opaque'});
      const p=storage(32*N),free=storage(4*(N+1)),splat=storage(8*W*H);
      const u=new Float32Array(24),iu=new Int32Array(u.buffer),v=new Float32Array(12),iv=new Int32Array(v.buffer);
      u.set([W,H,1,1],8);
      const slots=Array.from({length:STRIDE+1},()=>{
        const ub=upload(u),vb=upload(v);
        return {ub,vb,tg:bind(trail,0,vb,splat)};
      });
      const field=[texture(W,H,'rg16float'),texture(W,H,'rg16float')],dummy=texture(1,1);
      const sampler=a=>d.createSampler({magFilter:'linear',minFilter:'linear',addressModeU:a,addressModeV:a});
      const linear=sampler('clamp-to-edge');
      function fieldGroups(sample) {
        return {
          cu:field.map(t=>bind(comp,1,t,sample,dummy,sample,dummy)),
          tu:field.map(t=>bind(trail,1,t,sample))
        };
      }
      const wrap=fieldGroups(sampler('repeat')), clamp=fieldGroups(linear);
      const cam=new Float32Array(176);
      cam.set([W,H,RW,RH,0,0,1,0,1.5,.045]);
      cam[13]=-1;
      const camera=upload(cam),camBind=bind(brush,0,camera,p);
      const banks=new Map();
      let cu,tu,bank,activeDoc,fromDoc;
      // Each encoded substep needs its own config. A writeBuffer call
      // inside a command encoder is queued BEFORE the entire submission.
      const smooth=options.between ? slots.map(({ub})=>{
        const cfg=keep(d.createBuffer({size:108*4,usage:usage.STORAGE|usage.COPY_DST}));
        return {cfg,group:bind(comp,0,p,cfg,ub,free,splat)};
      }) : null;
      function startVisit(doc) {
        const w=doc.world;
        if(doc.version!==9 || doc.configs?.length!==1 ||
           ![0,1,2].includes(w?.boundary_conditions) ||
           !Number.isFinite(w.trail_persistence) || !Number.isFinite(w.trail_diffusion))
          throw Error('Invalid review world.');
        const c=doc.configs[0], parent=pack(c), count=c.misc.cohorts;
        // cohortRules runs in place. Install a fresh copy of the unmodified
        // config per cohort on EVERY visit, including restarts of the same doc.
        const configs=new Float32Array(parent.length*count);
        for(let i=0;i<count;i++)configs.set(parent,i*parent.length);
        bank=banks.get(count);
        if(!bank) {
          const cfg=keep(d.createBuffer({size:configs.byteLength,usage:usage.STORAGE|usage.COPY_DST}));
          bank={cfg,group:bind(bake,0,cfg),groups:slots.map(s=>bind(comp,0,p,cfg,s.ub,free,splat))};
          banks.set(count,bank);
        }
        d.queue.writeBuffer(bank.cfg,0,configs);
        // Use the same world and address mode in both particle and trail passes.
        u.set([w.trail_persistence,w.trail_diffusion,Math.SQRT1_2]);
        iu.set([count,w.boundary_conditions],3);
        iv.set(iu.subarray(0,8));
        ({cu,tu}=w.boundary_conditions===1?wrap:clamp);
        new Int32Array(cam.buffer)[12]=Number(c.misc2.color_by_cohort);
        for(let i=16;i<cam.length;i+=4)cam.set([0,0,c.misc2.color_sensitivity,c.misc3.color_offset],i);
        d.queue.writeBuffer(camera,0,cam);
        activeDoc=doc;
      }
      const hdr=texture(RW,RH),mips=[hdr],sizes=[[RW,RH]],passes=[];
      let mw=RW,mh=RH;
      for(let i=0;i<5;i++){
        const vals=new Float32Array([1/mw,1/mh,.2,0]);new Int32Array(vals.buffer)[3]=i===0?1:0;
        mw=Math.max(1,mw>>1);mh=Math.max(1,mh>>1);sizes.push([mw,mh]);
        const dst=texture(mw,mh);mips.push(dst);
        passes.push([dst,down,[bind(down,0,upload(vals),mips[i],linear)]]);
      }
      for(let i=5;i>1;i--){
        const [x,y]=sizes[i];
        passes.push([mips[i-1],up,[bind(up,0,upload(new Float32Array([1/x,1/y,1,0])),mips[i],linear)],true]);
      }
      const a=new Float32Array(32);
      a.set([W,H,RW,RH,0,0,1,0,.1,2,2.5]);a[19]=1;a[24]=a[25]=1;
      const display=[bind(assemble,0,upload(a)),bind(assemble,1,hdr,mips[1],dummy,linear)];

      const sampleModule=d.createShaderModule({code:`
        @group(0) @binding(0) var<storage,read> body:array<vec4f>;
        @group(0) @binding(1) var<storage,read_write> positions:array<vec2f>;
        @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
          let i=(id.x*300000u)/4096u;
          positions[id.x]=body[i*2u].xy * 362.038672;
        }`});
      const probe=await d.createComputePipelineAsync({layout:'auto',compute:{module:sampleModule,entryPoint:'main'}});
      const points=keep(d.createBuffer({size:32768,usage:usage.STORAGE|usage.COPY_SRC}));
      const readback=keep(d.createBuffer({size:32768,usage:usage.COPY_DST|usage.MAP_READ}));
      const watch=bind(probe,0,p,points);
      await check();
      let end=-1, remaining=0, change, epoch, firstFrame=options.onFirstFrame;
      function presented(){
        if(firstFrame){firstFrame();firstFrame=null;}
      }
      while(true){
        if(fault)throw fault;
        const now=await new Promise(resolve=>requestAnimationFrame(resolve));
        if(document.hidden)continue;
        if(epoch!==getEpoch()){
          epoch=getEpoch();
          remaining=0;
          activeDoc=null;
          clock.reset();
        }
        const rate=speed.rate;
        const last=clock.last;
        const budget=clock.take(now,Infinity,rate);
        if(!budget)continue;
        options.onDraw?.(now,budget,last);
        for(const part of splitSteps(budget,remaining)) {
          const {steps,first,present}=part;
          if(first) {
            change=advance();
            if(!change?.doc){activeDoc=null;break;}
            fromDoc=activeDoc;
            if(change.reset || change.doc!==activeDoc){
              // During a study path, update the current single-cohort config
              // without rerunning step zero. Positions, velocities, field
              // textures, and the trail ping-pong phase must all survive.
              const carry=change.continuous && activeDoc && !change.reset;
              if(carry && (activeDoc.world.boundary_conditions!==change.doc.world.boundary_conditions ||
                  [activeDoc,change.doc].some(doc=>doc.configs[0].misc.cohorts!==1 ||
                      doc.configs[0].sensor.mutation_scale!==0)))
                throw Error('Incompatible live morph.');
              startVisit(change.doc);
              if(!carry){end=-1;fromDoc=null;}
            }
          }
          // Step zero initializes the field. Subsequent draws continue the
          // same ping-pong buffers even on odd-numbered substeps.
          const start=end+1;
          end=Math.max(0,end)+steps;
          remaining=part.remaining;
          const enc=d.createCommandEncoder();
          function draw(view,pipe,groups,load=false,n=1){
            const pass=enc.beginRenderPass({colorAttachments:[{view,loadOp:load?'load':'clear',
              storeOp:'store',clearValue:[0,0,0,pipe===brush||pipe===trail?0:1]}]});
            pass.setPipeline(pipe);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.draw(4,n);pass.end();
          }
          if(start===0){
            // One 64-thread group covers all supported review cohorts.
            const pass=enc.beginComputePass();
            pass.setPipeline(bake);pass.setBindGroup(0,bank.group);
            pass.dispatchWorkgroups(1);pass.end();
          }
          for(let k=start;k<=end;k++){
            const {ub,vb,tg}=slots[k-start];
            let group=bank.groups[k-start];
            if(smooth && change.continuous && fromDoc && activeDoc!==fromDoc){
              const index=STRIDE-remaining-(end-k);
              const doc=options.between(fromDoc,activeDoc,index,change);
              const cfg=doc.configs[0], slot=smooth[k-start];
              d.queue.writeBuffer(slot.cfg,0,pack(cfg));
              group=slot.group;
              u[0]=v[0]=doc.world.trail_persistence;
              u[1]=v[1]=doc.world.trail_diffusion;
              if(present && k===end){
                // Only the single active cohort is drawn.
                cam[18]=cfg.misc2.color_sensitivity;
                cam[19]=cfg.misc3.color_offset;
                d.queue.writeBuffer(camera,0,cam);
              }
            }
            iu[16]=iv[8]=k;
            d.queue.writeBuffer(ub,0,u);d.queue.writeBuffer(vb,0,v);
            const step=enc.beginComputePass();
            step.setPipeline(comp);step.setBindGroup(0,group);step.setBindGroup(1,cu[k%2]);
            step.dispatchWorkgroups(Math.ceil(N/256));step.end();
            draw(field[1-k%2],trail,[tg,tu[k%2]]);
          }
          if(present) {
            draw(hdr,brush,[camBind],false,N);
            for(const args of passes)draw(...args);
            draw(context.getCurrentTexture().createView(),assemble,display);
          }

          if(remaining>0) {
            d.queue.submit([enc.finish()]);
            await d.queue.onSubmittedWorkDone();
            if(present&&!fault)presented();
            continue;
          }
          const pass=enc.beginComputePass();
          pass.setPipeline(probe);pass.setBindGroup(0,watch);pass.dispatchWorkgroups(64);pass.end();
          enc.copyBufferToBuffer(points,0,readback,0,32768);
          d.queue.submit([enc.finish()]);
          await readback.mapAsync(GPUMapMode.READ);
          const pos=new Float32Array(readback.getMappedRange()).slice();
          readback.unmap();
          if(fault)throw fault;
          if(epoch!==getEpoch())break;
          if(present)presented();
          observe(pos,{...change,step:end});
          if(document.hidden || epoch!==getEpoch())break;
        }
        if(activeDoc)speed.presented(now);
      }
    } finally {
      document.removeEventListener('visibilitychange',resetClock);
      if(context)context.unconfigure();
      for(const r of resources)r.destroy();
      if(d)d.destroy();
    }
}

