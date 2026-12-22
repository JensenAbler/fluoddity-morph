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
// Each outer edge folds back onto itself. Sample both sides of the same
// physical location, then move a particle and transport its heading across it.
fn check_cut(edge: vec2f, other: vec2f) -> vec4f {
    let p = sphere_decode(edge);
    let q = sphere_decode(other);
    let v = normalize(vec2f(0.78, 0.53));
    let before = sphere_step(p, -v * 0.002);
    let after = sphere_step(p, v * 0.002);
    let vel = sphere_transport(p, before, v);
    let origin = sphere_decode(sphere_uv(before));
    let next = sphere_step(origin, vel * 0.004);
    let dest = sphere_decode(sphere_uv(next));
    let moved = sphere_carry(origin, next, vel * 0.004, vel);
    let expected = sphere_transport(p, after, v);
    var pattern = 0.0;
    var motion = 0.0;
    for (var i = 3; i <= 25; i++) {
        let a = sphere_pattern(i, p, 8.1, 0.42);
        let b = sphere_pattern(i, q, 8.1, 0.42);
        pattern = max(pattern, abs(a-b));
        let c = sphere_motion(i, dest, moved, 0.42);
        let d = sphere_motion(i, after, expected, 0.42);
        motion = max(motion, abs(c-d));
    }
    return vec4f(distance(p,q), distance(dest,after), pattern, motion);
}
@compute @workgroup_size(32)
fn check(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    let t = (f32(i) + 0.5) / 256.0;
    let s = f32(i % 2u);
    let n = sphere_decode(vec2f(t, fract(t * 13.0)));
    output[5u*i] = vec4f(distance(n,sphere_decode(sphere_uv(n))), length(n),
                          shape_depth(t * 4.0 - 2.0, i32(i % 7u)), sphere_pattern(25,vec3f(0,0,-1),1,0));
    let phase = 30.0 / 360.0;
    output[5u*i+1u] = vec4f(hue_peak(vec3f(1,0.5,0), phase, 1),
                            hue_peak(vec3f(0,0.5,1), phase, 1),
                            hue_peak(vec3f(0.5), phase, 1),
                            hue_peak(vec3f(1,0,0.0001), phase, 1) - hue_peak(vec3f(1,0.0001,0), phase, 1));
    output[5u*i+2u] = check_cut(vec2f(s,t),vec2f(s,1.0-t));
    output[5u*i+3u] = check_cut(vec2f(t,s),vec2f(1.0-t,s));
    let equator = vec3f(1,0,0);
    output[5u*i+4u] = vec4f(sphere_motion(6,equator,vec2f(1,0),0),
                             sphere_motion(7,equator,vec2f(0,1),0),
                             sphere_pattern(11,vec3f(0,0,1),1,0),
                             sphere_pattern(11,vec3f(0,0,-1),1,0));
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
  const maxima = [0, 0, 0, 0];
  for (let i = 0; i < data.length; i += 20) {
    const [error,r,curve,pole,warm,cool,gray,red] = data.slice(i,i+8);
    assert.ok(error < 1e-5 && Math.abs(r-1) < 1e-5 && Math.abs(curve) <= 1.00001 && pole === 0);
    assert.ok(warm > 0.999 && cool < -0.999 && gray === 0 && Math.abs(red) < 0.001);
    for (let k = 0; k < 4; k++) {
      maxima[k] = Math.max(maxima[k],data[i+8+k],data[i+12+k]);
    }
    assert.deepEqual(data.slice(i+16,i+20),[1,1,-1,1]);
  }
  console.log('Largest errors in paired edges, position, patterns and heading', maxima);
  assert.ok(maxima[0] < 1e-5 && maxima[1] < 2e-5, 'native sphere crossing');
  assert.ok(maxima[2] < 1e-4 && maxima[3] < 1e-4, 'depth follows the sphere across cuts');
  console.log('PASS 512 native edge crossings, transported headings, patterns, poles, hue and curves');
} finally { await browser.close(); }
