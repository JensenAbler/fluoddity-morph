// The existing periodic simulation has one independent turn on each circle.
// Its outer radius is one. The camera block holds sin(yaw), cos(yaw),
// sin(pitch), and the negative projected radius.
const TORUS_R: f32 = 0.69;
const TORUS_TUBE: f32 = 0.31;
const TORUS_TAU: f32 = 6.28318530718;

fn torus_light(nz: f32, z: f32) -> f32 {
    // Translucent back, darker distant arc. Ease out the concentration of
    // particles where the tube turns away from the viewer.
    let facing = 0.12 + 0.85 * smoothstep(-0.09, 0.74, nz) + 0.1 * nz * nz;
    return facing * (0.81 + 0.32 * z);
}

// View-space position and light. Rotate around the ring, then tilt it.
fn torus_position(uv: vec2f, camera: vec4f) -> vec4f {
    let angle = TORUS_TAU * (uv - 0.5);
    let s = sin(angle);
    let c = cos(angle);
    let sx = s.x * camera.y + c.x * camera.x;
    let cx = c.x * camera.y - s.x * camera.x;
    let rho = TORUS_R + TORUS_TUBE * c.y;
    let sp = camera.z;
    let cp = sqrt(max(0.0, 1.0 - sp * sp));
    let y = TORUS_TUBE * s.y;
    let z = cp * rho * cx - sp * y;
    let nz = cp * cx * c.y - sp * s.y;
    return vec4f(rho * sx, cp * y + sp * rho * cx, z, torus_light(nz, z));
}

// Inverse for each intersection. Return simulation uv and the same lighting
// used in the particle pass.
fn torus_sample(p: vec2f, depth: f32, camera: vec4f) -> vec3f {
    let sp = camera.z;
    let cp = sqrt(max(0.0, 1.0 - sp * sp));
    let y = cp * p.y - sp * depth;
    let z = sp * p.y + cp * depth;
    let rho = length(vec2f(p.x, z));
    let angle = vec2f(atan2(p.x * camera.y - z * camera.x, z * camera.y + p.x * camera.x),
                      atan2(y, rho - TORUS_R));
    let nz = (cp * z * (rho - TORUS_R) / max(rho, 0.001) - sp * y) / TORUS_TUBE;
    return vec3f(fract(0.5 + angle / TORUS_TAU), torus_light(nz, depth));
}

fn torus_poly(t: vec4f, a: f32, b: f32, c: f32) -> vec4f {
    let t2 = t * t;
    return (t2 + 2.0 * a) * t2 - 4.0 * b * t + c;
}

// Trail map only. Solve the ray/torus quartic over its four monotone spans
// in parallel. Each depth lies in [-1,1]. A -2 lane means no intersection.
fn torus_hits(p: vec2f, camera: vec4f) -> vec4f {
    let sp = camera.z;
    let d2 = dot(p, p);
    if (d2 > 1.0 || abs(p.y) > TORUS_R * abs(sp) + TORUS_TUBE) {
        return vec4f(-2.0);
    }
    // Squaring the tube equation yields t^4 + 2a t^2 - 4b t + c.
    // Reflect the ray when needed so b >= 0.
    let cp2 = max(0.0, 1.0 - sp * sp);
    let r2 = TORUS_R * TORUS_R;
    let k = d2 + r2 - TORUS_TUBE * TORUS_TUBE;
    let sy = sp * p.y;
    let a = k - 2.0 * r2 * cp2;
    let b = 2.0 * r2 * abs(sy) * sqrt(cp2);
    let c = k * k - 4.0 * r2 * (p.x * p.x + sy * sy);

    // The largest root of the derivative t^3 + at - b is nonnegative.
    // Start above it, then divide out the root to get a quadratic.
    var z = sqrt(max(0.0, -a)) + pow(b, 1.0 / 3.0);
    for (var i = 0; i < 5; i++) {
        z -= (z * (z * z + a) - b) / max(1e-8, 3.0 * z * z + a);
    }
    let disc = -3.0 * z * z - 4.0 * a;
    let h = sqrt(max(0.0, disc));
    let left = select(z, -0.5 * (z + h), disc > 0.0);
    let right = select(z, -0.5 * (z - h), disc > 0.0);
    var lo = vec4f(-1.001, left, right, z);
    var hi = vec4f(left, right, z, 1.001);
    let inside = torus_poly(lo, a, b, c) < vec4f(0.0);
    let valid = inside != (torus_poly(hi, a, b, c) < vec4f(0.0));
    if (!any(valid)) { return vec4f(-2.0); }
    for (var i = 0; i < 12; i++) {
        let mid = 0.5 * (lo + hi);
        let same = inside == (torus_poly(mid, a, b, c) < vec4f(0.0));
        lo = select(lo, mid, same);
        hi = select(mid, hi, same);
    }
    let t = 0.5 * (lo + hi);
    let slope = 4.0 * (t * (t * t + a) - b);
    let safe = select(vec4f(1.0), slope, abs(slope) > vec4f(1e-8));
    let root = clamp(t - torus_poly(t, a, b, c) / safe, lo, hi);
    return select(vec4f(-2.0), root * select(-1.0, 1.0, sy >= 0.0), valid);
}

// The silhouette is a tube-radius offset from the projected centre circle.
// Two angular Newton steps locate the nearest point on that ellipse without
// tracing rays in the particle display pass. Pixel is 2 / projected diameter.
fn torus_shell(p: vec2f, camera: vec4f, pixel: f32) -> vec3f {
    let axes = TORUS_R * vec2f(1.0, abs(camera.z));
    if (any(abs(p) > axes + (TORUS_TUBE + 0.09))) { return vec3f(0.0); }
    let xy = abs(p) * axes;
    let delta = max(0.0, axes.x * axes.x - axes.y * axes.y);
    let c = xy.x / max(1e-7, max(length(xy), delta + sqrt(delta * xy.y)));
    var q = vec2f(c, sqrt(max(0.0, 1.0 - c * c)));
    for (var i = 0; i < 2; i++) {
        let slope = (xy.x - delta * q.x) * q.y - xy.y * q.x;
        let curve = dot(xy, q) + delta * (q.y * q.y - q.x * q.x);
        let v = max(vec2f(0.0), q * max(1e-7, curve) + vec2f(q.y, -q.x) * slope);
        q = v * inverseSqrt(max(1e-15, dot(v, v)));
    }
    let sd = length(abs(p) - axes * q) - TORUS_TUBE;
    let fill = 1.0 - smoothstep(-pixel, pixel, sd);
    let edge = abs(sd);
    let rim = 0.16 * exp(-edge / max(pixel, 0.002)) + 0.05 * exp(-edge * 46.0);
    let side = clamp(0.5 + dot(p, vec2f(-0.31, 0.37)), 0.0, 1.0);
    let tint = mix(vec3f(0.34, 0.25, 0.69), vec3f(0.35, 0.80, 1.0), side);
    return tint * (fill * (0.012 + 0.012 * side) + rim * (0.53 + side));
}
