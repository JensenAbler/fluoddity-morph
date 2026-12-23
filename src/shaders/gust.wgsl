// Both the velocity impulse and image distortion use the distance
// from the finger in aspect-corrected screen units. Light travels on.
fn gust_envelope(r: f32) -> f32 {
    return 1.0 - smoothstep(0.15, 0.35, r);
}
