//! Roads: finding a way over the land, smoothing it into something nice to drive, and cutting the land to fit.

use crate::grid::{lerp, smoothstep, Grid};
use rayon::prelude::*;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

pub const STEP: f64 = 4.0;
const G: f64 = 9.81;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Highway,
    Coast,
    Pass,
    Lane,
    Street,
    Dirt,
    Runway,
}

/// How a kind of road is built. Lengths in meters.
pub struct Build {
    /// Half the width of the pavement, and of the flat strip beside it.
    pub half: f64,
    pub bench: f64,
    /// Tightest bend and steepest climb that the route is planned for.
    pub radius: f64,
    pub grade: f64,
    /// How far smoothing reaches along the road, on the map and in height.
    pub smooth: f64,
    pub even: f64,
    /// Speed that the banking suits, in m/s, and its limit.
    pub speed: f64,
    pub bank: f64,
}

impl Kind {
    pub fn build(self) -> Build {
        let b = |half, bench, radius, grade, smooth, even, speed, bank| Build { half, bench, radius, grade, smooth, even, speed, bank };
        match self {
            Kind::Highway => b(8.4, 1.8, 170.0, 0.06, 46.0, 70.0, 50.0, 0.06),
            Kind::Coast => b(4.9, 1.4, 42.0, 0.075, 24.0, 38.0, 30.0, 0.065),
            Kind::Pass => b(3.9, 0.9, 15.0, 0.1, 13.0, 22.0, 20.0, 0.07),
            Kind::Lane => b(3.2, 0.8, 13.0, 0.125, 11.0, 18.0, 16.0, 0.05),
            Kind::Street => b(4.6, 2.6, 12.0, 0.09, 8.0, 26.0, 1.0, 0.0),
            Kind::Dirt => b(3.1, 0.7, 14.0, 0.15, 12.0, 11.0, 17.0, 0.06),
            Kind::Runway => b(22.0, 6.0, 9999.0, 0.02, 1.0, 200.0, 1.0, 0.0),
        }
    }
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Point {
    pub x: f64,
    pub z: f64,
    pub y: f64,
    /// Rise per meter to the right.
    pub bank: f64,
    /// Unit vector ahead.
    pub ax: f64,
    pub az: f64,
    /// Left positive, 1/m.
    pub bend: f64,
    pub bridge: bool,
    /// How steeply the ground is cut going up from the road and filled going down from it: left, right.
    pub cut: [f64; 2],
    pub fill: [f64; 2],
    /// Half the width of the pavement, and of pavement and flat strip together.
    pub half: f64,
    pub flat: f64,
}

/// One end of a road, where it joins another.
#[derive(Clone, Copy, Debug)]
pub struct Joint {
    pub road: usize,
    /// Distance along that road, and the side it is joined from: 1 right, -1 left, 0 where one just goes on as the other.
    pub s: f64,
    pub side: f64,
}

pub struct Road {
    pub name: String,
    pub kind: Kind,
    pub closed: bool,
    pub p: Vec<Point>,
    pub start: Option<Joint>,
    pub end: Option<Joint>,
}

impl Road {
    pub fn length(&self) -> f64 {
        (self.p.len() - if self.closed { 0 } else { 1 }) as f64 * STEP
    }

    pub fn nearest(&self, x: f64, z: f64) -> usize {
        (0..self.p.len()).min_by(|a, b| (self.p[*a].x - x).hypot(self.p[*a].z - z).total_cmp(&(self.p[*b].x - x).hypot(self.p[*b].z - z))).unwrap()
    }
}

/// Every step the path finder can take, in squares of its grid.
fn moves() -> Vec<(isize, isize)> {
    fn gcd(a: isize, b: isize) -> isize {
        if b == 0 { a.abs() } else { gcd(b, a % b) }
    }
    let mut m: Vec<(isize, isize)> = (-4..=4).flat_map(|a| (-4..=4).map(move |b| (a, b))).filter(|(a, b)| gcd(*a, *b) == 1).collect();
    m.sort_by(|a, b| (a.1 as f64).atan2(a.0 as f64).total_cmp(&(b.1 as f64).atan2(b.0 as f64)));
    m
}

pub struct Router<'a> {
    /// The land, softened and with points further apart.
    ground: Grid,
    shore: &'a Grid,
    /// Extra cost near things that are already built.
    pub busy: Grid,
    moves: Vec<(isize, isize)>,
}

#[derive(PartialEq)]
struct Open(f32, u32, f32);
impl Eq for Open {}
impl Ord for Open {
    fn cmp(&self, o: &Self) -> Ordering {
        o.0.total_cmp(&self.0).then(o.1.cmp(&self.1))
    }
}
impl PartialOrd for Open {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

/// A wish of the route besides being short and gentle.
#[derive(Clone, Copy)]
pub struct Taste {
    pub kind: Kind,
    /// Stay about this far from the water, if it matters.
    pub shore: Option<f64>,
}

impl<'a> Router<'a> {
    pub fn new(land: &Grid, shore: &'a Grid) -> Self {
        let soft = land.blur(9.0);
        let n = land.n / 4;
        let cell = land.cell * 4.0;
        Router { ground: Grid::from(n, cell, |x, z| soft.sample(x, z)), shore, busy: Grid::new(n, cell), moves: moves() }
    }

    /// Keeps roads away from a spot.
    pub fn avoid(&mut self, x: f64, z: f64, half: f64, strength: f64) {
        let n = self.busy.n as isize;
        let r = ((half + 40.0) / self.busy.cell).ceil() as isize;
        let (ci, cj) = ((x / self.busy.cell).round() as isize + n / 2, (z / self.busy.cell).round() as isize + n / 2);
        for j in (cj - r).max(0)..=(cj + r).min(n - 1) {
            for i in (ci - r).max(0)..=(ci + r).min(n - 1) {
                let d = (self.busy.x(i as usize) - x).hypot(self.busy.x(j as usize) - z) - half;
                let v = &mut self.busy.v[(j * n + i) as usize];
                *v = v.max((strength * smoothstep(40.0, 0.0, d)) as f32);
            }
        }
    }

    /// Marks what is built, so that later roads keep away from it.
    pub fn occupy(&mut self, line: &[Point], half: f64) {
        let n = self.busy.n;
        for p in line {
            let r = ((half + 46.0) / self.busy.cell).ceil() as isize;
            let (ci, cj) = ((p.x / self.busy.cell).round() as isize + n as isize / 2, (p.z / self.busy.cell).round() as isize + n as isize / 2);
            for j in cj - r..=cj + r {
                for i in ci - r..=ci + r {
                    if i < 0 || j < 0 || i >= n as isize || j >= n as isize {
                        continue;
                    }
                    let d = (self.busy.x(i as usize) - p.x).hypot(self.busy.x(j as usize) - p.z) - half;
                    let v = &mut self.busy.v[j as usize * n + i as usize];
                    *v = v.max(smoothstep(46.0, 8.0, d) as f32);
                }
            }
        }
    }

    /// What a meter of road costs along one step, before the cost of turning.
    #[allow(clippy::too_many_arguments)]
    fn price(&self, i: usize, j: usize, h0: f64, h1: f64, (vx, vz, l): (f64, f64, f64), build: &Build, taste: &Taste, from: (f64, f64), to: (f64, f64)) -> f64 {
        let g = (h1 - h0).abs() / l / build.grade;
        let mut price = 1.0 + if g < 1.0 { 0.9 * g * g } else { 0.9 + 9.0 * (g - 1.0) + 30.0 * (g - 1.35).max(0.0) };
        let (x0, z0) = (self.ground.x(i), self.ground.x(j));
        for t in [0.33, 0.67, 1.0] {
            let (x, z) = (x0 + vx * l * t, z0 + vz * l * t);
            let off = self.ground.sample(x, z) - lerp(h0, h1, t);
            price += off * off * 0.012;
            // A slope across the road means a high wall on one side and a drop on the other.
            let e = 12.0;
            let across = (self.ground.sample(x - vz * e, z + vx * e) - self.ground.sample(x + vz * e, z - vx * e)) / (2.0 * e);
            price += 0.9 * across * across;
            let shore = self.shore.sample(x, z);
            price += 60.0 * smoothstep(build.half + 16.0, build.half + 2.0, shore);
            if let Some(wish) = taste.shore {
                price += 0.55 * ((shore - wish).abs() / 220.0).min(3.0);
            }
            let near = (x - from.0).hypot(z - from.1).min((x - to.0).hypot(z - to.1));
            price += 9.0 * self.busy.sample(x, z) * smoothstep(50.0, 110.0, near);
        }
        price
    }

    /// The best way from a spot, leaving in a direction, to within `close` meters of another, arriving in a direction
    /// if one is given.
    pub fn find(&self, from: (f64, f64), leave: Option<(f64, f64)>, to: (f64, f64), arrive: Option<(f64, f64)>, close: f64, taste: Taste) -> Vec<(f64, f64)> {
        let (n, cell, ways) = (self.ground.n, self.ground.cell, self.moves.len());
        let build = taste.kind.build();
        let square = |v: f64| ((v / cell).round() as isize + n as isize / 2).clamp(2, n as isize - 3) as usize;
        let start = square(from.1) * n + square(from.0);
        let goal = (square(to.0), square(to.1));
        let mut cost = vec![f32::INFINITY; n * n * ways];
        let mut back = vec![u32::MAX; n * n * ways];
        let mut heap = BinaryHeap::new();
        let unit = |d: usize| {
            let (a, b) = self.moves[d];
            let l = (a as f64).hypot(b as f64);
            (a as f64 / l, b as f64 / l, l * cell)
        };
        // A little too eager on purpose: it finds nearly the same way in a fraction of the time.
        let guess = |i: usize, j: usize| ((i as f64 - goal.0 as f64).hypot(j as f64 - goal.1 as f64) * cell * 1.15) as f32;
        let mut prices = vec![f32::NAN; n * n * ways];
        for d in 0..ways {
            let (ux, uz, _) = unit(d);
            if leave.is_none_or(|(lx, lz)| ux * lx + uz * lz > 0.94) {
                let k = start * ways + d;
                cost[k] = 0.0;
                heap.push(Open(guess(start % n, start / n), k as u32, 0.0));
            }
        }

        let mut found = None;
        while let Some(Open(_, k, c)) = heap.pop() {
            let k = k as usize;
            if c > cost[k] {
                continue;
            }
            let (cellk, d0) = (k / ways, k % ways);
            let (i, j) = (cellk % n, cellk / n);
            let (ux, uz, l0) = unit(d0);
            if (i as f64 - goal.0 as f64).hypot(j as f64 - goal.1 as f64) * cell <= close && arrive.is_none_or(|(ax, az)| ux * ax + uz * az > 0.94) {
                found = Some(k);
                break;
            }
            let h0 = self.ground.v[cellk] as f64;
            for d in 0..ways {
                let (vx, vz, l) = unit(d);
                let dot = ux * vx + uz * vz;
                if dot < 0.45 {
                    continue;
                }
                let turn = dot.clamp(-1.0, 1.0).acos();
                let first = back[k] == u32::MAX;
                let radius = if first || turn < 1e-6 { 1e9 } else { (l0 + l) / 2.0 / turn };
                if radius < build.radius * 0.8 {
                    continue;
                }
                let (a, b) = self.moves[d];
                let (ni, nj) = (i as isize + a, j as isize + b);
                if ni < 2 || nj < 2 || ni >= n as isize - 2 || nj >= n as isize - 2 {
                    continue;
                }
                let next = nj as usize * n + ni as usize;
                let known = &mut prices[cellk * ways + d];
                if known.is_nan() {
                    *known = self.price(i, j, h0, self.ground.v[next] as f64, (vx, vz, l), &build, &taste, from, to) as f32;
                }
                let price = *known as f64 + 0.8 * (build.radius / radius).powi(2);
                let total = c + (price * l) as f32;
                let q = next * ways + d;
                if total < cost[q] {
                    cost[q] = total;
                    back[q] = k as u32;
                    heap.push(Open(total + guess(ni as usize, nj as usize), q as u32, total));
                }
            }
        }

        let Some(mut k) = found else { panic!("no way from {from:?} to {to:?} for a {:?}", taste.kind) };
        let mut line = vec![];
        loop {
            line.push((self.ground.x(k / ways % n), self.ground.x(k / ways / n)));
            if back[k] == u32::MAX {
                break;
            }
            k = back[k] as usize;
        }
        line.reverse();
        line[0] = from;
        line
    }
}

/// Places where a line comes too close to itself, `gap` meters from middle to middle.
pub fn knots(line: &[(f64, f64)], gap: f64) -> Vec<(f64, f64)> {
    let pts = resample(line, false);
    let apart = (gap * 3.0 / STEP) as usize + 12;
    let mut out: Vec<(f64, f64)> = vec![];
    for i in 0..pts.len() {
        for j in i + apart..pts.len() {
            if (pts[i].0 - pts[j].0).hypot(pts[i].1 - pts[j].1) < gap && out.iter().all(|o| (o.0 - pts[i].0).hypot(o.1 - pts[i].1) > 40.0) {
                out.push(pts[i]);
            }
        }
    }
    out
}

/// Points every `STEP` meters along a line.
pub fn resample(line: &[(f64, f64)], closed: bool) -> Vec<(f64, f64)> {
    let mut pts = line.to_vec();
    if closed {
        pts.push(line[0]);
    }
    let total: f64 = pts.windows(2).map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1)).sum();
    let count = (total / STEP).round().max(2.0) as usize;
    let step = total / count as f64;
    let mut out = vec![pts[0]];
    let (mut left, mut want) = (0.0, step);
    for w in pts.windows(2) {
        let l = (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1);
        while want <= left + l + 1e-9 && out.len() < count {
            let t = (want - left) / l;
            out.push((lerp(w[0].0, w[1].0, t), lerp(w[0].1, w[1].1, t)));
            want += step;
        }
        left += l;
    }
    if !closed {
        out.push(*pts.last().unwrap());
    }
    out
}

/// Averages along the road. The ends of an open road stay where they are and keep their direction.
fn soften(v: &[f64], sigma: f64, closed: bool) -> Vec<f64> {
    let s = sigma / STEP;
    let r = (s * 3.0).ceil() as isize;
    let n = v.len() as isize;
    let at = |k: isize| -> f64 {
        if closed {
            v[k.rem_euclid(n) as usize]
        } else if k < 0 {
            2.0 * v[0] - v[(-k).min(n - 1) as usize]
        } else if k >= n {
            2.0 * v[n as usize - 1] - v[(2 * (n - 1) - k).max(0) as usize]
        } else {
            v[k as usize]
        }
    };
    let kernel: Vec<f64> = (-r..=r).map(|k| (-0.5 * (k as f64 / s).powi(2)).exp()).collect();
    let total: f64 = kernel.iter().sum();
    (0..n).map(|i| kernel.iter().enumerate().map(|(k, w)| w * at(i + k as isize - r)).sum::<f64>() / total).collect()
}

/// Turns a rough line into one with even, gentle bends. Bends tighter than `radius` are opened further.
pub fn smooth(line: &[(f64, f64)], sigma: f64, radius: f64, closed: bool) -> Vec<(f64, f64)> {
    let mut pts = resample(line, closed);
    for round in 0..24 {
        if round < 2 {
            let x = soften(&pts.iter().map(|p| p.0).collect::<Vec<_>>(), sigma, closed);
            let z = soften(&pts.iter().map(|p| p.1).collect::<Vec<_>>(), sigma, closed);
            pts = x.into_iter().zip(z).collect();
        } else {
            let bends = curvature(&pts, closed);
            if bends.iter().all(|b| b.abs() <= 1.0 / radius) {
                break;
            }
            let need = soften(&bends.iter().map(|b| if b.abs() > 1.0 / radius { 1.0 } else { 0.0 }).collect::<Vec<_>>(), radius * 0.6, closed);
            let x = soften(&pts.iter().map(|p| p.0).collect::<Vec<_>>(), radius * 0.45, closed);
            let z = soften(&pts.iter().map(|p| p.1).collect::<Vec<_>>(), radius * 0.45, closed);
            for k in 0..pts.len() {
                let t = (need[k] * 3.0).min(1.0);
                pts[k] = (lerp(pts[k].0, x[k], t), lerp(pts[k].1, z[k], t));
            }
        }
        pts = resample(&pts, closed);
    }
    pts
}

fn curvature(p: &[(f64, f64)], closed: bool) -> Vec<f64> {
    let n = p.len() as isize;
    let at = |k: isize| if closed { p[k.rem_euclid(n) as usize] } else { p[k.clamp(0, n - 1) as usize] };
    let raw: Vec<f64> = (0..n)
        .map(|i| {
            if !closed && (i == 0 || i == n - 1) {
                return 0.0;
            }
            let (a, b, c) = (at(i - 1), at(i), at(i + 1));
            let (h0, h1) = (heading(a, b), heading(b, c));
            wrap(h1 - h0) / ((b.0 - a.0).hypot(b.1 - a.1) + (c.0 - b.0).hypot(c.1 - b.1)) * 2.0
        })
        .collect();
    soften(&raw, 6.0, closed)
}

/// Zero runs toward -Z and left is positive, as everywhere in the game.
pub fn heading(a: (f64, f64), b: (f64, f64)) -> f64 {
    (-(b.0 - a.0)).atan2(-(b.1 - a.1))
}

pub fn wrap(a: f64) -> f64 {
    a - std::f64::consts::TAU * ((a + std::f64::consts::PI) / std::f64::consts::TAU).floor()
}

/// What a road must meet at one of its ends: a height, and the slope there going into the road.
pub type Meet = Option<(f64, f64)>;

/// Gives a line its heights and its banking.
pub fn raise(line: &[(f64, f64)], kind: Kind, closed: bool, land: &Grid, bridges: &[(f64, f64, f64, f64)], ends: (Meet, Meet)) -> Vec<Point> {
    let build = kind.build();
    let n = line.len();
    let at = |k: isize| if closed { line[k.rem_euclid(n as isize) as usize] } else { line[k.clamp(0, n as isize - 1) as usize] };
    let bends = curvature(line, closed);
    let ways: Vec<(f64, f64)> = (0..n as isize)
        .map(|k| {
            let (a, b) = (at(k - 1), at(k + 1));
            let l = (b.0 - a.0).hypot(b.1 - a.1).max(1e-9);
            ((b.0 - a.0) / l, (b.1 - a.1) / l)
        })
        .collect();

    // On a bridge the road runs straight from shore to shore and pays no attention to what is below.
    let bridged: Vec<bool> = line.iter().map(|p| bridges.iter().any(|(x0, z0, x1, z1)| p.0 > *x0 && p.0 < *x1 && p.1 > *z0 && p.1 < *z1)).collect();
    let mut y: Vec<f64> = (0..n)
        .map(|k| {
            let ((x, z), (ax, az)) = (line[k], ways[k]);
            (-1..=1).map(|o| land.sample(x - az * build.half * o as f64, z + ax * build.half * o as f64)).sum::<f64>() / 3.0
        })
        .collect();
    let mut k = 0;
    while k < n {
        if !bridged[k] {
            k += 1;
            continue;
        }
        let a = k;
        while k < n && bridged[k] {
            k += 1;
        }
        let (y0, y1) = (y[a.saturating_sub(1)].max(13.0), y[k.min(n - 1)].max(13.0));
        for m in a..k {
            let t = (m - a) as f64 / (k - a) as f64;
            y[m] = lerp(y0, y1, t) + 3.0 * (std::f64::consts::PI * t).sin();
        }
    }
    let low = if kind == Kind::Runway { 2.0 } else { 2.6 };
    let y0 = y.clone();
    y = soften(&y.iter().map(|v| v.max(low)).collect::<Vec<_>>(), build.even, closed);

    let pin = |y: &mut Vec<f64>| {
        for (end, back) in [(ends.0, false), (ends.1, true)] {
            if let Some((level, slope)) = end {
                let k = |m: usize| if back { n - 1 - m } else { m };
                let off = level - y[k(0)];
                let reach = 90.0f64.min((n - 1) as f64 * STEP * 0.48);
                for m in 0..n {
                    let s = m as f64 * STEP;
                    let near = smoothstep(reach, 0.0, s);
                    y[k(m)] += off * near;
                    // Leave in the plane of the other road.
                    y[k(m)] = lerp(y[k(m)], level + slope * s, smoothstep(26.0, 9.0, s));
                }
            }
        }
    };
    pin(&mut y);
    for _ in 0..60 {
        let limit = build.grade * 1.12 * STEP;
        let mut worst: f64 = 0.0;
        let (mut up, mut down) = (y.clone(), y.clone());
        let laps = if closed { 2 * n } else { n };
        for m in 1..laps {
            let (a, b) = ((m - 1) % n, m % n);
            up[b] = up[b].clamp(up[a] - limit, up[a] + limit);
            let (a, b) = ((2 * n - m) % n, (2 * n - m - 1) % n);
            down[b] = down[b].clamp(down[a] - limit, down[a] + limit);
        }
        for m in 0..n {
            worst = worst.max((up[m] - down[m]).abs());
            y[m] = (up[m] + down[m]) / 2.0;
        }
        y = soften(&y, 12.0, closed);
        pin(&mut y);
        if worst < 0.05 {
            break;
        }
    }
    let _ = y0;

    let bank: Vec<f64> = bends.iter().map(|b| (b * build.speed * build.speed / G * 0.45).clamp(-build.bank, build.bank)).collect();
    let bank = soften(&bank, 16.0, closed);
    (0..n)
        .map(|k| {
            let s = k as f64 * STEP;
            let left = (n - 1 - k) as f64 * STEP;
            // Flat where it meets another road.
            let level = if closed { 1.0 } else { ends.0.map_or(1.0, |_| smoothstep(6.0, 34.0, s)) * ends.1.map_or(1.0, |_| smoothstep(6.0, 34.0, left)) };
            Point { x: line[k].0, z: line[k].1, y: y[k], bank: bank[k] * level, ax: ways[k].0, az: ways[k].1, bend: bends[k], bridge: bridged[k], cut: [1.0; 2], fill: [0.6; 2], half: build.half, flat: build.half + build.bench }
        })
        .collect()
}

const REACH: f64 = 60.0;

/// Finds how steep the ground beside a road has to be to meet the land soon. On a mountainside that is a wall.
pub fn bank_up(road: &mut Road, land: &Grid) {
    let closed = road.closed;
    for side in 0..2 {
        let sign = [-1.0, 1.0][side];
        let (mut cut, mut fill) = (vec![], vec![]);
        for p in &road.p {
            let (rx, rz) = (-p.az * sign, p.ax * sign);
            let flat = p.flat;
            let edge = p.y + p.bank * flat * sign;
            let (mut c, mut f) = (0.9f64, 0.5f64);
            for d in [6.0, 12.0, 20.0, 30.0] {
                let rise = (land.sample(p.x + rx * (flat + d), p.z + rz * (flat + d)) - edge) / d;
                c = c.max(rise * 1.25 + 0.15);
                f = f.max(-rise * 1.25 + 0.12);
            }
            cut.push(c.min(3.2));
            fill.push(f.min(2.4));
        }
        let (cut, fill) = (soften(&cut, 10.0, closed), soften(&fill, 10.0, closed));
        for (k, p) in road.p.iter_mut().enumerate() {
            p.cut[side] = cut[k].max(0.6);
            p.fill[side] = fill[k].max(0.4);
        }
    }
}

/// Cuts and fills the land so that it meets every road at its edge.
pub fn carve(land: &Grid, roads: &[Road]) -> Grid {
    let n = land.n;
    // For each point: the lowest and highest it may be, and where it would settle if roads disagree.
    let mut low = vec![f64::NEG_INFINITY; n * n];
    let mut high = vec![f64::INFINITY; n * n];
    let mut sum = vec![(0.0f64, 0.0f64); n * n];
    for road in roads {
        let count = road.p.len();
        for k in 0..if road.closed { count } else { count - 1 } {
            let (a, b) = (road.p[k], road.p[(k + 1) % count]);
            if a.bridge || b.bridge {
                continue;
            }
            let widest = a.flat.max(b.flat);
            let r = REACH + widest;
            let index = |v: f64| (v / land.cell + (n / 2) as f64).clamp(0.0, (n - 1) as f64);
            let (i0, i1) = (index(a.x.min(b.x) - r).floor() as usize, index(a.x.max(b.x) + r).ceil() as usize);
            let (j0, j1) = (index(a.z.min(b.z) - r).floor() as usize, index(a.z.max(b.z) + r).ceil() as usize);
            let (ex, ez) = (b.x - a.x, b.z - a.z);
            let l2 = ex * ex + ez * ez;
            for j in j0..=j1 {
                for i in i0..=i1 {
                    let (x, z) = (land.x(i), land.x(j));
                    let raw = ((x - a.x) * ex + (z - a.z) * ez) / l2;
                    if raw < -0.6 || raw > 1.6 {
                        continue;
                    }
                    let t = raw.clamp(0.0, 1.0);
                    let (dx, dz) = (x - a.x - ex * t, z - a.z - ez * t);
                    let l = l2.sqrt();
                    let side = (dx * -ez + dz * ex) / l;
                    let far = dx.hypot(dz);
                    if far > r {
                        continue;
                    }
                    let flat = lerp(a.flat, b.flat, t);
                    let edge = side.clamp(-flat, flat);
                    let y = lerp(a.y, b.y, t) + edge * lerp(a.bank, b.bank, t);
                    let d = (far - flat).max(0.0);
                    let q = j * n + i;
                    let hand = (side > 0.0) as usize;
                    low[q] = low[q].max(y - lerp(a.fill[hand], b.fill[hand], t) * d);
                    high[q] = high[q].min(y + lerp(a.cut[hand], b.cut[hand], t) * d);
                    let w = 1.0 / (d * d + 0.04).powi(2);
                    sum[q].0 += w * y;
                    sum[q].1 += w;
                }
            }
        }
    }
    let mut out = land.clone();
    out.v.par_iter_mut().enumerate().for_each(|(k, v)| {
        if low[k] > high[k] {
            *v = (sum[k].0 / sum[k].1) as f32;
        } else {
            *v = (*v as f64).clamp(low[k], high[k]) as f32;
        }
    });
    out
}
