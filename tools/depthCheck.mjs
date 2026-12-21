// Optional WebGPU regression check. PW_MODULE may point to Playwright's index.mjs.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const src = readFileSync('src/camera/shaders/depth.wgsl', 'utf8');
const surface = readFileSync('src/shaders/surface.wgsl', 'utf8');
const shader = `
const PI: f32 = 3.1415926;
${surface}
${src.slice(src.indexOf('const DOT_TAU'), src.indexOf('fn dot_unit'))}
${src.slice(src.indexOf('fn shape_depth'), src.indexOf('fn relief'))}
@group(0) @binding(0) var<storage, read_write> output: array<vec4f>;
@compute @workgroup_size(32)
fn check(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    let t = f32(i) / 255.0;
    let a = dot_normal(vec2f(0.0, t), 0);
    let b = dot_normal(vec2f(1.0, t), 0);
    let c = dot_normal(vec2f(t, 0.0), 0);
    let d = dot_normal(vec2f(t, 1.0), 0);
    let n = dot_normal(vec2f(t, fract(t * 13.0)), i32(i % 3u));
    output[2u*i] = vec4f(distance(a,b), distance(c,d), length(n),
                          shape_depth(t * 4.0 - 2.0, i32(i % 7u)));
    let phase = 30.0 / 360.0;
    output[2u*i+1u] = vec4f(hue_peak(vec3f(1,0.5,0), phase, 1),
                            hue_peak(vec3f(0,0.5,1), phase, 1),
                            hue_peak(vec3f(0.5), phase, 1),
                            hue_peak(vec3f(1,0,0.0001), phase, 1) - hue_peak(vec3f(1,0.0001,0), phase, 1));
}`;
const { chromium } = await import(process.env.PW_MODULE || 'playwright');
const browser = await chromium.launch({
  headless: true, ...(process.env.EXE ? { executablePath: process.env.EXE } : { channel: 'chrome' }),
  args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-features=Vulkan'],
});
try {
  const page = await browser.newPage();
  await page.route('**/*', r => r.fulfill({ contentType:'text/html', body:'<title>Depth check</title>' }));
  await page.goto('http://localhost/');
  const data = await page.evaluate(async code => {
    const device = await (await navigator.gpu.requestAdapter()).requestDevice();
    const module = device.createShaderModule({code});
    const pipeline = await device.createComputePipelineAsync({layout:'auto', compute:{module, entryPoint:'check'}});
    const size = 256 * 32;
    const out = device.createBuffer({size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC});
    const dest = device.createBuffer({size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST});
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries:[{binding:0, resource:{buffer:out}}],
    }));
    pass.dispatchWorkgroups(8);
    pass.end();
    encoder.copyBufferToBuffer(out,0,dest,0,size);
    device.queue.submit([encoder.finish()]);
    await dest.mapAsync(GPUMapMode.READ);
    return Array.from(new Float32Array(dest.getMappedRange()));
  }, shader);
  for (let i = 0; i < data.length; i += 8) {
    const [x,y,r,curve,warm,cool,gray,red] = data.slice(i,i+8);
    assert.ok(x < 1e-5 && y < 1e-5, 'wrapped seams ' + [i/8,x,y]);
    assert.ok(Math.abs(r-1) < 1e-5 && Math.abs(curve) <= 1.00001);
    assert.ok(warm > 0.999 && cool < -0.999 && gray === 0 && Math.abs(red) < 0.001);
  }
  console.log('PASS 512 wrapped edge pairs, unit normals, bounded curves and hue continuity');
} finally { await browser.close(); }
