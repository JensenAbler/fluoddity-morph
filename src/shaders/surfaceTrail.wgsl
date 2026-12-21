// Sample a tangent vector and express it in the receiving particle's or
// diffusion cell's frame. The chart folds each outer edge back onto itself
// with the other coordinate reversed. All four corners meet at the south pole.
fn sphere_trail_at(receiver: vec3f, point: vec3f, res: vec2f) -> vec2f {
    let uv = sphere_uv(point);
    let border = min(uv, 1.0 - uv) * res;
    if (all(border >= vec2f(0.5)) && any(border > vec2f(3.0))) {
        let v = textureSampleLevel(canvas_texture, canvas_sampler, uv, 0.0).xy;
        return sphere_transport(point, receiver, v);
    }
    // Resolve the footprint explicitly across cuts and very near the pole.
    let cell = uv * res - 0.5;
    var result = vec2f(0.0);
    for (var j = 0u; j < 4u; j++) {
        let corner = vec2f(f32(j & 1u), f32(j >> 1u));
        var q = (floor(cell) + corner + 0.5) / res;
        if (q.x < 0.0 || q.x > 1.0) { q = vec2f(2.0 * round(q.x), 1.0) - q; }
        if (q.y < 0.0 || q.y > 1.0) { q = vec2f(1.0, 2.0 * round(q.y)) - q; }
        let weight = 1.0 - abs(fract(cell) - corner);
        let v = textureLoad(canvas_texture, vec2i(q * res), 0).xy;
        result += sphere_transport(sphere_decode(q), receiver, v) * weight.x * weight.y;
    }
    return result;
}
