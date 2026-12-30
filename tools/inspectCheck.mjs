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
    await capture('off');
    await page.locator('#inspect').click();
    await monitor();
    const start=await frame();
    console.log('Before zoom',await page.locator('#app').boundingBox());
    await page.waitForFunction(f=>document.querySelector('#particle-inspect').dataset.frame!==f,start);
    console.log(mode,await values(),await frame(),await ui.getAttribute('data-zoom'));
    const timing=await ui.evaluate(async el=>{
      const samples=[];
      for(let i=0;i<12;i++){
        await new Promise(resolve=>requestAnimationFrame(resolve));
        samples.push([Number(el.dataset.frame),Number(el.dataset.fraction)]);
      }
      return samples;
    });
    console.log('Playback',timing);
    assert.ok(timing.some(([tick,t],i)=> i>0 && tick===timing[i-1][0] && t>timing[i-1][1] && t<1));
    await ui.getByRole('button',{name:'Pause',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#particle-inspect [aria-label="Play"]'));
    await capture('on');
    console.log('Surface',await page.locator('#app').evaluate(c=>[getComputedStyle(c).background, c.width,c.height]));
    await ui.getByRole('button',{name:'Hide neural network'}).click();
    await page.waitForFunction(()=>document.querySelector('#particle-inspect')?.dataset.nodes==='0');
    const old=await ui.getAttribute('data-particle');
    const still=await ui.getAttribute('data-fraction');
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
    assert.equal(await ui.getAttribute('data-fraction'),still);
    console.log('Tap at',x,y,'from',old);
    if(phone)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
    await page.waitForFunction(last=>document.querySelector('#particle-inspect').dataset.particle!==last,old,{timeout:12000});
    const glide=Number(await ui.getAttribute('data-glide'));
    assert.ok(glide>0 && glide<1,'first glide frame '+glide);
    await page.waitForFunction(()=>document.querySelector('#particle-inspect').dataset.glide==='1.000');
    console.log('Followed',await ui.getAttribute('data-particle'),'via',glide);
    assert.equal(await ui.getAttribute('data-fraction'),still);
    await capture('follow');
    await ui.getByRole('button',{name:'Show neural network'}).click();
    await monitor();
    const first=await ui.getAttribute('data-particle');
    await ui.getByRole('button',{name:'Follow another particle'}).click();
    await page.waitForFunction(f=>document.querySelector('#particle-inspect').dataset.particle!==f,first);
    await ui.getByRole('button',{name:'Play',exact:true}).click();
    if(phone){
      await page.locator('#inspect-rule').click();
      const picker=page.locator('#inspect-rule-picker');
      await picker.waitFor({state:'visible'});
      console.log('Rules',await picker.locator('.choices button').count());
      await picker.getByRole('searchbox').fill('Indigo Flame');
      await capture('rules');
      await picker.locator('.choices button').first().click();
      await picker.waitFor({state:'hidden'});
      await monitor();
      console.log('Switched to Indigo Flame');
    }
    await page.locator('#inspect').click();
    await ui.locator('canvas').waitFor({state:'hidden'});
    assert.equal(await page.locator('#inspect').getAttribute('aria-pressed'),'false');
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
