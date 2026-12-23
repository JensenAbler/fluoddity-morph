// Only a tap dispatches this pass, once before the next physics step.
// Use the same projection as the current view, including both sides of a
// translucent surface. No CPU readback and no velocity impulse.
struct TapBatch {
    settings: vec4f, // count, show depth dots, radius, reserved
    taps: array<vec4f, 8>, // xy screen NDC, z generation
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

@compute @workgroup_size(128)
fn tap_cohorts(@builtin(global_invocation_id) gid: vec3u) {
    let id = gid.x;
    if (id >= arrayLength(&recipients)) { return; }
    let e = recipients[id];
    if (e_is_dead(e) || e_size(e) <= 0.0) { return; }
    let center = projected_center(e, id);
    if (any(abs(center) > vec2f(1.0))) { return; }
    // Newest wins if two circles overlap within one displayed frame.
    for (var i = i32(batch.settings.x) - 1; i >= 0; i--) {
        let tap = batch.taps[i];
        let d = aspect_correct_uv(0.5 * (center - tap.xy), u.canvas_res.zw);
        if (dot(d, d) <= batch.settings.z * batch.settings.z) {
            recipients[id].misc.w = tap.z;
            return;
        }
    }
}
