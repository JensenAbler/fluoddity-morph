// The live sphere buffers are read-only. Each instance is a point in camera
// space. The quad just gives it a circular, antialiased footprint.
struct DotSettings {
    layers: vec4f, // source A, signed amount A, source B, signed amount B
    shape: vec4f,  // gain, angle (turns), curve, reserved
    lens: vec4f,   // size, inverse camera distance, solid, has GPU trails
}
@group(1) @binding(0) var<uniform> dots: DotSettings;
@group(1) @binding(1) var canvas_texture: texture_2d<f32>;
@group(1) @binding(2) var canvas_sampler: sampler;
#include "surfaceTrail.wgsl"

const DOT_TAU = 6.28318530718;

/** A fixed reference axis on the globe, independent of the camera.
 * +Z is the center of the storage chart. The two poles are extrema
 * of height, so rings and bands never depend on longitude there. */
fn sphere_pattern(source: i32, n: vec3f, wave: f32, heading: f32) -> f32 {
    let r = 0.5 * (1.0 - n.z);
    switch source {
        case 11: { return -n.z; }
        case 12: { return cos(n.y * wave + heading); }
        case 13: { return cos(n.x * wave + heading); }
        case 14: { return cos(r * wave * 3.0 + heading); }
        case 15: { return sin(n.x * wave * 2.0) * sin(n.y * wave * 2.0); }
        case 25: {
            let s = dot(n.xy, n.xy);
            // Build cos/sin(3θ) from the unit direction. atan2 on signed
            // zero at a chart edge can flip an arm to the opposite radius.
            let d = n.xy * inverseSqrt(max(s, 1e-12));
            let triple = vec2f(d.x * (4.0 * d.x * d.x - 3.0), d.y * (3.0 - 4.0 * d.y * d.y));
            let phase = r * wave * 2.0 + heading;
            return smoothstep(0.0, 0.004, s) * dot(triple, vec2f(cos(phase), -sin(phase)));
        }
        default: { return 0.0; }
    }
}

// Lift a local direction into the sphere's frame before measuring it.
// Dot and cross products fade naturally where a direction is undefined.
fn sphere_motion(source: i32, n: vec3f, v: vec2f, heading: f32) -> f32 {
    let tangent = sphere_basis(n) * v;
    switch source {
        case 4: { return tangent.x; }
        case 5: { return tangent.y; }
        case 6: { return -tangent.z; }
        case 7: { return cross(n, tangent).z; }
        default: { return dot(tangent.xy, vec2f(cos(heading), sin(heading))); }
    }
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
fn dot_signal(source: i32, n: vec3f, e: Entity, id: u32, rgb: vec3f) -> f32 {
    let g = dots.shape.x;
    let angle = dots.shape.y;
    let v = e_vel(e);
    let dir = dot_unit(v);
    let heading = DOT_TAU * angle;
    let wave = DOT_TAU * g;
    let cohort = u32(max(0.0, tap_identity(e_col_params(e).y)));
    // The four trail sources sample the same current front buffer as TRAIL.
    // Guided letters have no such texture. They get a neutral contribution.
    if (source >= 16 && source <= 19) {
        let flow = sphere_trail_at(n, n, u.canvas_res.xy) / CANVAS_VALUE_SCALE;
        if (source == 16) { return 2.0 * length(flow) * g * 24.0 - 1.0; }
        let f = dot_unit(flow);
        if (source == 17) { return g * dot(dir, f); }
        if (source == 18) { return g * dot_cross(dir, f); }
        return g * sphere_motion(source, n, f, heading);
    }
    switch source {
        case 0: { return g * hue_peak(rgb, angle, 1.0); }
        // Scale velocity relative to particle size, which follows world scale.
        case 1: { return 2.0 * length(v) * g / max(e_size(e), 1e-7) - 1.0; }
        case 2: { return tanh(g * e_col_params(e).x); }
        case 3, 6, 7: { return g * sphere_motion(source, n, dir, heading); }
        case 4, 5: { return g * sphere_motion(source, n, v, heading) / max(e_size(e), 1e-7); }
        case 8: { return g * dot_hash(cohort); }
        case 9: { return g * (f32(cohort & 1u) * 2.0 - 1.0); }
        case 10: { return g * dot_hash(id); }
        case 11: { return g * sphere_pattern(source, n, wave, heading); }
        case 12, 13, 14, 15, 25: { return sphere_pattern(source, n, wave, heading); }
        case 20: { return g * (2.0 * dot(rgb, vec3f(0.2126, 0.7152, 0.0722)) - 1.0); }
        case 21: { return g * (2.0 * rgb.r - 1.0); }
        case 22: { return g * (2.0 * rgb.g - 1.0); }
        case 23: { return g * (2.0 * rgb.b - 1.0); }
        case 24: { return hue_peak(rgb, angle, max(2.0, round(g * 3.0))); }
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
fn relief(layer: vec2f, n: vec3f, e: Entity, id: u32, rgb: vec3f) -> f32 {
    if (layer.y == 0.0) { return 0.0; }
    // Bypass the curve too: even a zero signal would displace dots with Fold.
    if (dots.lens.w == 0.0 && layer.x >= 16.0 && layer.x <= 19.0) { return 0.0; }
    let x = dot_signal(i32(layer.x), n, e, id, rgb);
    return layer.y * shape_depth(x, i32(dots.shape.z));
}

// Shared by the sprite vertex and the tap hit test.
fn dot_position(e: Entity, id: u32, rgb: vec3f) -> vec3f {
    let uv = clamp(world_to_uv(e_pos(e), u.canvas_res.xy), vec2f(0.0), vec2f(1.0));
    let n = sphere_decode(uv);
    let a = relief(dots.layers.xy, n, e, id, rgb);
    let b = relief(dots.layers.zw, n, e, id, rgb);
    let radius = 1.0 + clamp(a + b, -0.78, 0.78);
    return rotate_globe(n, u.camera) * radius;
}

struct DotVertex {
    @builtin(position) clip: vec4f,
    @location(0) local: vec2f,
    @location(1) @interpolate(flat) color: vec3f,
}
@vertex
fn vs_dots(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> DotVertex {
    let id = draw_entity_id(instance);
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
    let pos = dot_position(e, id, rgb);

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
    var size = footprint * dots.lens.x / pow(max(1.0,u.inspection.z), 0.75);
    let ratio = natural / footprint;
    var energy = select(max(0.1, ratio * ratio), 1.0, dots.lens.z > 0.5);
    if (u.flags.w > 0.0) {
        let weight = draw_weight(instance);
        if (dots.lens.z > 0.5) {
            // Solid dots write depth. Shrink outgoing dots so an invisible
            // sprite cannot occlude another. Restore coverage on survivors.
            size *= sqrt(weight.x * weight.y);
        } else {
            energy *= weight.x * weight.y;
        }
    }
    out.local = 2.0 * strip_corner(vertex) - 1.0;
    out.clip = vec4f((pos.xy + size * out.local) * scale, z, w);
    if (u.inspection.z > 0.0) {
        out.clip = vec4f((out.clip.xy - w * u.inspection.xy) * u.inspection.z, z, w);
        energy *= min(3.0, sqrt(u.inspection.z));
    }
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
