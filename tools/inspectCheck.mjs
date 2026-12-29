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
  const path='?nocalibrate&nosplash&noevolve&nocamera&'+mode;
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
    await ui.getByRole('button',{name:'Pause',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#particle-inspect [aria-label="Play"]'));
    await capture('on');
    console.log('Surface',await page.locator('#app').evaluate(c=>[getComputedStyle(c).background, c.width,c.height]));
    await ui.getByRole('button',{name:'Hide neural network'}).click();
    await page.waitForFunction(()=>document.querySelector('#particle-inspect')?.dataset.nodes==='0');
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
