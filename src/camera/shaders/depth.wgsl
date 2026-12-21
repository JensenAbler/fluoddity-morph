// The live 2D buffers are read-only. Each instance is a point in camera
// space. The quad just gives it a circular, antialiased footprint.
struct DotSettings {
    layers: vec4f, // source A, signed amount A, source B, signed amount B
    shape: vec4f,  // gain, angle (turns), curve, chart
    lens: vec4f,   // size, inverse camera distance, solid, has GPU trails
}
@group(1) @binding(0) var<uniform> dots: DotSettings;
@group(1) @binding(1) var currents: texture_2d<f32>;
@group(1) @binding(2) var current_sampler: sampler;

const DOT_TAU = 6.28318530718;
// One periodic coordinate, as (cos, sin). Evaluate on [-pi/2, pi/2]
// so opposite sides of the texture meet at exactly the same angle.
// Two Fourier terms in the Jacobi amplitude (q = exp(-pi)) compensate
// for the different x and y scales of the double cover.
fn wrapped_axis(p: f32) -> vec2f {
    let shift = select(0.0, sign(p), abs(p) > 0.5);
    let cs = sphere_cs((p - shift) * (DOT_TAU * 0.5));
    let sin2 = 2.0 * cs.x * cs.y;
    let cos2 = cs.x * cs.x - cs.y * cs.y;
    let offset = sin2 * (0.086266738 + 0.0037348724 * cos2);
    let rot = sphere_cs(offset);
    let adjusted = cs * rot.x + vec2f(-cs.y, cs.x) * rot.y;
    return select(adjusted, -adjusted, shift != 0.0);
}

fn dot_normal(uv: vec2f, chart: i32) -> vec3f {
    if (chart == 1) { return sphere_decode(uv); }
    let p = uv * 2.0 - 1.0;
    if (chart == 2) {
        let a = p * vec2f(PI, PI * 0.5);
        return normalize(vec3f(sin(a.x) * cos(a.y), sin(a.y), cos(a.x) * cos(a.y)));
    }

    // A smooth, doubly periodic map. Unlike joining triangular faces by
    // position, the tangents agree across both seams and every former fold.
    // At the four isolated branch points (u,v each 1/4 or 3/4) the tangent
    // shrinks smoothly to zero. Retain the original 45 degree orientation.
    let x = wrapped_axis(p.x);
    let y = wrapped_axis(p.y);
    let s = vec2f(x.y, y.y);
    let xy = s * sqrt(vec2f(1.0) - 0.5 * s.yx * s.yx);
    let side = vec2f(xy.x + xy.y, xy.y - xy.x) * 0.7071067811865476;
    return normalize(vec3f(side, x.x * y.x));
}

// The radius must also join. Preserve the original signal over the center
// of the field and smoothly blend in the periodic copy near an edge.
// For p in [-1,1], the mirrored offset differs by one full period.
// Both ends then evaluate the same pair with the same first derivative.
fn wrapped_weight(p: f32) -> f32 {
    return 0.5 * smoothstep(0.60, 1.0, abs(p));
}
fn wrapped_band(p: f32, wave: f32, phase: f32) -> f32 {
    let other = p - 2.0 * sign(p);
    return mix(cos(p * wave + phase), cos(other * wave + phase), wrapped_weight(p));
}
fn wrapped_direction(p: vec2f) -> vec2f {
    // Odd, with value 0 and slope -2 at both endpoints.
    return p * (vec2f(1.0) - p * p);
}
fn wrapped_distance(p: vec2f) -> f32 {
    let t = max(abs(p) - vec2f(0.75), vec2f(0.0)) * 4.0;
    return length(abs(p) - 0.125 * t * t);
}

// Return neutral on grey. Treat hue as an angle so red wraps continuously.
fn hue_peak(rgb: vec3f, turns: f32, repeats: f32) -> f32 {
    let hi = max(max(rgb.x, rgb.y), rgb.z);
    let span = hi - min(min(rgb.x, rgb.y), rgb.z);
    if (span < 0.00001) { return 0.0; }
    var h = (rgb.g - rgb.b) / span;
    if (hi == rgb.g) { h = 2.0 + (rgb.b - rgb.r) / span; }
    else if (hi == rgb.b) { h = 4.0 + (rgb.r - rgb.g) / span; }
    return cos(DOT_TAU * repeats * (h / 6.0 - turns)) * min(1.0, span * 4.0);
}

fn dot_unit(p: vec2f) -> vec2f { return p / max(length(p), 1e-9); }
fn dot_cross(a: vec2f, b: vec2f) -> f32 { return a.x * b.y - a.y * b.x; }
fn dot_hash(i: u32) -> f32 {
    let v = i * 1664525u + 1013904223u;
    let h = (v ^ (v >> 16u)) * 2246822519u;
    return f32(h >> 8u) * (2.0 / 16777216.0) - 1.0;
}
fn dot_signal(source: i32, uv: vec2f, e: Entity, id: u32, rgb: vec3f) -> f32 {
    let g = dots.shape.x;
    let angle = dots.shape.y;
    let p = 2.0 * uv - 1.0;
    let v = e_vel(e);
    let dir = dot_unit(v);
    let heading = DOT_TAU * angle;
    let wave = DOT_TAU * g;
    let wrapped = dots.shape.w == 0.0;
    let cohort = u32(max(0.0, e_col_params(e).y));
    // The four trail sources sample the same current front buffer as TRAIL.
    // Guided letters have no such texture. They get a neutral contribution.
    if (source >= 16 && source <= 19) {
        if (dots.lens.w == 0.0) { return 0.0; }
        let flow = textureSampleLevel(currents, current_sampler, uv, 0.0).xy / CANVAS_VALUE_SCALE;
        if (source == 16) { return 2.0 * length(flow) * g * 24.0 - 1.0; }
        let f = dot_unit(flow);
        if (source == 17) { return g * dot(dir, f); }
        if (source == 18) { return g * dot_cross(dir, f); }
        return g * dot(f, vec2f(cos(heading), sin(heading)));
    }
    switch source {
        case 0: { return g * hue_peak(rgb, angle, 1.0); }
        // Scale velocity relative to particle size, which follows world scale.
        case 1: { return 2.0 * length(v) * g / max(e_size(e), 1e-7) - 1.0; }
        case 2: { return tanh(g * e_col_params(e).x); }
        case 3: { return g * dot(dir, vec2f(cos(heading), sin(heading))); }
        case 4: { return g * v.x / max(e_size(e), 1e-7); }
        case 5: { return g * v.y / max(e_size(e), 1e-7); }
        case 6, 7: {
            var radial = dot_unit(e_pos(e));
            if (wrapped) {
                let axis = wrapped_direction(p) * world_half_extent_from_res(u.canvas_res.xy);
                radial = axis * inverseSqrt(dot(axis,axis) + 0.0009);
            }
            return g * select(dot(radial, dir), dot_cross(radial, dir), source == 7);
        }
        case 8: { return g * dot_hash(cohort); }
        case 9: { return g * (f32(cohort & 1u) * 2.0 - 1.0); }
        case 10: { return g * dot_hash(id); }
        case 11, 14: {
            let r = select(length(p), wrapped_distance(p), wrapped);
            if (source == 11) { return g * (r * 1.65 - 1.0); }
            return cos(r * wave * 3.0 + heading);
        }
        case 12, 13: {
            let axis = select(p.x, p.y, source == 12);
            if (wrapped) { return wrapped_band(axis, wave, heading); }
            return cos(axis * wave + heading);
        }
        case 15: {
            if (wrapped) {
                return wrapped_band(p.x, wave * 2.0, -0.5 * PI)
                     * wrapped_band(p.y, wave * 2.0, -0.5 * PI);
            }
            return sin(p.x * wave * 2.0) * sin(p.y * wave * 2.0);
        }
        case 20: { return g * (2.0 * dot(rgb, vec3f(0.2126, 0.7152, 0.0722)) - 1.0); }
        case 21: { return g * (2.0 * rgb.r - 1.0); }
        case 22: { return g * (2.0 * rgb.g - 1.0); }
        case 23: { return g * (2.0 * rgb.b - 1.0); }
        case 24: { return hue_peak(rgb, angle, max(2.0, round(g * 3.0))); }
        case 25: {
            let axis = select(p, wrapped_direction(p), wrapped);
            let axis2 = dot(axis,axis);
            if (axis2 < 1e-12) { return 0.0; }
            let r = select(length(p), wrapped_distance(p), wrapped);
            let fade = select(1.0, smoothstep(0.0, 0.004, axis2), wrapped);
            return fade * cos(3.0 * atan2(axis.y,axis.x) + r * wave * 2.0 + heading);
        }
        default: { return 0.0; }
    }
}
fn shape_depth(x: f32, curve: i32) -> f32 {
    let t = clamp(x, -1.0, 1.0);
    switch curve {
        case 1: { return t * (1.5 - 0.5 * t * t); }
        case 2: { return t * t * t; }
        case 3: { return sign(t); }
        case 4: { return round(t * 2.0) * 0.5; }
        case 5: { return 2.0 * abs(t) - 1.0; }
        case 6: { return sin(t * 2.5 * PI); }
        default: { return t; }
    }
}
fn relief(layer: vec2f, uv: vec2f, e: Entity, id: u32, rgb: vec3f) -> f32 {
    if (layer.y == 0.0) { return 0.0; }
    let x = dot_signal(i32(layer.x), uv, e, id, rgb);
    return layer.y * shape_depth(x, i32(dots.shape.z));
}

struct DotVertex {
    @builtin(position) clip: vec4f,
    @location(0) local: vec2f,
    @location(1) @interpolate(flat) color: vec3f,
}
@vertex
fn vs_dots(@builtin(vertex_index) vertex: u32, @builtin(instance_index) id: u32) -> DotVertex {
    let e = entities[id];
    var out: DotVertex;
    if (e_is_dead(e) || e_size(e) <= 0.0) {
        out.clip = vec4f(0.0, 0.0, -1.0, 1.0);
        return out;
    }
    var appearance: VsOut;
    appearance.config_index = e_config_index(e);
    appearance.col_params = e_col_params(e);
    let rgb = particle_rgb(appearance);
    let uv = clamp(world_to_uv(e_pos(e), u.canvas_res.xy), vec2f(0.0), vec2f(1.0));
    let a = relief(dots.layers.xy, uv, e, id, rgb);
    let b = relief(dots.layers.zw, uv, e, id, rgb);
    let radius = 1.0 + clamp(a + b, -0.78, 0.78);
    let pos = rotate_globe(dot_normal(uv, i32(dots.shape.w)), u.camera) * radius;

    // Perspective camera facing -Z. z/w increases from 0 to 1 between
    // the near and far planes. Keep the whole cloud in front of the lens.
    let k = dots.lens.y;
    let w = 1.0 - k * pos.z;
    let z = (1.8 - pos.z) * (1.0 + 1.8 * k) / 3.6;
    let scale = globe_scale(u.canvas_res.zw, u.camera.w) * 0.75;
    let half_px = 2.0 / max(1.0, min(u.canvas_res.z, u.canvas_res.w));
    // A subpixel sprite shouldn't flicker in and out between samples.
    // Conserve its energy when expanding the footprint in the glow pass.
    let natural = e_size(e) * 1.05;
    let footprint = max(natural, half_px * 1.7);
    let size = footprint * dots.lens.x;
    let ratio = natural / footprint;
    let energy = select(max(0.1, ratio * ratio), 1.0, dots.lens.z > 0.5);
    out.local = 2.0 * strip_corner(vertex) - 1.0;
    out.clip = vec4f((pos.xy + size * out.local) * scale, z, w);
    let light = 0.21 + 0.90 * smoothstep(-1.2, 1.0, pos.z);
    out.color = rgb * light * energy;
    return out;
}
@fragment
fn fs_dots(in: DotVertex) -> @location(0) vec4f {
    let r2 = dot(in.local, in.local);
    let aa = clamp(fwidth(r2), 0.08, 0.95);
    if (r2 > 1.0) { discard; }
    let coverage = 1.0 - smoothstep(1.0 - aa, 1.0, r2);
    let intensity = select(0.135 * (1.0 - 0.45 * r2), 0.65, dots.lens.z > 0.5);
    return vec4f(in.color * coverage * intensity, 1.0);
}
