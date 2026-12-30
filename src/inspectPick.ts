import type { InspectionView } from './camera/cameraUniforms.ts';
import type { Scene } from './inspectLens.ts';
import type { Vec2 } from './particleSystem/coords.ts';

export interface InspectPickBindings {
  brush: GPUBuffer;
  dots: GPUBuffer;
  texture: GPUTextureView;
  sampler: GPUSampler;
  moduleSource: string;
}

// Append to camBrush.wgsl so picking sees precisely the same surface, depth
// effects, density and perspective as the particles the user tapped. Only
// the read-only entity array is bound. This entry point never fires a gust.
const GROUP = 128;
const shader = /* wgsl */ `
const NO_TAP_HIT = 0xffffffffu;
@group(2) @binding(2) var<storage, read_write> winners: array<vec2u>;
var<workgroup> best_score: atomic<u32>;
var<workgroup> best_id: atomic<u32>;

fn inspect_score(instance: u32, id: u32) -> u32 {
    let e = entities[id];
    if (e_is_dead(e) || !(e_size(e) > 0.0)) { return NO_TAP_HIT; }
    let weight = draw_weight(instance);
    if (weight.x <= 0.0) { return NO_TAP_HIT; }
    var delta = projected_center(e, id) - u.inspection.xy;
    if (u.inspection.w > 0.0) {
        let period = 2.0 * u.camera.z * letterbox_scale(u.canvas_res.xy, u.canvas_res.zw);
        delta -= period * round(delta / period);
    }
    let ndc = delta * u.inspection.z;
    if (any(abs(ndc) > vec2f(1.0))) { return NO_TAP_HIT; }
    let offset = ndc - batch.taps[0].xy;
    let px = offset * (0.5 * batch.settings.zw);
    let d2 = dot(px, px);
    if (!(d2 <= batch.taps[0].z)) { return NO_TAP_HIT; }

    // Solid sphere sprites write depth. Where several dots cover the tap,
    // choose the one in front. Other views use additive, translucent light.
    if (batch.settings.y > 0.0 && dots.lens.z > 0.5) {
        var appearance: VsOut;
        appearance.config_index = e_config_index(e);
        appearance.col_params = e_col_params(e);
        let z = dot_position(e, id, particle_rgb(appearance)).z;
        let half_px = 2.0 / min(u.canvas_res.z, u.canvas_res.w);
        let footprint = max(e_size(e) * 1.05, half_px * 1.7);
        let size = footprint * dots.lens.x * sqrt(weight.x * weight.y);
        let scale = 0.75 * globe_scale(u.canvas_res.zw, u.camera.w);
        let r = size * scale * pow(u.inspection.z, 0.25) / (1.0 - dots.lens.y * z);
        if (length(offset / r) <= 1.0) { return bitcast<u32>(2.0 - z); }
    }
    return bitcast<u32>(4.0 + d2);
}

@compute @workgroup_size(${GROUP})
fn inspect_pick(@builtin(global_invocation_id) global_id: vec3u,
                @builtin(local_invocation_index) lane: u32,
                @builtin(workgroup_id) group_id: vec3u,
                @builtin(num_workgroups) groups: vec3u) {
    if (lane == 0u) {
        atomicStore(&best_score, NO_TAP_HIT);
        atomicStore(&best_id, NO_TAP_HIT);
    }
    workgroupBarrier();
    let count = min(u32(batch.settings.x), arrayLength(&entities));
    var winner = vec2u(NO_TAP_HIT);
    for (var i = global_id.x; i < count; i += groups.x * ${GROUP}u) {
        let id = draw_entity_id(i);
        if (id >= count) { break; }
        let score = inspect_score(i, id);
        if (score < winner.x) { winner = vec2u(score, id); }
    }
    if (winner.x != NO_TAP_HIT) { atomicMin(&best_score, winner.x); }
    workgroupBarrier();
    if (winner.x != NO_TAP_HIT && winner.x == atomicLoad(&best_score)) {
        atomicMin(&best_id, winner.y);
    }
    workgroupBarrier();
    if (lane == 0u) {
        winners[group_id.x] = vec2u(atomicLoad(&best_score), atomicLoad(&best_id));
    }
}
`;

const pipelines = new WeakMap<GPUDevice, GPUComputePipeline>();

// Reuse the camera's TapBatch layout. CSS distances stay circular on
// portrait screens, including when resolution scaling or high DPI is on.
export function packInspectTap(count: number, scene: Scene, point: Vec2, radius: number): Float32Array<ArrayBuffer> {
  const [w, h] = scene.viewport;
  const params = new Float32Array(48);
  params.set([count, Number(scene.state.sphere.spherical && !scene.trail), w, h,
    point[0] * 2 / w - 1, 1 - point[1] * 2 / h, radius * radius]);
  return params;
}

// Each workgroup sends just one (nonnegative score, full 32-bit index)
// pair. A score's bits preserve ordering, even for subpixel distances.
export function nearestInspectHit(pairs: Uint32Array): number | null {
  let score = 0xffffffff, id = 0xffffffff;
  for (let n = 0; n < pairs.length; n += 2) {
    const s = pairs[n]!, i = pairs[n+1]!;
    if (s === 0 || s === 0xffffffff) continue; // Empty or unwritten block
    if (s < score || (s === score && i < id)) { score = s; id = i; }
  }
  return id === 0xffffffff ? null : id;
}

export async function pickInspected(
  device: GPUDevice, buffer: GPUBuffer, count: number, scene: Scene, view: InspectionView,
  point: Vec2, radius: number, bindings: InspectPickBindings,
): Promise<number | null> {
  const [width, height] = scene.viewport;
  if (!count || !(view.zoom > 0) || !(radius > 0) || !width || !height ||
      point[0] < 0 || point[0] >= width || point[1] < 0 || point[1] >= height) return null;
  const label = 'inspect-pick';
  let pipeline = pipelines.get(device);
  if (!pipeline) {
    const module = device.createShaderModule({ label, code: bindings.moduleSource + shader });
    pipeline = device.createComputePipeline({ label, layout: 'auto', compute: { module, entryPoint: 'inspect_pick' } });
    pipelines.set(device, pipeline);
  }
  const groups = Math.min(Math.ceil(count / GROUP), device.limits.maxComputeWorkgroupsPerDimension);
  const size = groups * 8;
  const params = packInspectTap(count, scene, point, radius);
  const uniforms = device.createBuffer({ label, size: params.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const result = device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const staging = device.createBuffer({ label, size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    device.queue.writeBuffer(uniforms, 0, params);
    const encoder = device.createCommandEncoder({ label });
    const pass = encoder.beginComputePass({ label });
    pass.setPipeline(pipeline);
    const entries: GPUBindGroupEntry[][] = [
      [{ binding: 0, resource: { buffer: bindings.brush } }, { binding: 1, resource: { buffer } }],
      [{ binding: 0, resource: { buffer: bindings.dots } }, { binding: 1, resource: bindings.texture },
       { binding: 2, resource: bindings.sampler }],
      [{ binding: 0, resource: { buffer: uniforms } }, { binding: 2, resource: { buffer: result } }],
    ];
    for (const [i, group] of entries.entries()) {
      pass.setBindGroup(i, device.createBindGroup({ layout: pipeline.getBindGroupLayout(i), entries: group }));
    }
    pass.dispatchWorkgroups(groups);
    pass.end();
    encoder.copyBufferToBuffer(result, 0, staging, 0, size);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    return nearestInspectHit(new Uint32Array(staging.getMappedRange()));
  } finally {
    staging.unmap();
    staging.destroy();
    result.destroy();
    uniforms.destroy();
  }
}
