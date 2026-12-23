// Radiance cascades, pass 3: cascade 0's four directions averaged into the
// light at each of its probes.
//
// The result is the LIGHT texture, half the scene's size per axis (cascade 0
// has a probe every two texels), in the source's orientation -- see
// `radianceScene.wgsl`. The frame assembly samples it with linear filtering
// and adds it to the picture.
#include "fullscreenQuad.wgsl"

@group(0) @binding(0) var cascade_tex : texture_2d<f32>;

@fragment
fn fs_main(in: FsQuadVsOut) -> @location(0) vec4f {
    let probe = vec2u(in.clip.xy);
    let block = textureDimensions(cascade_tex) / 2u;
    var sum = vec3f(0.0);
    for (var by = 0u; by < 2u; by++) {
        for (var bx = 0u; bx < 2u; bx++) {
            sum += textureLoad(cascade_tex, vec2u(bx, by) * block + probe, 0).rgb;
        }
    }
    return vec4f(sum * 0.25, 1.0);
}
