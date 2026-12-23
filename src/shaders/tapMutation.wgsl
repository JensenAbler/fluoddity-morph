// A positive integer carried in the existing cohort lane. All values
// fit exactly in f32. 9 clock bits, 5 direction bits, 9 dose bits.
// No particle-sized side buffer, CPU readback or tap-slot eviction.
const TAP_MARK: f32 = 65536.0;
fn tap_direction(tag: f32) -> u32 {
    return (u32(max(0.0, tag - TAP_MARK)) >> 9u) & 31u;
}
fn tap_identity(tag: f32) -> f32 {
    if (tag < TAP_MARK) { return tag; }
    return TAP_MARK + f32(tap_direction(tag));
}
fn tap_strength(tag: f32, clock: f32) -> f32 {
    if (tag < TAP_MARK || clock < 1.0) { return 0.0; }
    let bits = u32(tag - TAP_MARK);
    let elapsed = (u32(clock - 1.0) + 512u - (bits >> 14u)) & 511u;
    // Hold through the first half of a crossing, then ease into the
    // destination. Stationary creatures have no elapsed crossing.
    return (f32(bits & 511u) / 511.0) * (1.0 - smoothstep(128.0, 256.0, f32(elapsed)));
}
fn stack_tap(tag: f32, clock: f32, direction: f32, weight: f32) -> f32 {
    let old = tap_strength(tag, clock);
    // One direct hit gives 0.32. Later hits keep the same variation
    // and add a quarter of the remaining range, up to scale 1.28.
    let add = 0.25 * weight;
    if (add < 0.5 / 511.0 || clock < 1.0) { return tag; }
    let dose = min(511.0, max(floor(old * 511.0) + 1.0, round(511.0 * (old + (1.0 - old) * add))));
    let seed = select(direction, f32(tap_direction(tag)), old > 0.0);
    return TAP_MARK + (clock - 1.0) * 16384.0 + seed * 512.0 + dose;
}
