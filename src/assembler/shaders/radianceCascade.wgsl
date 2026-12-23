// Radiance cascades, pass 2: one cascade, merged with the one above it.
// See `radianceLayout.ts` for the method and the direction-first layout.
//
// Each texel is one (probe, direction). It marches its ray across the
// cascade's distance band through the scene, adding the light it passes and
// losing some of it to whatever it passes through, then -- if anything gets
// through -- adds what the cascade above saw beyond the band, from the four
// finer directions that make up this one, interpolated between that cascade's
// four nearest probes. Run from the top cascade down, so the cascade above is
// always already merged.
//
// THE LIGHT MODEL. A texel emits its colour per unit length and absorbs
//
//     sigma = reach + shadows * luminance
//
// per texel. `reach` is a thin haze everywhere, so light fades with distance
// and a screen full of trails does not add up without limit; `shadows` makes
// bright, dense regions block the light behind them. A step of length dt with
// transmittance tau = exp(-sigma dt) adds emission * (1 - tau) / sigma, the
// exact integral, which keeps a dense region from out-shining its own glow.
#include "fullscreenQuad.wgsl"

const TAU: f32 = 6.28318530718;
// Below this, a ray has been blocked: stop marching and skip the merge.
const OPAQUE: f32 = 0.002;

struct RadianceCascadeUniforms {
    // xy: scene size (texels)   zw: 1 / scene size
    size    : vec4f,
    // x: D, directions per axis (2^(n+1)), which is also the probe spacing
    // y: band start   z: band end (texels)   w: steps
    cascade : vec4f,
    // x: reach (extinction per texel)   y: shadows (extinction per texel per
    // unit luminance)   z: emission scale per texel   w: > 0 if there is a
    // cascade above to merge with
    light   : vec4f,
}

@group(0) @binding(0) var<uniform> u : RadianceCascadeUniforms;
@group(0) @binding(1) var scene_tex : texture_2d<f32>;   // all mips
@group(0) @binding(2) var upper_tex : texture_2d<f32>;   // the merged cascade above
@group(0) @binding(3) var lin_sampler : sampler;

@fragment
fn fs_main(in: FsQuadVsOut) -> @location(0) vec4f {
    let texel = vec2u(in.clip.xy);
    let d = u32(u.cascade.x);
    let block_size = vec2u(u.size.xy) / d;     // probes per block, per axis
    let block = texel / block_size;
    let probe = texel % block_size;
    let dir_index = block.y * d + block.x;

    let angle = (f32(dir_index) + 0.5) * TAU / f32(d * d);
    let dir = vec2f(cos(angle), sin(angle));
    let origin = (vec2f(probe) + 0.5) * u.cascade.x;

    let start = u.cascade.y;
    let steps = max(1u, u32(u.cascade.w));
    let dt = (u.cascade.z - start) / f32(steps);
    // The mip whose texel is about one step long.
    let lod = max(0.0, log2(dt));

    var radiance = vec3f(0.0);
    var trans = 1.0;
    for (var i = 0u; i < steps; i++) {
        let p = origin + dir * (start + (f32(i) + 0.5) * dt);
        // Off the scene: nothing out there gives light, and nothing beyond
        // it is reachable either.
        if (any(p < vec2f(0.0)) || any(p > u.size.xy)) { break; }
        let s = textureSampleLevel(scene_tex, lin_sampler, p * u.size.zw, lod);
        let sigma = u.light.x + u.light.y * s.a;
        let tau = exp(-sigma * dt);
        // (1 - tau) / sigma, with its dt limit when sigma is near zero.
        let len = select(dt, (1.0 - tau) / sigma, sigma * dt > 1e-4);
        radiance += trans * s.rgb * (len * u.light.z);
        trans *= tau;
        if (trans < OPAQUE) { break; }
    }

    if (u.light.w > 0.0 && trans >= OPAQUE) {
        // The cascade above: twice the directions per axis, twice the probe
        // spacing, so half the probes per block per axis.
        let d2 = d * 2u;
        let block2 = block_size / 2u;
        // This probe's position in the upper probe grid, clamped inside the
        // block so the bilinear filter never reaches a neighbouring direction.
        let f = clamp(origin / f32(d2) - 0.5, vec2f(0.0), vec2f(block2) - 1.0);
        var upper = vec3f(0.0);
        for (var k = 0u; k < 4u; k++) {
            let j = dir_index * 4u + k;
            let b2 = vec2u(j % d2, j / d2);
            let at = vec2f(b2 * block2) + f + 0.5;
            upper += textureSampleLevel(upper_tex, lin_sampler, at * u.size.zw, 0.0).rgb;
        }
        radiance += trans * upper * 0.25;
    }

    return vec4f(radiance, trans);
}
