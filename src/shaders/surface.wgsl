// Sphere positions are unit normals. The equal-area octahedral chart is used
// only to pack them into the existing two position lanes and index the trail
// texture. Both worlds have area 4, so speeds and trail mass keep their units.
const SPHERE_RADIUS: f32 = 0.5641895835477563;
fn sphere_sign(p: vec2f) -> vec2f {
    return select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0));
}

// WGSL allows quite loose trigonometric precision. Drift becomes visible
// over thousands of substeps, so use paired polynomials on the chart's
// bounded quadrant and for small arc lengths.
fn sphere_cs(x: f32) -> vec2f {
    if (abs(x) > 1.571) { return normalize(vec2f(cos(x),sin(x))); }
    let s = x*x;
    var p = vec2f(1.0/479001600.0, 1.0/6227020800.0);
    p = vec2f(1.0/3628800.0, 1.0/39916800.0) - s*p;
    p = vec2f(1.0/40320.0, 1.0/362880.0) - s*p;
    p = vec2f(1.0/720.0, 1.0/5040.0) - s*p;
    p = vec2f(1.0/24.0, 1.0/120.0) - s*p;
    p = vec2f(0.5, 1.0/6.0) - s*p;
    return vec2f(1.0,x) * (1.0 - s*p);
}

fn sphere_decode(uv: vec2f) -> vec3f {
    let p = 2.0 * uv - 1.0;
    let q = abs(p);
    let d = 1.0 - (q.x + q.y);
    let r = max(0.0, 1.0 - abs(d));
    let phi = (1.0 + clamp((q.y - q.x) / max(r, 1e-12), -1.0, 1.0)) * (PI * 0.25);
    let xy = r * sqrt(2.0 - r*r) * sphere_cs(phi);
    return vec3f(xy * sphere_sign(p), select(-1.0, 1.0, d >= 0.0) * (1.0 - r*r));
}

// Reduce atan to [-tan(pi/8), tan(pi/8)]. Keeping the angular error near
// float precision matters when repeatedly packing a nearly stationary swarm.
fn sphere_quadrant(xy: vec2f) -> f32 {
    let t = min(xy.x,xy.y) / max(1e-20, max(xy.x,xy.y));
    let c = 0.41421356237;
    let a = (t - c) / (1.0 + t*c);
    let s = a*a;
    let phi = 0.3926990817 + a * (1.0 - s*(0.3333333333 - s*(0.2 - s*(0.14285714 - s*(0.11111111 - s*(0.09090909 - s*(0.07692308 - s*0.06666667)))))));
    let k = clamp(phi * 0.63661977237, 0.0, 0.5);
    return select(k, 1.0-k, xy.y > xy.x);
}

fn sphere_uv(n: vec3f) -> vec2f {
    let r = length(n.xy) * inverseSqrt(1.0 + abs(n.z));
    let k = sphere_quadrant(abs(n.xy));
    let a = vec2f(1.0 - k, k) * r;
    let p = select(1.0 - a.yx, a, n.z >= 0.0);
    return clamp(p * sphere_sign(n.xy) * 0.5 + 0.5, vec2f(0.0), vec2f(1.0));
}

// Orthonormal tangent frame, obtained by rotating +Z onto the normal.
// This form remains well conditioned next to -Z. Choose one consistent
// meridian at the pole itself.
fn sphere_basis(n: vec3f) -> mat2x3f {
    let r2 = dot(n.xy,n.xy);
    let v = select(vec2f(1.0,0.0), n.xy * inverseSqrt(max(1e-24,r2)), r2 > 1e-24);
    let h = (1.0 - n.z) * v;
    return mat2x3f(vec3f(vec2f(1,0) - h * v.x, -n.x),
                   vec3f(vec2f(0,1) - h * v.y, -n.y));
}

// Exponential map: delta is measured in local tangent units, not texels.
fn sphere_step(n: vec3f, delta: vec2f) -> vec3f {
    let dist = length(delta);
    let angle = dist / SPHERE_RADIUS;
    let along = sphere_basis(n) * delta;
    let cs = sphere_cs(angle);
    return normalize(n * cs.x + along * (cs.y / max(dist,1e-20)));
}

// Parallel transport along the short great-circle arc a -> b.
fn sphere_transport(a: vec3f, b: vec3f, v: vec2f) -> vec2f {
    let tangent = sphere_basis(a) * v;
    let sum = a + b;
    let moved = tangent - sum * (2.0 * dot(tangent,b) / max(dot(sum,sum),1e-16));
    return transpose(sphere_basis(b)) * moved;
}

// For a step with known direction this also works at the antipode.
fn sphere_carry(a: vec3f, b: vec3f, delta: vec2f, v: vec2f) -> vec2f {
    let basis = sphere_basis(a);
    let dist = length(delta);
    let dir = delta / max(dist,1e-20);
    let angle = dist / SPHERE_RADIUS;
    let cs = sphere_cs(angle);
    let bend = (basis * dir) * (cs.x - 1.0) - a * cs.y;
    return transpose(sphere_basis(b)) * (basis * v + bend * dot(v,dir));
}

fn sphere_toward(a: vec3f, b: vec3f) -> vec2f {
    let dir = transpose(sphere_basis(a)) * b;
    let d = length(dir);
    if (d < 1e-7) {
        return select(vec2f(PI * SPHERE_RADIUS, 0.0), vec2f(0.0), dot(a,b) >= 0.0);
    }
    return dir * (SPHERE_RADIUS * atan2(d, dot(a,b)) / d);
}
