// Only the camera sees this buffer. Physics and sensor probes always read
// the unmodified endpoints of a whole Fluoddity update.
#include "common.wgsl"
#include "surface.wgsl"
#include "fullscreenQuad.wgsl"

@group(0) @binding(0) var<uniform> timing: vec4f; // resolution, blend, geometry (0 plane, 1 wrap, 2 sphere)
@group(0) @binding(1) var<storage, read> older: array<Entity>;
@group(0) @binding(2) var<storage, read> newer: array<Entity>;
@group(0) @binding(3) var<storage, read_write> display: array<Entity>;

@compute @workgroup_size(128)
fn interpolate(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= arrayLength(&display)) { return; }
    var b = newer[i];
    let t = timing.z;
    if (t < 1.0 && !e_is_dead(b)) {
        let a = older[i];
        if (!e_is_dead(a) && e_config_index(a) == e_config_index(b)) {
            let res = timing.xy;
            var pos = mix(e_pos(a), e_pos(b), t);
            var vel = mix(e_vel(a), e_vel(b), t);
            if (timing.w == 2.0) {
                // Do not draw chords through the globe or between folded UV seams.
                let n0 = sphere_decode(world_to_uv(e_pos(a), res));
                let n1 = sphere_decode(world_to_uv(e_pos(b), res));
                let point = mix(n0, n1, t);
                if (dot(point,point) < 1e-12) { display[i] = b; return; }
                let n = normalize(point);
                pos = uv_to_world(sphere_uv(n), res);
                vel = mix(sphere_transport(n0, n, e_vel(a)), sphere_transport(n1, n, e_vel(b)), t);
            } else if (timing.w == 1.0) {
                let uv = world_to_uv(e_pos(a), res);
                let d = world_to_uv(e_pos(b), res) - uv;
                pos = uv_to_world(fract(uv + (d - round(d)) * t), res);
            }
            b.pos_vel = vec4f(pos,vel);
            // Slot and cohort identity are discrete even during a handover.
            b.misc = vec4f(mix(a.misc.x,b.misc.x,t), b.misc.y, mix(a.misc.z,b.misc.z,t), b.misc.w);
        }
    }
    display[i] = b;
}

// The two trail textures already contain consecutive steps. Blend each
// tangent vector in its own texel's frame, before the camera maps the field.
@group(0) @binding(4) var earlier_field: texture_2d<f32>;
@group(0) @binding(5) var later_field: texture_2d<f32>;
@fragment
fn interpolate_field(in: FsQuadVsOut) -> @location(0) vec2f {
    let cell = vec2i(in.clip.xy);
    return mix(textureLoad(earlier_field, cell, 0).xy, textureLoad(later_field, cell, 0).xy, timing.z);
}
