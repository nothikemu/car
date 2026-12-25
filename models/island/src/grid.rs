//! Square maps of the island. The middle of the map is the origin, x runs east and z south, all in meters.

use rayon::prelude::*;

#[derive(Clone)]
pub struct Grid {
    pub n: usize,
    pub cell: f64,
    pub v: Vec<f32>,
}

impl Grid {
    pub fn new(n: usize, cell: f64) -> Self {
        Grid { n, cell, v: vec![0.0; n * n] }
    }

    /// Fills a map from a function of the position.
    pub fn from(n: usize, cell: f64, f: impl Fn(f64, f64) -> f64 + Sync) -> Self {
        let mut g = Grid::new(n, cell);
        g.v.par_chunks_mut(n).enumerate().for_each(|(j, row)| {
            for (i, v) in row.iter_mut().enumerate() {
                *v = f((i as f64 - (n / 2) as f64) * cell, (j as f64 - (n / 2) as f64) * cell) as f32;
            }
        });
        g
    }

    /// A new map worked out from this one, point by point: value, x, z.
    pub fn map(&self, f: impl Fn(f64, f64, f64) -> f64 + Sync) -> Self {
        let n = self.n;
        let mut g = Grid::new(n, self.cell);
        g.v.par_chunks_mut(n).enumerate().for_each(|(j, row)| {
            for (i, v) in row.iter_mut().enumerate() {
                *v = f(self.v[j * n + i] as f64, self.x(i), self.x(j)) as f32;
            }
        });
        g
    }

    pub fn x(&self, i: usize) -> f64 {
        (i as f64 - (self.n / 2) as f64) * self.cell
    }

    pub fn at(&self, i: isize, j: isize) -> f32 {
        let m = self.n as isize - 1;
        self.v[(j.clamp(0, m) * self.n as isize + i.clamp(0, m)) as usize]
    }

    /// Value between the points, straight from one to the next.
    pub fn sample(&self, x: f64, z: f64) -> f64 {
        let (fx, fz) = (x / self.cell + (self.n / 2) as f64, z / self.cell + (self.n / 2) as f64);
        let (i, j) = (fx.floor(), fz.floor());
        let (u, w) = (fx - i, fz - j);
        let (i, j) = (i as isize, j as isize);
        let (a, b, c, d) = (self.at(i, j) as f64, self.at(i + 1, j) as f64, self.at(i, j + 1) as f64, self.at(i + 1, j + 1) as f64);
        (a * (1.0 - u) + b * u) * (1.0 - w) + (c * (1.0 - u) + d * u) * w
    }

    /// The same area with points twice as close, on smooth curves between the old ones.
    pub fn finer(&self) -> Self {
        let n = self.n * 2;
        let mut out = Grid::new(n, self.cell / 2.0);
        let weights = |t: f64| {
            let (t2, t3) = (t * t, t * t * t);
            [-0.5 * t + t2 - 0.5 * t3, 1.0 - 2.5 * t2 + 1.5 * t3, 0.5 * t + 2.0 * t2 - 1.5 * t3, -0.5 * t2 + 0.5 * t3]
        };
        out.v.par_chunks_mut(n).enumerate().for_each(|(j, row)| {
            let (jj, wz) = ((j / 2) as isize, weights((j % 2) as f64 / 2.0));
            for (i, v) in row.iter_mut().enumerate() {
                let (ii, wx) = ((i / 2) as isize, weights((i % 2) as f64 / 2.0));
                let mut sum = 0.0;
                for (b, w) in wz.iter().enumerate() {
                    for (a, u) in wx.iter().enumerate() {
                        sum += w * u * self.at(ii + a as isize - 1, jj + b as isize - 1) as f64;
                    }
                }
                *v = sum as f32;
            }
        });
        out
    }

    /// Softens the map. `sigma` is in meters.
    pub fn blur(&self, sigma: f64) -> Self {
        let s = sigma / self.cell;
        let r = (s * 3.0).ceil() as isize;
        let kernel: Vec<f32> = (-r..=r).map(|k| (-0.5 * (k as f64 / s).powi(2)).exp() as f32).collect();
        let total: f32 = kernel.iter().sum();
        let pass = |g: &Grid, dx: isize, dz: isize| {
            let mut out = Grid::new(g.n, g.cell);
            out.v.par_chunks_mut(g.n).enumerate().for_each(|(j, row)| {
                for (i, v) in row.iter_mut().enumerate() {
                    let mut sum = 0.0;
                    for (k, w) in kernel.iter().enumerate() {
                        let o = k as isize - r;
                        sum += w * g.at(i as isize + dx * o, j as isize + dz * o);
                    }
                    *v = sum / total;
                }
            });
            out
        };
        pass(&pass(self, 1, 0), 0, 1)
    }

    /// Steepness at each point, as rise over run.
    pub fn slope(&self) -> Self {
        let mut out = Grid::new(self.n, self.cell);
        let k = 1.0 / (2.0 * self.cell as f32);
        out.v.par_chunks_mut(self.n).enumerate().for_each(|(j, row)| {
            for (i, v) in row.iter_mut().enumerate() {
                let (i, j) = (i as isize, j as isize);
                let (dx, dz) = ((self.at(i + 1, j) - self.at(i - 1, j)) * k, (self.at(i, j + 1) - self.at(i, j - 1)) * k);
                *v = dx.hypot(dz);
            }
        });
        out
    }

    /// Distance in meters to the nearest point where the map changes between above and below zero. Negative below.
    pub fn distance_to_zero(&self) -> Self {
        let n = self.n;
        let inside: Vec<bool> = self.v.iter().map(|v| *v > 0.0).collect();
        let far = |wanted: bool| {
            let mut d: Vec<f64> = inside.iter().map(|i| if *i == wanted { 0.0 } else { 1e12 }).collect();
            for j in 0..n {
                let row: Vec<f64> = d[j * n..(j + 1) * n].to_vec();
                d[j * n..(j + 1) * n].copy_from_slice(&parabolas(&row));
            }
            for i in 0..n {
                let column: Vec<f64> = (0..n).map(|j| d[j * n + i]).collect();
                for (j, v) in parabolas(&column).into_iter().enumerate() {
                    d[j * n + i] = v;
                }
            }
            d
        };
        let (to_land, to_sea) = (far(true), far(false));
        let mut out = Grid::new(n, self.cell);
        for k in 0..n * n {
            out.v[k] = if inside[k] { (to_sea[k].sqrt() - 0.5) * self.cell } else { -(to_land[k].sqrt() - 0.5) * self.cell } as f32;
        }
        out
    }
}

/// Squared distances along one line, after Felzenszwalb and Huttenlocher.
fn parabolas(f: &[f64]) -> Vec<f64> {
    let n = f.len();
    let (mut v, mut z) = (vec![0usize; n], vec![0f64; n + 1]);
    let mut k = 0;
    z[0] = f64::NEG_INFINITY;
    z[1] = f64::INFINITY;
    for q in 1..n {
        loop {
            let p = v[k];
            let s = ((f[q] + (q * q) as f64) - (f[p] + (p * p) as f64)) / (2.0 * (q as f64 - p as f64));
            if s <= z[k] && k > 0 {
                k -= 1;
                continue;
            }
            k += 1;
            v[k] = q;
            z[k] = s;
            z[k + 1] = f64::INFINITY;
            break;
        }
    }
    let mut out = vec![0.0; n];
    k = 0;
    for (q, o) in out.iter_mut().enumerate() {
        while z[k + 1] < q as f64 {
            k += 1;
        }
        let d = q as f64 - v[k] as f64;
        *o = d * d + f[v[k]];
    }
    out
}

pub fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

pub fn lerp(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}
