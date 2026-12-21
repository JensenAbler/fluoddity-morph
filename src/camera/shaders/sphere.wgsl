// A continuous two-to-one map from the wrapped field to the unit sphere.
// Both coordinates are periodic. Unlike a latitude strip, no edge jumps
// between poles or funnels an entire line of particles through one point.
// The four branch points are isolated. Each particle is drawn exactly once.
// camera = (sin yaw, cos yaw, sin pitch, projected radius). A zero radius
// selects the usual planar view. Pitch stays within [-pi/2, pi/2].
fn globe_scale(window_size: vec2f, radius: f32) -> vec2f {
    return min(window_size.x, window_size.y) * radius / max(window_size, vec2f(1.0));
}

fn globe_position(uv: vec2f, camera: vec4f) -> vec3f {
    let a = (uv - 0.5) * (2.0 * PI);
    let c = cos(a);
    let n = normalize(vec3f(sin(a), c.x * c.y));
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

// Trail-map view reads both preimages of a point on the sphere. Undo
// pitch, then yaw. For m = (sin a, sin b, cos a cos b), |m|^2 =
// 1 + sin^2 a sin^2 b. Solve that quadratic for |m|^2 before taking asin.
fn globe_samples(n: vec3f, camera: vec4f) -> vec4f {
    let cp = sqrt(max(0.0, 1.0 - camera.z * camera.z));
    let y = cp * n.y - camera.z * n.z;
    let z0 = cp * n.z + camera.z * n.y;
    let x = camera.y * n.x - camera.x * z0;
    let z = camera.x * n.x + camera.y * z0;
    let len = sqrt(2.0 / (1.0 + sqrt(max(0.0, 1.0 - 4.0 * x * x * y * y))));
    let a = asin(clamp(vec2f(x,y) * len, vec2f(-1.0), vec2f(1.0))) / (2.0 * PI);
    let p = vec2f(select(0.5 - a.x, a.x, z >= 0.0), a.y);
    return fract(vec4f(p + 0.5, -p));
}
