// Optional real WGSL check. Run from the project root with Chrome and Playwright
// available via PW_MODULE or a local Playwright installation.
//   node tools/surfaceCheck.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
const src=fs.readFileSync(process.argv[2]||'src/shaders/surface.wgsl','utf8');
const shader='const PI: f32 = 3.1415926;\n'+src+`
@group(0) @binding(0) var<storage,read> cases:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> answer:array<vec4f>;
@compute @workgroup_size(32) fn check(@builtin(global_invocation_id) gid:vec3u) {
 let i=gid.x; if(i>=arrayLength(&cases)){return;}
 let o=6u*i; let q=cases[i]; let a=sphere_decode(q.xy); let b=sphere_step(a,q.zw);
 let uv=sphere_uv(a); let uvb=sphere_uv(b); let v=vec2f(-0.41,0.73);
 let w=sphere_transport(a,b,v); let back=sphere_transport(b,a,w);
 answer[o]=vec4f(a,0); answer[o+1u]=vec4f(uv,uvb);
 answer[o+2u]=vec4f(sphere_decode(uv),0); answer[o+3u]=vec4f(b,0);
 answer[o+4u]=vec4f(w,back);
 var p=a;
 if(i<8u){
   var d=normalize(q.zw)*(2.*sqrt(PI)/96.);
   for(var j=0;j<96;j++){
     let n=sphere_step(p,d); d=sphere_carry(p,n,d,d); p=sphere_decode(sphere_uv(n));
   }
 }
 answer[o+5u]=vec4f(p,0);
}`;
const R=1/Math.sqrt(Math.PI), norm=a=>Math.hypot(...a), dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const mul=(a,t)=>a.map(x=>x*t),add=(a,b,t=1)=>a.map((x,i)=>x+b[i]*t),unit=a=>mul(a,1/norm(a));
const angle=(a,b)=>2*Math.atan2(norm(add(a,b,-1)),norm(add(a,b)));
function frame([x,y,z]){
 const u=1/(1+z);
 return [[1-u*x*x,-u*x*y,-x],[-u*x*y,1-u*y*y,-y]];
}
const local=(a,v)=>frame(a).map(e=>dot(e,v));
const vector=(a,[u,v])=>add(mul(frame(a)[0],u),frame(a)[1],v);
const tests=[[.5,.5,.01,0],[.5,.5,0,.01],[.5,.5,.02,.015],[.2,.4,.05,.03],
 [.82,.56,.01,-.03],[.48,.9,.2,.1],[.6,.2,.1,-.03],[.25,.75,-.3,.37]];
for(const u of [0,.5,1])for(const v of [0,.5,1])tests.push([u,v,.013,-.004],[u,v,0,0]);
for(let j=0;j<16;j++)for(let k=0;k<16;k++)tests.push([(j+.5)/16,(k+.5)/16,.112*Math.sin(k),.23*Math.cos(j)]);
const seams=[];
for(const axis of [0,1])for(const edge of [.003,.997])for(const t of [.17,.35,.65,.83]){
 const pair=x=>axis?[x,edge]:[edge,x];
 seams.push(tests.length);tests.push([...pair(t),0,0],[...pair(1-t),0,0]);
}
const maxima={};
function ok(k,x,t,i){assert(Number.isFinite(x)&&x<=t,k+' error '+x+' at '+i);maxima[k]=Math.max(maxima[k]||0,x)}
(async()=>{
 const {chromium}=await import(process.env.PW_MODULE||'playwright');
 const browser=await chromium.launch({headless:true,...(process.env.EXE?{executablePath:process.env.EXE}:{channel:'chrome'}),
   args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-features=Vulkan']});
 try{
  const page=await browser.newPage();
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>WGSL check</title>'}));
  await page.goto('http://localhost/');
  await page.evaluate(async code=>{
    const adapter=await navigator.gpu?.requestAdapter();if(!adapter)throw Error('WebGPU unavailable');
    const d=await adapter.requestDevice(),m=d.createShaderModule({code});
    for(const e of (await m.getCompilationInfo()).messages)if(e.type==='error')throw Error(e.lineNum+': '+e.message);
    const pipeline=await d.createComputePipelineAsync({layout:'auto',compute:{module:m,entryPoint:'check'}});
    window.run=async data=>{
      const f=new Float32Array(data.flat()),size=f.byteLength*6,U=GPUBufferUsage;
      const buf=(usage,n=size)=>d.createBuffer({size:n,usage});
      const inputs=buf(U.STORAGE|U.COPY_DST,f.byteLength),out=buf(U.STORAGE|U.COPY_SRC),read=buf(U.COPY_DST|U.MAP_READ);
      d.pushErrorScope('validation');d.queue.writeBuffer(inputs,0,f);
      const cmd=d.createCommandEncoder(),p=cmd.beginComputePass();p.setPipeline(pipeline);
      p.setBindGroup(0,d.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[inputs,out].map((buffer,binding)=>({binding,resource:{buffer}}))}));
      p.dispatchWorkgroups(Math.ceil(data.length/32));p.end();cmd.copyBufferToBuffer(out,0,read,0,size);d.queue.submit([cmd.finish()]);
      const err=await d.popErrorScope();if(err)throw Error(err.message);
      await read.mapAsync(GPUMapMode.READ);const values=Array.from(new Float32Array(read.getMappedRange()));
      if(!values.every(Number.isFinite))throw Error('non-finite GPU result');
      read.unmap();for(const b of [read,inputs,out])b.destroy();
      return data.map((_,i)=>values.slice(24*i,24*i+24));
    };
  },shader);
  const run=()=>page.evaluate(x=>window.run(x),tests),first=await run();
  for(const i of seams){
    const a=first[i].slice(0,3),b=first[i+1].slice(0,3),arc=angle(a,b);
    assert(arc>1e-4&&arc<.07,'folded pair discontinuity '+arc);
    const delta=local(a,mul(unit(add(b,a,-dot(a,b))),R*arc));
    tests[i].splice(2,2,...delta);
  }
  const result=await run();
  for(const [i,row] of result.entries()){
    const uv=tests[i].slice(0,2),delta=tests[i].slice(2),a=row.slice(0,3),b=row.slice(12,15);
    ok('unitLength',Math.max(Math.abs(norm(a)-1),Math.abs(norm(b)-1)),.0001,i);
    ok('roundtrip',norm(add(row.slice(8,11),a,-1)),.0006,i);
    if(uv.every(t=>t>0&&t<1))ok('uv',norm(add(row.slice(4,6),uv,-1)),.0004,i);
    ok('distance',Math.abs(angle(a,b)*R-norm(delta)),.0001,i);
    const v=[-.41,.73],w=row.slice(16,18);
    ok('speed',Math.abs(norm(v)-norm(w)),.00025,i);
    ok('inverse',norm(add(row.slice(18,20),v,-1)),.0004,i);
    if(a[2]>-.999&&b[2]>-.999){
      const t=norm(delta)/R;
      const target=add(mul(a,Math.cos(t)),vector(a,delta),t?Math.sin(t)/norm(delta):0);
      ok('exponentialMap',norm(add(b,target,-1)),.00025,i);
      const g=vector(a,v),parallel=add(g,add(a,b),-dot(g,b)/(1+dot(a,b)));
      ok('parallel',norm(add(local(b,parallel),w,-1)),.0003,i);
    }
    if(i<8)ok('greatCircle',norm(add(row.slice(20,23),a,-1)),.003,i);
    if(seams.includes(i))ok('seam',norm(add(row.slice(6,8),tests[i+1],-1)),.0004,i);
    if(uv.every(t=>t===.5)||uv.every(t=>t===0||t===1))
      ok('pole',norm(add(a,[0,0,uv[0]===.5?1:-1],-1)),.0001,i);
  }
  console.log('PASS',tests.length,'GPU samples,',seams.length,'fold crossings, 8 great circles; max errors',maxima);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
