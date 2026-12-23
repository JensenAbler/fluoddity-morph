// The live cohort count can change on every path frame. Address a tap
// relative to that count, and check its generation before reusing a slot.
fn tapped_slot(e: Entity, ordinary: i32, base: i32, count: i32, index: u32) -> i32 {
    let tag = e_col_params(e).y;
    if (tag >= 65536.0 && count > base) {
        let candidate = base + i32(tag) % (count - base);
        let stamp = configs[candidate].misc4.zw;
        if (stamp.x == tag && (stamp.y >= 1.0 || hash(vec2f(f32(index), tag)) < stamp.y)) {
            return candidate;
        }
    }
    return ordinary;
}
