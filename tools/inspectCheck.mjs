// Optional integration test, following tools/depthCheck.mjs.
// Run against a served production build using TEST_URL, PW_MODULE and EXE.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PW_MODULE || 'playwright');
const browser = await chromium.launch({headless:true, executablePath:process.env.EXE,
  args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-features=Vulkan,UseSkiaRenderer','--disable-vulkan-surface','--use-vulkan=swiftshader']});
const root=process.env.TEST_URL || 'http://localhost:4173/';
const shot=process.env.SHOT_DIR;
async function check(mode) {
  const phone=mode==='sphere';
  const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:740,height:510},hasTouch:phone});
  page.setDefaultTimeout(45000);
  const errors=[];
  const report=x=>{if(errors.length<5)console.error(x.slice(0,1250));errors.push(x);};
  page.on('pageerror',e=>report(e.message));
  page.on('console',m=>{const t=m.text();
    if(t.includes('All pipelines built'))console.log(t);
    if(m.type()==='error'||/validation error|invalid shader|error while parsing/i.test(t))report(t);
  });
  const path='?nocalibrate&nosplash&noevolve&nocamera&'+(mode==='trail'?'camera=trail':mode);
  await page.addInitScript(()=>{localStorage.setItem('fluoddity.preferences', JSON.stringify({worldSize:.012,physicsSteps:1}));});
  // Inspect the commands sent to WebGPU, independently of the UI clock.
  await page.addInitScript(()=>{
    const data=window.inspectCheck={frames:[],camera:[],ticks:0};
    const write=GPUQueue.prototype.writeBuffer;
    GPUQueue.prototype.writeBuffer=function(buffer,offset,bytes,...rest){
      const raw=ArrayBuffer.isView(bytes)?bytes.buffer:bytes;
      const start=ArrayBuffer.isView(bytes)?bytes.byteOffset:0;
      if(buffer.label==='entity-update-uniforms'){
        data.frames.push([new Int32Array(raw,start,17)[16],new Float32Array(raw,start,33)[32]]);
      }
      if(buffer.label==='canvas-uniforms')data.field=new Float32Array(raw,start,10)[9];
      if(buffer.label==='CameraViewUniforms') data.camera=Array.from(new Float32Array(raw,start,12));
      return write.call(this,buffer,offset,bytes,...rest);
    };
    const compute=GPUCommandEncoder.prototype.beginComputePass;
    GPUCommandEncoder.prototype.beginComputePass=function(...args){
      if(args[0]?.label==='entity-update')data.ticks++;
      return compute.apply(this,args);
    };
  });
  // Keep synthetic smoke tests out of the live feedback log.
  await page.route('**/api/log*',route=>route.fulfill({status:204}));
  try {
    await page.goto(root+path);
    await page.locator('#inspect').waitFor({state:'visible'});
    const ui=page.locator('#particle-inspect');
    const capture=async suffix=>{if(shot)await page.screenshot({path:shot+'/'+mode+'-'+suffix+'.jpg',type:'jpeg',quality:86})};
    const values=()=>ui.locator('aside').innerText();
    const frame=()=>ui.getAttribute('data-frame');
    const monitor=()=>page.waitForFunction(()=>document.querySelector('#particle-inspect')?.dataset.nodes==='18');
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    // The controls keep the corner buttons' hours: gone, up on a touch, gone.
    // A tap on the spot where they are hidden wakes them and presses nothing.
    const tools=()=>ui.locator('.inspect-tools').evaluate(el=>getComputedStyle(el).opacity);
    const faded=()=>page.waitForFunction(()=>['.inspect-tools','[data-immersive-exit]'].every(s=>getComputedStyle(document.querySelector(s)).opacity==='0'));
    const awake=()=>page.waitForFunction(()=>['.inspect-tools','[data-immersive-exit]'].every(s=>getComputedStyle(document.querySelector(s)).opacity==='1'));
    let side=0;
    const press=async target=>{await page.mouse.move(20+(side^=1),300);await target.click();};
    if(!await page.evaluate(()=>document.body.classList.contains('fm-immersive')))await page.keyboard.press('i');
    await faded();
    await capture('off');
    const spot=await page.locator('#inspect').boundingBox();
    const at=[spot.x+spot.width/2,spot.y+spot.height/2];
    if(phone)await page.touchscreen.tap(...at);else await page.mouse.move(...at);
    await awake();
    assert.equal(await page.locator('#inspect').getAttribute('aria-pressed'),'false');
    assert.equal(await ui.locator('.inspect-tools button:visible').count(),1);
    await capture('awake');
    await faded();
    console.log('Controls fade',await tools());
    await press(page.locator('#inspect'));
    assert.equal(await page.locator('#inspect').getAttribute('aria-pressed'),'true');
    assert.equal(await ui.locator('.inspect-tools button:visible').count(),5);
    const fit=await ui.locator('.inspect-tools').boundingBox();
    assert.ok(fit.x>=0 && fit.x+fit.width<=page.viewportSize().width+1);
    await capture('tools');
    if(process.env.CONTROLS_ONLY){
      // No live particle needed, so this also runs on a slow software GPU.
      await faded();
      assert.ok(await ui.locator('aside').isVisible());
      await capture('faded');
      await press(page.locator('#inspect'));
      assert.equal(await page.locator('#inspect').getAttribute('aria-pressed'),'false');
      assert.equal(errors.length,0);
      console.log(mode,'controls OK');
      return;
    }
    await monitor();
    const start=await frame();
    console.log('Before zoom',await page.locator('#app').boundingBox());
    await page.waitForFunction(f=>document.querySelector('#particle-inspect').dataset.frame!==f,start);
    console.log(mode,await values(),await frame(),await ui.getAttribute('data-zoom'));
    await page.waitForFunction(()=>Number(document.querySelector('#particle-inspect').dataset.timestep)<.081);
    await press(ui.getByRole('button',{name:'Detach',exact:true}));
    assert.equal(await ui.getAttribute('data-attached'),'false');
    const timing=await ui.evaluate(async el=>{
      const samples=[], data=window.inspectCheck;
      for(let i=0;i<14;i++){
        await new Promise(resolve=>requestAnimationFrame(resolve));
        samples.push({tick:data.ticks,step:data.frames.at(-1),field:data.field,
          reading:Number(el.dataset.frame),camera:data.camera.join(',')});
      }
      return samples;
    });
    console.log('Real steps',timing.map(t=>[t.tick,...t.step,t.reading]));
    for(const [i,t] of timing.entries()){
      assert.ok(t.step[1]>0 && t.step[1]<.1 && t.step[1]===t.field);
      if(i>0){
        assert.equal(t.tick,timing[i-1].tick+1);
        assert.equal(t.step[0],timing[i-1].step[0]+1);
        assert.equal(t.camera,timing[i-1].camera);
      }
    }
    assert.ok(timing.at(-1).reading>timing[0].reading);
    const bounds=await ui.locator('.inspect-tools').boundingBox();
    assert.ok(bounds.x>=0 && bounds.x+bounds.width<=page.viewportSize().width+1);
    await capture('detached');
    await press(ui.getByRole('button',{name:'Pause',exact:true}));
    await page.waitForFunction(()=>document.querySelector('#particle-inspect [aria-label="Play"]'));
    await capture('on');
    console.log('Surface',await page.locator('#app').evaluate(c=>[getComputedStyle(c).background, c.width,c.height]));
    await press(ui.getByRole('button',{name:'Hide neural network'}));
    await page.waitForFunction(()=>document.querySelector('#particle-inspect')?.dataset.nodes==='0');
    const old=await ui.getAttribute('data-particle');
    const still=await page.evaluate(()=>window.inspectCheck.ticks);
    // Locate a luminous region well away from the current marker and controls.
    const screen=await page.screenshot({type:'png'});
    const [x,y]=await page.evaluate(async encoded=>{
      const img=new Image();
      img.src='data:image/png;base64,'+encoded;
      await img.decode();
      const c=document.createElement('canvas');
      c.width=img.width; c.height=img.height;
      const ctx=c.getContext('2d');
      ctx.drawImage(img,0,0);
      const {data}=ctx.getImageData(0,0,c.width,c.height);
      let best=-1,point;
      for(let y=96;y<c.height-198;y++) for(let x=24;x<c.width-24;x++){
        if(Math.hypot(x-c.width/2,y-c.height/2+55)<98) continue;
        const k=4*(x+y*c.width);
        const value=data[k]+data[k+1]+data[k+2];
        if(value>best){point=[x,y];best=value;}
      }
      return point;
    },screen.toString('base64'));
    assert.equal(await page.evaluate(()=>window.inspectCheck.ticks),still);
    console.log('Tap at',x,y,'from',old);
    if(phone)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
    await page.waitForFunction(last=>document.querySelector('#particle-inspect').dataset.particle!==last,old,{timeout:12000});
    assert.equal(await ui.getAttribute('data-attached'),'false');
    assert.equal(await page.evaluate(()=>window.inspectCheck.camera.join(',')),timing.at(-1).camera);
    await press(ui.getByRole('button',{name:'Attach',exact:true}));
    assert.equal(await ui.getAttribute('data-attached'),'true');
    await page.waitForFunction(()=>Number(document.querySelector('#particle-inspect').dataset.glide)<1);
    const glide=Number(await ui.getAttribute('data-glide'));
    assert.ok(glide>0 && glide<1,'first glide frame '+glide);
    await page.waitForFunction(()=>document.querySelector('#particle-inspect').dataset.glide==='1.000');
    console.log('Followed',await ui.getAttribute('data-particle'),'via',glide);
    assert.equal(await page.evaluate(()=>window.inspectCheck.ticks),still);
    await capture('follow');
    await press(ui.getByRole('button',{name:'Show neural network'}));
    await monitor();
    const first=await ui.getAttribute('data-particle');
    await press(ui.getByRole('button',{name:'Follow another particle'}));
    await page.waitForFunction(f=>document.querySelector('#particle-inspect').dataset.particle!==f,first);
    await press(ui.getByRole('button',{name:'Play',exact:true}));
    await faded();
    await capture('faded');
    await press(page.locator('#inspect'));
    await ui.locator('canvas').waitFor({state:'hidden'});
    assert.equal(await page.locator('#inspect').getAttribute('aria-pressed'),'false');
    await page.waitForFunction(()=>window.inspectCheck.frames.at(-1)[1]===1);
    assert.equal(errors.length,0);
    console.log(mode,'OK');
  }catch(e){
    console.log((await page.locator('body').innerText()).slice(0,480));
    console.log(await page.locator('#particle-inspect').getAttribute('data-frame',{timeout:1000}).catch(()=>null));
    throw e;
  }finally{await page.close()}
}
try {
  for(const mode of process.argv.slice(2).length?process.argv.slice(2):['sphere','flat','torus'])await check(mode);
}finally{await browser.close()}
