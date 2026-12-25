//! The plan of the island: its outline, where it is high, and what is flat enough to build on.

use crate::grid::{lerp, smoothstep, Grid};
use crate::noise::{fractal, ridges};

/// Meters from the middle of the map to its edge.
pub const HALF: f64 = 4096.0;

pub const VOLCANO: (f64, f64) = (350.0, -850.0);
const CRATER: f64 = 300.0;

/// Where the airfield lies: its middle, the way its runway points, half its length and half its width.
pub const AIRFIELD: (f64, f64, f64, f64, f64) = (-2420.0, -760.0, 0.42, 860.0, 210.0);
/// The harbor town on the north shore of the bay.
pub const TOWN: (f64, f64, f64, f64) = (820.0, 1390.0, 430.0, 250.0);

/// Roughly how far inside an ellipse a point is, in meters.
fn blob(x: f64, z: f64, (cx, cz, rx, rz, turn): (f64, f64, f64, f64, f64)) -> f64 {
    let (s, c) = turn.sin_cos();
    let (dx, dz) = (x - cx, z - cz);
    let (a, b) = ((dx * c + dz * s) / rx, (-dx * s + dz * c) / rz);
    (1.0 - a.hypot(b)) * rx.min(rz)
}

fn join(a: f64, b: f64, soft: f64) -> f64 {
    let h = (0.5 + 0.5 * (a - b) / soft).clamp(0.0, 1.0);
    lerp(b, a, h) + soft * h * (1.0 - h)
}

/// Above zero on land. Only the sign counts.
pub fn outline(px: f64, pz: f64) -> f64 {
    let (x, z) = (px, pz);
    let (wx, wz) = (x / 1500.0, z / 1500.0);
    // Coves and headlands of every size, finer where the shore is rocky.
    let fine = 95.0 * fractal(x / 330.0, z / 330.0, 4, 0.62, 13);
    let x = x + 330.0 * fractal(wx, wz, 5, 0.55, 11) + fine;
    let z = z + 330.0 * fractal(wx, wz, 5, 0.55, 12) + 95.0 * fractal(x / 330.0, z / 330.0, 4, 0.62, 14);
    let mut land = blob(x, z, (500.0, -650.0, 2700.0, 1900.0, 0.1));
    for part in [
        (-2350.0, -650.0, 1350.0, 1000.0, 0.3),
        (-1750.0, 950.0, 1350.0, 850.0, 0.35),
        (-2950.0, 1900.0, 620.0, 330.0, 0.6),
        (2450.0, 650.0, 1000.0, 1150.0, -0.2),
        (2250.0, 1900.0, 480.0, 700.0, 0.35),
        (-100.0, 900.0, 900.0, 700.0, 0.0),
        (1540.0, 1080.0, 460.0, 420.0, 0.0),
    ] {
        land = join(land, blob(x, z, part), 420.0);
    }
    // The bay, and a cove in the north-west.
    let bay = blob(x, z, (1130.0, 2520.0, 800.0, 850.0, 0.12));
    let cove = blob(x, z, (-1150.0, -2350.0, 700.0, 560.0, 0.4));
    let land = -join(-land, bay, 160.0);
    let land = -join(-land, cove, 220.0);
    // The town stands on firm ground, with a straight quay and deep water in front of it.
    let (tx, tz, rx, rz) = TOWN;
    let quay = (rx + 40.0 - (px - tx).abs()).min(rz - 12.0 - (pz - tz)).min(pz - tz + rz);
    let basin = (rx - 20.0 - (px - tx).abs()).min(pz - tz - rz + 12.0).min(rz + 150.0 - (pz - tz));
    land.max(quay).min(-basin)
}

/// Height the mountains aim for before rain works on them.
fn mountains(x: f64, z: f64) -> f64 {
    let (wx, wz) = (x + 260.0 * fractal(x / 1100.0, z / 1100.0, 4, 0.5, 31), z + 260.0 * fractal(x / 1100.0, z / 1100.0, 4, 0.5, 32));
    let r = (wx - VOLCANO.0).hypot(wz - VOLCANO.1);
    let cone = 900.0 * (-(r / 980.0).powf(1.18)).exp();

    // A broken ridge runs from the volcano to the east cape.
    let ridge = |ax: f64, az: f64, bx: f64, bz: f64| {
        let (ex, ez) = (bx - ax, bz - az);
        let t = (((wx - ax) * ex + (wz - az) * ez) / (ex * ex + ez * ez)).clamp(0.0, 1.0);
        ((wx - ax - ex * t).hypot(wz - az - ez * t), t)
    };
    let (d, t) = ridge(1500.0, -700.0, 2900.0, 350.0);
    let east = lerp(430.0, 340.0, t) * (0.72 + 0.5 * ridges(x / 700.0, z / 700.0, 3, 33)) * (-(d / 430.0).powi(2)).exp();
    let (d, _) = ridge(-1900.0, 700.0, -900.0, 1050.0);
    let west = 250.0 * (0.85 + 0.25 * fractal(x / 600.0, z / 600.0, 3, 0.5, 34)) * (-(d / 520.0).powi(2)).exp();
    let (d, _) = ridge(-1000.0, -1500.0, -200.0, -900.0);
    let north = 190.0 * (-(d / 420.0).powi(2)).exp();
    cone + east + west + north
}

/// Ways through the mountains that old rivers left behind: x, z and height, and how wide they are.
const VALLEYS: [(&[(f64, f64, f64)], f64); 2] = [
    // Behind the western hills, from the town to the airfield.
    (&[(330.0, 1420.0, 16.0), (-150.0, 1080.0, 42.0), (-620.0, 560.0, 74.0), (-1180.0, 60.0, 68.0), (-1700.0, -420.0, 34.0), (-1950.0, -1000.0, 20.0)], 520.0),
    // Over the saddle between the volcano and the eastern ridge.
    (&[(960.0, 960.0, 70.0), (1250.0, 420.0, 190.0), (1560.0, -120.0, 300.0), (1690.0, -640.0, 345.0), (1920.0, -1130.0, 235.0), (2180.0, -1600.0, 70.0)], 460.0),
];

pub fn valleys(h: f64, x: f64, z: f64) -> f64 {
    let (x, z) = (x + 110.0 * fractal(x / 500.0, z / 500.0, 3, 0.5, 35), z + 110.0 * fractal(x / 500.0, z / 500.0, 3, 0.5, 36));
    let mut out = h;
    for (line, wide) in VALLEYS {
        let mut best = (f64::MAX, 0.0);
        for w in line.windows(2) {
            let ((ax, az, ah), (bx, bz, bh)) = (w[0], w[1]);
            let (ex, ez) = (bx - ax, bz - az);
            let t = (((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez)).clamp(0.0, 1.0);
            let d = (x - ax - ex * t).hypot(z - az - ez * t);
            if d < best.0 {
                best = (d, lerp(ah, bh, t));
            }
        }
        let floor = best.1 + 40.0 * (best.0 / wide).powi(2) + 16.0 * fractal(x / 230.0, z / 230.0, 4, 0.55, 37);
        out = lerp(out, out.min(floor), smoothstep(wide, wide * 0.3, best.0));
    }
    out
}

/// What the land aims for, given the distance to the shore.
pub fn target(x: f64, z: f64, shore: f64) -> f64 {
    let plain = 2.5 + 26.0 * (1.0 - (-shore / 420.0).exp()) + 9.0 * smoothstep(60.0, 500.0, shore) * fractal(x / 420.0, z / 420.0, 4, 0.5, 41);
    let reach = lerp(760.0, 260.0, steep_shore(x, z));
    plain + mountains(x, z) * smoothstep(-0.12 * reach, reach, shore)
}

/// The least height behind a rocky shore: cliffs of 25 to 70 meters.
pub fn cliff(x: f64, z: f64, shore: f64) -> f64 {
    let rocky = smoothstep(0.15, 0.6, steep_shore(x, z));
    rocky * 52.0 * (1.0 - (-shore / 34.0).exp()) * (0.95 + 0.75 * fractal(x / 420.0, z / 420.0, 3, 0.5, 43))
}

/// Where mountains meet the sea in cliffs instead of beaches, 0 to 1.
pub fn steep_shore(x: f64, z: f64) -> f64 {
    let north = smoothstep(-1500.0, -2000.0, z) * smoothstep(-700.0, 0.0, x);
    let east = smoothstep(2300.0, 2800.0, x) * smoothstep(1300.0, 700.0, z);
    let cape = smoothstep(-2700.0, -3000.0, x) * smoothstep(1500.0, 1700.0, z);
    (north.max(east).max(cape * 0.8) * (0.75 + 0.5 * fractal(x / 700.0, z / 700.0, 3, 0.5, 42))).clamp(0.0, 1.0)
}

/// Puts the crater into the top of the volcano: a rim, steep walls and a floor.
pub fn crater(h: f64, x: f64, z: f64) -> f64 {
    let (dx, dz) = (x - VOLCANO.0, z - VOLCANO.1);
    let r = dx.hypot(dz) * (1.0 + 0.13 * fractal(x / 260.0, z / 260.0, 3, 0.5, 51));
    let rim = 745.0 + 26.0 * fractal(x / 300.0, z / 300.0, 3, 0.5, 52);
    let bowl = rim - 128.0 * smoothstep(CRATER, CRATER * 0.42, r);
    let top = smoothstep(CRATER * 1.55, CRATER * 1.02, r);
    if r < CRATER { bowl } else { lerp(h, rim.max(h.min(rim + 12.0)), top) }
}

/// Levels the ground for the runway and the town.
pub fn level(h: f64, x: f64, z: f64) -> f64 {
    let (ax, az, turn, long, wide) = AIRFIELD;
    let (s, c) = turn.sin_cos();
    let (a, b) = ((x - ax) * c + (z - az) * s, -(x - ax) * s + (z - az) * c);
    let out = ((a.abs() - long).max(0.0)).hypot((b.abs() - wide).max(0.0));
    let h = lerp(17.0, h, smoothstep(0.0, 320.0, out));

    let (tx, tz, rx, rz) = TOWN;
    let out = ((x - tx).abs() - rx).max(0.0).hypot(((z - tz).abs() - rz).max(0.0));
    // The town rises from the quay toward the hills behind it.
    let street = 3.4 + 0.034 * (tz + rz - 20.0 - z).max(0.0);
    lerp(street, h, smoothstep(0.0, 260.0, out))
}

/// The sea floor: shallow off beaches, deep off cliffs. `rocky` is a softened map of where the cliffs are.
pub fn floor(x: f64, z: f64, shore: f64, rocky: f64) -> f64 {
    let out = -shore;
    let steep = lerp(0.035, 0.22, rocky);
    let waves = 0.4 * (1.0 + fractal(x / 60.0, z / 60.0, 3, 0.5, 61)) * smoothstep(0.0, 40.0, out) * smoothstep(500.0, 300.0, out);
    -(out * steep).min(6.0 + out * 0.05) - waves
}

pub fn detail(h: &Grid) -> Grid {
    let slope = h.blur(12.0).slope();
    let n = h.n;
    h.map(|v, x, z| {
        if v < 1.0 {
            return v;
        }
        let k = ((z / h.cell) as isize + (n / 2) as isize) as usize * n + ((x / h.cell) as isize + (n / 2) as isize) as usize;
        let s = slope.v[k] as f64;
        let rock = smoothstep(0.55, 1.0, s);
        let soil = 0.55 * fractal(x / 38.0, z / 38.0, 3, 0.5, 71) + 1.2 * fractal(x / 120.0, z / 120.0, 2, 0.5, 72) * smoothstep(0.05, 0.3, s);
        let crags = 9.0 * (ridges(x / 85.0, z / 85.0, 4, 73) - 0.45);
        v + (soil + crags * rock) * smoothstep(1.0, 12.0, v)
    })
}
