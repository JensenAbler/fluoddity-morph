#include "gust.wgsl"

// A tap seeds a local group once. Its travelling front can reach other
// particles later, including both sides of a translucent surface.
struct TapBatch {
    settings: vec4f, // count, show depth dots, radius, maximum impulse
    taps: array<vec4f, 8>, // xy screen NDC, z generation
    waves: array<vec4f, 3>, // xy screen UV (Y up), z radius, w strength
}
@group(2) @binding(0) var<uniform> batch: TapBatch;
@group(2) @binding(1) var<storage, read_write> recipients: array<Entity>;

fn projected_center(e: Entity, id: u32) -> vec2f {
    let uv = world_to_uv(e_pos(e), u.canvas_res.xy);
    if (u.camera.w > 0.0) {
        let scale = globe_scale(u.canvas_res.zw, u.camera.w);
        if (batch.settings.y > 0.0) {
            var appearance: VsOut;
            appearance.config_index = e_config_index(e);
            appearance.col_params = e_col_params(e);
            let pos = dot_position(e, id, particle_rgb(appearance));
            return pos.xy * (scale * 0.75) / (1.0 - dots.lens.y * pos.z);
        }
        return globe_position(uv, u.camera).xy * scale;
    }
    if (u.camera.w < 0.0) {
        let scale = globe_scale(u.canvas_res.zw, -u.camera.w);
        return torus_position(uv, u.camera).xy * scale;
    }
    return world_to_screen_ndc(e_pos(e), u.canvas_res.xy, u.canvas_res.zw, u.camera.xy, u.camera.z);
}

// The transpose of the local projection maps the screen-space gradient
// into the two directions the particle can move. At a silhouette the
// invisible component fades naturally instead of dividing by a tiny slope.
fn gust_direction(e: Entity, center: vec2f, g: vec2f) -> vec2f {
    if (u.camera.w == 0.0) { return g; }
    let uv = world_to_uv(e_pos(e), u.canvas_res.xy);
    if (u.camera.w > 0.0) {
        let basis = sphere_basis(sphere_decode(uv));
        var grad = vec3f(g, 0.0);
        if (batch.settings.y > 0.0) {
            let scale = 0.75 * globe_scale(u.canvas_res.zw, u.camera.w);
            grad.z = dots.lens.y * dot(g, center / scale);
        }
        return vec2f(dot(rotate_globe(basis[0], u.camera), grad),
                     dot(rotate_globe(basis[1], u.camera), grad));
    }

    // Torus motion is still in the two periodic world coordinates.
    // Differentiate torus_position with respect to each world axis.
    let angle = TORUS_TAU * (uv - 0.5);
    let s = sin(angle);
    let c = cos(angle);
    let sx = s.x * u.camera.y + c.x * u.camera.x;
    let cx = c.x * u.camera.y - s.x * u.camera.x;
    let sp = u.camera.z;
    let cp = sqrt(max(0.0, 1.0 - sp * sp));
    let extent = world_half_extent_from_res(u.canvas_res.xy);
    let tx = vec2f(cx, -sp * sx) * ((TORUS_R + TORUS_TUBE * c.y) / extent.x);
    let ty = vec2f(-s.y * sx, cp * c.y - sp * s.y * cx) * (TORUS_TUBE / extent.y);
    return vec2f(dot(tx, g), dot(ty, g)) / max(0.31, max(length(tx), length(ty)));
}

fn gust_impulse(e: Entity, center: vec2f) -> vec2f {
    var g = vec2f(0.0);
    for (var i = 0u; i < 3u; i++) {
        let wave = batch.waves[i];
        if (wave.w == 0.0) { break; }
        let d = aspect_correct_uv(0.5 * (center + 1.0) - wave.xy, u.canvas_res.zw);
        let r = length(d);
        // Coincide with the primary crest in frameAssembly.wgsl. The
        // following glints do not drag particles back toward the finger.
        let width = 0.078 + 0.012 * wave.z;
        let crest = 1.0 - smoothstep(0.0, width, abs(r - wave.z));
        g += d * (crest * wave.w * gust_envelope(r) / max(0.056, r));
    }
    if (dot(g, g) < 1e-12) { return vec2f(0.0); }
    let impulse = gust_direction(e, center, g);
    let mag = max(1e-8, length(impulse));
    let outward = dot(e_vel(e), impulse) / mag;
    // Cap only the added motion, including coincident waves. Particles
    // already racing out of the wave keep their own momentum.
    let room = 1.0 - smoothstep(0.006, 0.012, outward);
    return impulse * (batch.settings.w * room / max(1.0, mag));
}

@compute @workgroup_size(128)
fn tap_cohorts(@builtin(global_invocation_id) gid: vec3u) {
    let id = gid.x;
    if (id >= arrayLength(&recipients)) { return; }
    let e = recipients[id];
    if (e_is_dead(e) || e_size(e) <= 0.0) { return; }
    let center = projected_center(e, id);
    if (any(abs(center) > vec2f(1.0))) { return; }
    if (batch.settings.w > 0.0) {
        let kick = gust_impulse(e, center);
        if (dot(kick, kick) > 0.0) {
            recipients[id].pos_vel = vec4f(e_pos(e), e_vel(e) + kick);
        }
    }
    // Apply taps in order so simultaneous hits stack their strength
    // and the last local hit supplies the new variation.
    var tag = e_col_params(e).y;
    for (var i = 0; i < i32(batch.settings.x); i++) {
        let tap = batch.taps[i];
        let d = aspect_correct_uv(0.5 * (center - tap.xy), u.canvas_res.zw);
        let weight = 1.0 - smoothstep(0.36 * batch.settings.z, batch.settings.z, length(d));
        tag = stack_tap(tag, u.sprite.w, tap.z, weight);
    }
    if (tag != e_col_params(e).y) { recipients[id].misc.w = tag; }
}
