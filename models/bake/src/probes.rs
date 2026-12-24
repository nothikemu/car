//! Light for things that move, and a picture of the cabin for shiny surfaces to reflect.

use crate::light::{bases, sparkle, sparks, Light, Response, World, DRIVER, SHELL};
use crate::math::*;
use crate::mesh::Model;

/// Boxes of points between which the game blends. Four 8-bit values each in four layers, see `pack`.
pub struct Grid {
    pub min: V3,
    pub step: V3,
    pub size: [usize; 3],
    pub points: Vec<Probe>,
}

#[derive(Clone, Copy, Default)]
pub struct Probe {
    /// Average light in all directions, by color, and which way it mostly comes from (at most length 1).
    pub sky: V3,
    pub sky_from: V3,
    pub bounce: V3,
    pub bounce_from: V3,
    pub glow: V3,
    /// Inside something solid.
    pub buried: bool,
}

const GRID_MIN: V3 = [-0.80, 0.54, -0.36];
const GRID_MAX: V3 = [0.32, 1.20, 0.56];
const GRID_SIZE: [usize; 3] = [24, 15, 20];

/// Brightness, response and glow of whatever a ray from `start` runs into. `None` means it leaves through a window.
fn look(model: &Model, world: &World, light: &Light, bases: &[usize], start: V3, w: V3) -> Option<(Response, V3, bool, f32)> {
    let hit = world.bvh.trace(start, w, 20.0)?;
    let target = world.targets[hit.triangle as usize];
    let dark = ([[0.0; 4]; 3], [0.0; 3], hit.back, hit.distance);
    if hit.back || target.part == SHELL {
        return Some(dark);
    }
    if target.part == DRIVER {
        return Some(dark);
    }
    let part = &model.parts[target.part as usize];
    let corners = part.triangles[target.triangle as usize].map(|v| v as usize + bases[target.part as usize]);
    let shares = [1.0 - hit.u - hit.v, hit.u, hit.v];
    let mut out: Response = [[0.0; 4]; 3];
    let mut glow = [0.0; 3];
    for (corner, p) in corners.iter().zip(shares) {
        for c in 0..3 {
            for a in 0..4 {
                out[c][a] += part.albedo[c] * p * light.total[*corner][c][a];
            }
            glow[c] += luminance(part.albedo) * p * light.glow[*corner][c];
        }
    }
    Some((out, glow, false, hit.distance))
}

pub fn grid(model: &Model, world: &World, light: &Light, rays: usize) -> Grid {
    let bases = bases(model);
    let directions = sphere(rays);
    let lamps = sparks(model);
    let step: V3 = std::array::from_fn(|k| (GRID_MAX[k] - GRID_MIN[k]) / (GRID_SIZE[k] - 1) as f32);
    let [nx, ny, nz] = GRID_SIZE;
    let mut points = vec![Probe::default(); nx * ny * nz];
    parallel(&mut points, 64, |n| {
        let cell = [n % nx, n / nx % ny, n / nx / ny];
        let at: V3 = std::array::from_fn(|k| GRID_MIN[k] + step[k] * cell[k] as f32);
        let mut p = Probe::default();
        let mut buried = 0;
        p.glow = sparkle(world, &lamps, at, None, 1);
        let share = 1.0 / rays as f32;
        for w in &directions {
            match look(model, world, light, &bases, at, *w) {
                None => {
                    p.sky = add(p.sky, [share; 3]);
                    p.sky_from = add(p.sky_from, scale(*w, share));
                }
                Some((seen, glow, back, _)) => {
                    buried += back as usize;
                    let flat = [seen[0][0], seen[1][0], seen[2][0]];
                    p.sky = add(p.sky, scale(flat, share));
                    p.sky_from = add(p.sky_from, scale(*w, share * luminance(flat)));
                    p.bounce = add(p.bounce, scale(flat, share));
                    p.bounce_from = add(p.bounce_from, scale(*w, share * luminance(flat)));
                    p.glow = add(p.glow, scale(glow, share));
                }
            }
        }
        p.sky_from = scale(p.sky_from, 1.0 / luminance(p.sky).max(1e-5));
        p.bounce_from = scale(p.bounce_from, 1.0 / luminance(p.bounce).max(1e-5));
        p.buried = buried * 5 > rays;
        p
    });
    // Points inside solid parts borrow from their neighbors, or their darkness would bleed out.
    for _ in 0..8 {
        let before = points.clone();
        for n in 0..points.len() {
            if !before[n].buried {
                continue;
            }
            let cell = [n % nx, n / nx % ny, n / nx / ny];
            let (mut sum, mut count) = (Probe::default(), 0.0);
            for k in 0..3 {
                for d in [-1i32, 1] {
                    let mut c = cell.map(|x| x as i32);
                    c[k] += d;
                    if c[k] < 0 || c[k] >= GRID_SIZE[k] as i32 {
                        continue;
                    }
                    let q = &before[c[0] as usize + nx * (c[1] as usize + ny * c[2] as usize)];
                    if !q.buried {
                        count += 1.0;
                        for (a, b) in [(&mut sum.sky, q.sky), (&mut sum.sky_from, q.sky_from), (&mut sum.bounce, q.bounce), (&mut sum.bounce_from, q.bounce_from), (&mut sum.glow, q.glow)] {
                            *a = add(*a, b);
                        }
                    }
                }
            }
            if count > 0.0 {
                let f = 1.0 / count;
                points[n] = Probe { sky: scale(sum.sky, f), sky_from: scale(sum.sky_from, f), bounce: scale(sum.bounce, f), bounce_from: scale(sum.bounce_from, f), glow: scale(sum.glow, f), buried: false };
            }
        }
    }
    Grid { min: GRID_MIN, step, size: GRID_SIZE, points }
}

/// The cabin all around one point: color of what is there per unit of sky light, or 1 in the last channel for a window.
/// Rows of height `PANORAMA.1` follow each other, each blurred for a rougher surface.
pub const PANORAMA: (usize, usize) = (256, 128);
pub const ROUGHNESS: [f32; 5] = [0.0, 0.22, 0.42, 0.66, 1.0];
pub const PANORAMA_AT: V3 = [-0.14, 0.99, 0.14];

pub fn facing(x: f32, y: f32) -> V3 {
    let around = (x / PANORAMA.0 as f32) * std::f32::consts::TAU;
    let down = (y / PANORAMA.1 as f32) * std::f32::consts::PI;
    [around.sin() * down.sin(), down.cos(), -around.cos() * down.sin()]
}

pub fn panorama(model: &Model, world: &World, light: &Light) -> Vec<[f32; 4]> {
    let bases = bases(model);
    let (w, h) = PANORAMA;
    let mut sharp = vec![[0f32; 4]; w * h];
    parallel(&mut sharp, 256, |n| {
        let (x, y) = ((n % w) as f32, (n / w) as f32);
        let mut sum = [0f32; 4];
        for (dx, dy) in [(0.125, 0.375), (0.375, 0.875), (0.625, 0.125), (0.875, 0.625)] {
            match look(model, world, light, &bases, PANORAMA_AT, facing(x + dx, y + dy)) {
                None => sum[3] += 0.25,
                Some((seen, _, _, _)) => {
                    for c in 0..3 {
                        sum[c] += 0.25 * seen[c][0];
                    }
                }
            }
        }
        sum
    });
    let read = |d: V3| {
        let y = (d[1].clamp(-1.0, 1.0).acos() / std::f32::consts::PI * h as f32) as usize;
        let around = d[0].atan2(-d[2]).rem_euclid(std::f32::consts::TAU);
        let x = (around / std::f32::consts::TAU * w as f32) as usize;
        sharp[y.min(h - 1) * w + x.min(w - 1)]
    };
    let mut all = sharp.clone();
    const SAMPLES: usize = 192;
    for roughness in &ROUGHNESS[1..] {
        let alpha = roughness * roughness;
        let mut level = vec![[0f32; 4]; w * h];
        parallel(&mut level, 256, |n| {
            let r = facing((n % w) as f32 + 0.5, (n / w) as f32 + 0.5);
            let side = unit(if r[1].abs() < 0.9 { cross([0.0, 1.0, 0.0], r) } else { cross([1.0, 0.0, 0.0], r) });
            let up = cross(r, side);
            let (mut sum, mut weight) = ([0f32; 4], 0.0);
            for i in 0..SAMPLES {
                let e = (i as f32 + 0.5) / SAMPLES as f32;
                let a = i as f32 * 2.399963;
                // A microfacet normal, then the direction it mirrors.
                let cos = ((1.0 - e) / (1.0 + (alpha * alpha - 1.0) * e)).sqrt();
                let sin = (1.0 - cos * cos).sqrt();
                let m = add(add(scale(side, a.cos() * sin), scale(up, a.sin() * sin)), scale(r, cos));
                let d = sub(scale(m, 2.0 * dot(m, r)), r);
                let k = dot(d, r);
                if k > 0.0 {
                    let seen = read(d);
                    for c in 0..4 {
                        sum[c] += k * seen[c];
                    }
                    weight += k;
                }
            }
            sum.map(|x| x / weight)
        });
        all.extend(level);
    }
    all
}
