#include "tapMutation.wgsl"

// Shared by the update and the picker. Only affected particles read an
// extra coefficient, from a small bank shared across all native cohorts.
fn read_center(slot: i32, i: i32) -> FourierCenter {
    return configs[slot].rule.centers[i];
}
fn live_tap(e: Entity, base: i32) -> f32 {
    let tag = e_col_params(e).y;
    if (!CONFIG_PER_COHORT || tag < TAP_MARK || i32(arrayLength(&configs)) <= base) { return 0.0; }
    return tap_strength(tag, configs[0].misc4.z);
}
fn tap_center(slot: i32, i: i32, tap: vec2f) -> FourierCenter {
    let c = read_center(slot, i);
    if (tap.y <= 0.0) { return c; }
    let delta = read_center(i32(tap.x), i);
    let amount = 1.28 * tap.y;
    return FourierCenter(c.frequency * (1.0 + amount * delta.frequency),
                         c.amplitude + amount * delta.amplitude);
}
fn tap_params(e: Entity, base: i32, strength: f32) -> vec2f {
    return vec2f(f32(base) + f32(tap_direction(e_col_params(e).y)), strength);
}
