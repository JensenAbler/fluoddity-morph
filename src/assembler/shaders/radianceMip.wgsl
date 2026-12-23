// Radiance cascades: one mip of the scene from the level above.
//
// The far cascades march in long steps, and each step reads the mip whose
// texel is about that long, so one sample stands for the stretch it covers
// instead of hitting or missing a single particle. One bilinear tap at the
// centre of the destination texel IS the 2x2 box average.
//
// The source is bound as a ONE-LEVEL view of the level above: WebGPU refuses a
// texture bound for reading and attached for writing in the same pass if the
// two views share a subresource.
#include "fullscreenQuad.wgsl"

struct RadianceMipUniforms {
    // xy: 1 / DESTINATION size
    params : vec4f,
}

@group(0) @binding(0) var<uniform> u : RadianceMipUniforms;
@group(0) @binding(1) var source_tex : texture_2d<f32>;
@group(0) @binding(2) var source_sampler : sampler;

@fragment
fn fs_main(in: FsQuadVsOut) -> @location(0) vec4f {
    return textureSampleLevel(source_tex, source_sampler, in.clip.xy * u.params.xy, 0.0);
}
