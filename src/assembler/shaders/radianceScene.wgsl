// Radiance cascades, pass 1: the camera frame shrunk into the SCENE texture.
// See `radianceLayout.ts` for the whole method.
//
//   rgb  the light this texel gives off (the frame's own linear HDR colour)
//   a    its luminance, which the cascade pass turns into how much it blocks
//
// Indexed by FRAGMENT POSITION, not by `fullscreen_vs`'s uv, and so is every
// radiance pass: texel (x, y) here is texel (x, y) of the source at the same
// fraction across, with no vertical mirror. The light texture this chain ends
// in therefore has the source's orientation, and the frame assembly reads it
// at the source's own uv -- no flip to keep track of anywhere.
//
// A small box of bilinear taps rather than one: the scene is often a tenth of
// the frame's size, and a single tap would skip thin filaments and make the
// light flicker as they cross texel centres.
#include "fullscreenQuad.wgsl"

struct RadianceSceneUniforms {
    // xy: 1 / scene size   zw: source texels per scene texel
    params : vec4f,
}

@group(0) @binding(0) var<uniform> u : RadianceSceneUniforms;
@group(0) @binding(1) var source_tex : texture_2d<f32>;
@group(0) @binding(2) var source_sampler : sampler;

@fragment
fn fs_main(in: FsQuadVsOut) -> @location(0) vec4f {
    let texel = u.params.xy;
    let uv = in.clip.xy * texel;
    // Taps per axis, so that n bilinear taps cover about 2n source texels.
    let n = vec2i(clamp(ceil(u.params.zw * 0.5), vec2f(1.0), vec2f(4.0)));
    var sum = vec3f(0.0);
    for (var j = 0; j < n.y; j++) {
        for (var i = 0; i < n.x; i++) {
            let f = (vec2f(f32(i), f32(j)) + 0.5) / vec2f(n) - 0.5;
            sum += textureSampleLevel(source_tex, source_sampler, uv + f * texel, 0.0).rgb;
        }
    }
    // max() also turns a NaN from the frame into darkness rather than letting
    // it spread through every cascade that reads this texel.
    let c = max(sum / f32(n.x * n.y), vec3f(0.0));
    let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    return vec4f(c, lum);
}
