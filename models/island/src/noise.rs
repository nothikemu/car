//! Repeatable noise.

fn hash(x: i64, y: i64, seed: u32) -> u32 {
    let mut h = (x as u32).wrapping_mul(0x9E37_79B1) ^ (y as u32).wrapping_mul(0x85EB_CA77) ^ seed.wrapping_mul(0xC2B2_AE3D);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h = h.wrapping_mul(0x297A_2D39);
    h ^ (h >> 15)
}

/// A repeatable value from 0 to 1 for a pair of whole numbers.
pub fn dice(x: i64, y: i64, seed: u32) -> f64 {
    hash(x, y, seed) as f64 / u32::MAX as f64
}

/// Smooth noise from about -1 to 1 with features about one unit across.
pub fn noise(x: f64, y: f64, seed: u32) -> f64 {
    let (ix, iy) = (x.floor(), y.floor());
    let (fx, fy) = (x - ix, y - iy);
    let corner = |dx: i64, dy: i64| {
        let a = hash(ix as i64 + dx, iy as i64 + dy, seed) as f64 * (std::f64::consts::TAU / u32::MAX as f64);
        a.cos() * (fx - dx as f64) + a.sin() * (fy - dy as f64)
    };
    let fade = |t: f64| t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    let (u, v) = (fade(fx), fade(fy));
    let top = corner(0, 0) * (1.0 - u) + corner(1, 0) * u;
    let bottom = corner(0, 1) * (1.0 - u) + corner(1, 1) * u;
    (top * (1.0 - v) + bottom * v) * 1.5
}

/// Several sizes of noise on top of each other, each half as big and `gain` times as strong. From about -1 to 1.
pub fn fractal(x: f64, y: f64, octaves: u32, gain: f64, seed: u32) -> f64 {
    let (mut sum, mut strength, mut total, mut size) = (0.0, 1.0, 0.0, 1.0);
    for o in 0..octaves {
        // Turned a little each time, or the grid would show.
        let (s, c) = (0.6 * o as f64).sin_cos();
        sum += strength * noise((x * c - y * s) * size, (x * s + y * c) * size, seed + o * 101);
        total += strength;
        strength *= gain;
        size *= 2.0;
    }
    sum / total
}

/// Sharp crests and round valleys, 0 to 1.
pub fn ridges(x: f64, y: f64, octaves: u32, seed: u32) -> f64 {
    let (mut sum, mut strength, mut total, mut size, mut crest) = (0.0, 1.0, 0.0, 1.0, 1.0);
    for o in 0..octaves {
        let (s, c) = (0.6 * o as f64).sin_cos();
        let fold = 1.0 - noise((x * c - y * s) * size, (x * s + y * c) * size, seed + o * 101).abs().min(1.0);
        let fold = fold * fold;
        sum += strength * fold * crest;
        crest = (fold * 1.4).min(1.0);
        total += strength;
        strength *= 0.5;
        size *= 2.0;
    }
    sum / total
}
