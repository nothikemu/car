//! What grows where.

use crate::grid::{smoothstep, Grid};
use crate::noise::{dice, fractal};
use crate::places::Place;
use crate::shape::{AIRFIELD, TOWN, VOLCANO};

pub struct Cover {
    /// Trees, 0 to 1.
    pub woods: Grid,
    /// From dry and golden, 0, to wet and green, 1.
    pub lush: Grid,
    /// Fields: 0 for none, otherwise the crop in the lower three bits and the way of its rows in the upper five.
    pub fields: Vec<u8>,
}

/// Fields are cells around scattered points of a turned grid, this many meters apart.
const FIELD: f64 = 118.0;

fn field(x: f64, z: f64, fits: &impl Fn(f64, f64) -> bool) -> u8 {
    let (s, c) = 0.35f64.sin_cos();
    let (u, v) = ((x * c + z * s) / FIELD, (-x * s + z * c) / FIELD);
    let mut best = (f64::MAX, 0i64, 0i64, 0.0, 0.0);
    for j in -1..=1 {
        for i in -1..=1 {
            let (a, b) = (u.floor() as i64 + i, v.floor() as i64 + j);
            let (pu, pv) = (a as f64 + 0.15 + 0.7 * dice(a, b, 501), b as f64 + 0.15 + 0.7 * dice(a, b, 502));
            // Cells with straight sides, longer than wide.
            let d = (pu - u).abs().max((pv - v).abs() * 1.25) + 0.25 * ((pu - u).abs() + (pv - v).abs());
            if d < best.0 {
                best = (d, a, b, pu, pv);
            }
        }
    }
    let (_, a, b, pu, pv) = best;
    let (mx, mz) = ((pu * c - pv * s) * FIELD, (pu * s + pv * c) * FIELD);
    if !fits(mx, mz) || dice(a, b, 503) < 0.12 {
        return 0;
    }
    let crop = 1 + (dice(a, b, 504) * 6.0) as u8;
    let way = (dice(a, b, 505) * 4.0) as u8 * 8 + (dice(a, b, 506) * 3.0) as u8;
    crop | (way << 3)
}

pub fn cover(land: &Grid, places: &[Place]) -> Cover {
    let slope = land.blur(14.0).slope();
    let hollow = {
        let (near, far) = (land.blur(24.0), land.blur(150.0));
        Grid { v: near.v.iter().zip(&far.v).map(|(a, b)| b - a).collect(), ..near }
    };
    let in_town = |x: f64, z: f64, out: f64| (x - TOWN.0).abs() < TOWN.2 + out && z > TOWN.1 - 90.0 - out;
    let (ax, az, turn, long, wide) = AIRFIELD;
    let (ts, tc) = turn.sin_cos();
    let on_field = |x: f64, z: f64, out: f64| {
        let (a, b) = ((x - ax) * tc + (z - az) * ts, -(x - ax) * ts + (z - az) * tc);
        a.abs() < long + 60.0 + out && b.abs() < wide * 0.75 + out
    };

    let farmland = |x: f64, z: f64| {
        let h = land.sample(x, z);
        let zone = fractal(x / 900.0, z / 900.0, 3, 0.5, 511)
            + 0.9 * smoothstep(700.0, 250.0, (x + 900.0).hypot(z - 250.0) * 0.6)
            + 1.1 * smoothstep(900.0, 300.0, (x - 2350.0).hypot(z - 1500.0))
            + 0.5 * smoothstep(800.0, 300.0, (x + 2500.0).hypot(z - 300.0));
        h > 9.0 && h < 190.0 && slope.sample(x, z) < 0.2 && zone > 0.25 && !in_town(x, z, 90.0) && !on_field(x, z, 50.0)
    };
    let fields = Grid::from(2048, 4.0, |x, z| field(x, z, &farmland) as f64);

    let woods = Grid::from(1024, 8.0, |x, z| {
        let h = land.sample(x, z);
        if h < 3.0 {
            return 0.0;
        }
        let s = slope.sample(x, z);
        let wet = (hollow.sample(x, z) / 22.0).clamp(-1.0, 1.2);
        let north = smoothstep(900.0, -1700.0, z);
        let patches = fractal(x / 620.0, z / 620.0, 5, 0.55, 521);
        let mut v = smoothstep(-0.12, 0.32, patches + 0.35 * wet + 0.42 * north - 0.12 + 0.25 * smoothstep(0.12, 0.45, s));
        // Bare lava near the top, bare rock on walls, salt wind at the shore.
        let tree_line = 560.0 + 90.0 * fractal(x / 300.0, z / 300.0, 3, 0.5, 522);
        v *= smoothstep(tree_line, tree_line - 130.0, h) * smoothstep(1.15, 0.75, s) * smoothstep(3.0, 9.0, h);
        v *= 1.0 - 0.85 * smoothstep(950.0, 500.0, (x - VOLCANO.0).hypot(z - VOLCANO.1)) * smoothstep(350.0, 560.0, h);
        if fields.v[((z / 4.0) as isize + 1024).clamp(0, 2047) as usize * 2048 + ((x / 4.0) as isize + 1024).clamp(0, 2047) as usize] > 0.0 || in_town(x, z, 30.0) || on_field(x, z, 25.0) {
            v = 0.0;
        }
        v
    });
    let lush = Grid::from(1024, 8.0, |x, z| {
        let h = land.sample(x, z);
        let wet = (hollow.sample(x, z) / 20.0).clamp(-1.0, 1.0);
        let north = smoothstep(1500.0, -1500.0, z);
        (0.2 + 0.5 * north + 0.28 * wet + 0.4 * fractal(x / 800.0, z / 800.0, 4, 0.5, 531) + 0.25 * smoothstep(60.0, 260.0, h) - 0.5 * smoothstep(430.0, 640.0, h)).clamp(0.0, 1.0)
    });
    let _ = places;
    Cover { woods, lush, fields: fields.v.iter().map(|v| *v as u8).collect() }
}
