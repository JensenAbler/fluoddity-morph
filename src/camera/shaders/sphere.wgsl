// Camera block holds sin(yaw), cos(yaw), sin(pitch), signed radius.
// Positive selects the intrinsic sphere, negative the standard torus view.
#include "surface.wgsl"
#include "torus.wgsl"
fn globe_scale(window_size: vec2f, radius: f32) -> vec2f {
    return min(window_size.x, window_size.y) * radius / max(window_size, vec2f(1.0));
}

fn globe_position(uv: vec2f, camera: vec4f) -> vec3f {
    return rotate_globe(sphere_decode(uv), camera);
}

fn rotate_globe(n: vec3f, camera: vec4f) -> vec3f {
    let side = camera.y * n.x + camera.x * n.z;
    let depth = camera.y * n.z - camera.x * n.x;
    let cp = sqrt(max(0.0, 1.0 - camera.z * camera.z));
    return vec3f(side, cp * n.y + camera.z * depth, cp * depth - camera.z * n.y);
}

fn globe_light(depth: f32) -> f32 {
    // The far side remains visible through the shell. Ease the accumulation
    // at the limb, where many dots project onto the same screen pixel.
    return 0.11 + 0.80 * smoothstep(-0.12, 0.76, depth) + 0.13 * depth * depth;
}

// Undo camera pitch and yaw to obtain the one physical point at this depth.
fn globe_normal(n: vec3f, camera: vec4f) -> vec3f {
    let cp = sqrt(max(0.0, 1.0 - camera.z * camera.z));
    let y = cp * n.y - camera.z * n.z;
    let z0 = cp * n.z + camera.z * n.y;
    let x = camera.y * n.x - camera.x * z0;
    let z = camera.x * n.x + camera.y * z0;
    return normalize(vec3f(x,y,z));
}
