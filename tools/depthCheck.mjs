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
// Check an oblique approach on each side using second-order one-sided
// differences. A position-only check misses a kink at exactly the join.
fn tangent_test(center: vec2f, d: vec2f) -> vec2f {
    let p = dot_normal(fract(center), 0);
    let a = 3.0*p - 4.0*dot_normal(fract(center-d),0) + dot_normal(fract(center-2.0*d),0);
    let b = -3.0*p + 4.0*dot_normal(fract(center+d),0) - dot_normal(fract(center+2.0*d),0);
    let scale = max(length(a), length(b));
    // The four isolated zeros of the derivative have no heading.
    if (scale < 0.002) { return vec2f(0.0); }
    return vec2f(abs(length(a)-length(b))/scale,
                 length(cross(a,b)) / (length(a)*length(b)) + select(1.0,0.0,dot(a,b)>0.0));
}
fn radius_signals(uv: vec2f) -> vec4f {
    let p = 2.0 * uv - 1.0;
    return vec4f(wrapped_direction(p), wrapped_distance(p),
      wrapped_band(p.x, DOT_TAU*1.3, 0.42) * wrapped_band(p.y, DOT_TAU*2.6, 1.04));
}
@compute @workgroup_size(32)
fn check(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    let t = f32(i) / 255.0;
    let a = dot_normal(vec2f(0.0, t), 0);
    let b = dot_normal(vec2f(1.0, t), 0);
    let c = dot_normal(vec2f(t, 0.0), 0);
    let d = dot_normal(vec2f(t, 1.0), 0);
    let n = dot_normal(vec2f(t, fract(t * 13.0)), i32(i % 3u));
    output[5u*i] = vec4f(distance(a,b), distance(c,d), length(n),
                          shape_depth(t * 4.0 - 2.0, i32(i % 7u)));
    let phase = 30.0 / 360.0;
    output[5u*i+1u] = vec4f(hue_peak(vec3f(1,0.5,0), phase, 1),
                            hue_peak(vec3f(0,0.5,1), phase, 1),
                            hue_peak(vec3f(0.5), phase, 1),
                            hue_peak(vec3f(1,0,0.0001), phase, 1) - hue_peak(vec3f(1,0.0001,0), phase, 1));
    let d0 = vec2f(0.001953125, (fract(13.0*t)-0.5)*0.003);
    let v = tangent_test(vec2f(0.0,t), d0);
    let h = tangent_test(vec2f(t,0.0), d0.yx);
    output[5u*i+2u] = vec4f(v,h);
    let f1 = tangent_test(vec2f(0.5*t, 0.5-0.5*t), d0);
    let f2 = tangent_test(vec2f(0.5+0.5*t, 0.5*t), d0.yx);
    let f3 = tangent_test(vec2f(t,t), d0);
    let f4 = tangent_test(vec2f(0.25,t), d0);
    output[5u*i+3u] = vec4f(max(f1,f2),max(f3,f4));
    let x = vec2f(0.0, t);
    let y = vec2f(t, 0.0);
    let a0 = radius_signals(x)-radius_signals(vec2f(1,t));
    let b0 = radius_signals(y)-radius_signals(vec2f(t,1));
    let step = d0 * 0.125;
    let a1 = radius_signals(fract(x-step)) + radius_signals(fract(x+step)) - 2.0*radius_signals(x);
    let b1 = radius_signals(fract(y-step.yx)) + radius_signals(fract(y+step.yx)) - 2.0*radius_signals(y);
    output[5u*i+4u] = vec4f(length(a0),length(b0),length(a1),length(b1));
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
    const size = 256 * 80;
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
  let angle = 0, speed = 0, fold = 0, band = 0;
  for (let i = 0; i < data.length; i += 20) {
    const [x,y,r,curve,warm,cool,gray,red] = data.slice(i,i+8);
    assert.ok(x < 1e-5 && y < 1e-5, 'wrapped seams ' + [i/20,x,y]);
    assert.ok(Math.abs(r-1) < 1e-5 && Math.abs(curve) <= 1.00001);
    assert.ok(warm > 0.999 && cool < -0.999 && gray === 0 && Math.abs(red) < 0.001);
    const [dv,av,dh,ah,s1,a1,s2,a2,rx,ry,kx,ky] = data.slice(i+8,i+20);
    speed = Math.max(speed,dv,dh);
    angle = Math.max(angle,av,ah);
    fold = Math.max(fold,s1,a1,s2,a2);
    assert.ok(rx < 1e-5 && ry < 1e-5, 'radius mismatch at '+i/20);
    band = Math.max(band,kx,ky);
  }
  console.log({maxSeamDegrees: Math.asin(angle)*180/Math.PI, speed, fold, band});
  assert.ok(angle < 0.002 && speed < 0.002, 'heading or speed kink at wrap');
  assert.ok(fold < 0.01, 'heading or speed kink at former fold');
  assert.ok(band < 0.001, 'radial signal kink');
  console.log('PASS 512 wrapped crossings, 1024 internal crossings, relief, unit normals, curves and hue');
} finally { await browser.close(); }
