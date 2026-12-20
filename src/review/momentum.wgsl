    // Track actual displacement before wrapping. Preserve local flow when
    // particles repeatedly double back, with a cap on position correction.
    let strength = u.world.bounds.z;
    let trend = carry[index];
    let blend = 0.13;
    var nextTrend = mix(trend, pos - e_pos(e), blend);
    if (strength > 0.) {
        let axis = select(orientation, safenorm(trend), length(trend) > 0.00002);
        let deficit = max(0., strength * 0.00052 - dot(nextTrend, axis));
        let correction = axis * min(deficit / blend, 0.0012 * strength);
        pos += correction;
        nextTrend += correction * blend;
    }
    carry[index] = nextTrend;
