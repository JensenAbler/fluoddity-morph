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
fn dot_normal(uv: vec2f, chart: i32) -> vec3f {
    if (chart == 1) { return sphere_decode(uv); }
    let p = uv * 2.0 - 1.0;
    if (chart == 2) {
        let a = p * vec2f(PI, PI * 0.5);
        return normalize(vec3f(sin(a.x) * cos(a.y), sin(a.y), cos(a.x) * cos(a.y)));
    }
    // A continuous double cover for the wraparound world. Rotate the square
    // into a diamond of twice the area. Turn the four excess triangles back
    // through the identified edge midpoints of the octahedral chart. Opposite
    // boundaries now coincide on BOTH axes. No teleport at a world wrap.
    var q = vec2f(p.x + p.y, p.y - p.x);
    if (abs(q.x) > 1.0) { q = vec2f(2.0 * sign(q.x), 0.0) - q; }
    if (abs(q.y) > 1.0) { q = vec2f(0.0, 2.0 * sign(q.y)) - q; }
    return sphere_decode(q * 0.5 + 0.5);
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
        case 6: { return g * dot(dot_unit(e_pos(e)), dir); }
        case 7: { return g * dot_cross(dot_unit(e_pos(e)), dir); }
        case 8: { return g * dot_hash(cohort); }
        case 9: { return g * (f32(cohort & 1u) * 2.0 - 1.0); }
        case 10: { return g * dot_hash(id); }
        case 11: { return g * (length(p) * 1.65 - 1.0); }
        case 12: { return cos(p.y * wave + heading); }
        case 13: { return cos(p.x * wave + heading); }
        case 14: { return cos(length(p) * wave * 3.0 + heading); }
        case 15: { return sin(p.x * wave * 2.0) * sin(p.y * wave * 2.0); }
        case 20: { return g * (2.0 * dot(rgb, vec3f(0.2126, 0.7152, 0.0722)) - 1.0); }
        case 21: { return g * (2.0 * rgb.r - 1.0); }
        case 22: { return g * (2.0 * rgb.g - 1.0); }
        case 23: { return g * (2.0 * rgb.b - 1.0); }
        case 24: { return hue_peak(rgb, angle, max(2.0, round(g * 3.0))); }
        case 25: {
            if (dot(p,p) < 1e-12) { return 0.0; }
            return cos(3.0 * atan2(p.y,p.x) + length(p) * wave * 2.0 + heading);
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
