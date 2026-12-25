//! Rain that wears valleys into the land.

use crate::grid::Grid;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

#[derive(PartialEq)]
struct Low(f32, u32);
impl Eq for Low {}
impl Ord for Low {
    fn cmp(&self, o: &Self) -> Ordering {
        o.0.total_cmp(&self.0).then(o.1.cmp(&self.1))
    }
}
impl PartialOrd for Low {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

const WAYS: [(isize, isize, f32); 8] = [(1, 0, 1.0), (-1, 0, 1.0), (0, 1, 1.0), (0, -1, 1.0), (1, 1, 1.4142), (-1, 1, 1.4142), (1, -1, 1.4142), (-1, -1, 1.4142)];

/// Where the water of each point runs to, and all points from the sea upward.
pub struct Rivers {
    pub to: Vec<u32>,
    pub length: Vec<f32>,
    pub order: Vec<u32>,
    /// Square meters that drain through each point.
    pub area: Vec<f32>,
}

pub fn rivers(h: &Grid) -> Rivers {
    let n = h.n;
    let mut to: Vec<u32> = (0..(n * n) as u32).collect();
    let mut length = vec![h.cell as f32; n * n];
    let mut filled = h.v.clone();
    let mut seen = vec![false; n * n];
    let mut order = Vec::with_capacity(n * n);
    let mut heap = BinaryHeap::new();
    for j in 0..n {
        for i in 0..n {
            let k = j * n + i;
            if h.v[k] <= 0.0 || i == 0 || j == 0 || i == n - 1 || j == n - 1 {
                seen[k] = true;
                heap.push(Low(h.v[k].max(0.0), k as u32));
            }
        }
    }
    // Water rises from the sea and reaches every point over its lowest neighbor, so nothing stays in a pit.
    while let Some(Low(level, k)) = heap.pop() {
        order.push(k);
        let (i, j) = ((k as usize % n) as isize, (k as usize / n) as isize);
        for (dx, dz, far) in WAYS {
            let (a, b) = (i + dx, j + dz);
            if a < 0 || b < 0 || a >= n as isize || b >= n as isize {
                continue;
            }
            let q = b as usize * n + a as usize;
            if !seen[q] {
                seen[q] = true;
                to[q] = k;
                length[q] = far * h.cell as f32;
                filled[q] = h.v[q].max(level + 1e-3);
                heap.push(Low(filled[q], q as u32));
            }
        }
    }
    // Where a steeper way down exists, water takes it.
    for &k in &order {
        let k = k as usize;
        if to[k] == k as u32 {
            continue;
        }
        let (i, j) = ((k % n) as isize, (k / n) as isize);
        let mut best = 0.0;
        for (dx, dz, far) in WAYS {
            let (a, b) = (i + dx, j + dz);
            if a < 0 || b < 0 || a >= n as isize || b >= n as isize {
                continue;
            }
            let q = b as usize * n + a as usize;
            let fall = (filled[k] - filled[q]) / far;
            if fall > best {
                best = fall;
                to[k] = q as u32;
                length[k] = far * h.cell as f32;
            }
        }
    }
    let mut ranked: Vec<u32> = order;
    ranked.sort_by(|a, b| filled[*a as usize].total_cmp(&filled[*b as usize]));
    let mut area = vec![(h.cell * h.cell) as f32; n * n];
    for &k in ranked.iter().rev() {
        let t = to[k as usize] as usize;
        if t != k as usize {
            area[t] += area[k as usize];
        }
    }
    Rivers { to, length, order: ranked, area }
}

/// Lifts the land by `lift` and lets rivers cut into it, `steps` times. `wear` says how fast they cut, and `soften` how
/// far soil creeps downhill, in square meters per step. `soft` is how easily each spot gives way, around 1.
pub fn erode(h: &mut Grid, lift: Option<&Grid>, soft: &Grid, steps: usize, wear: f32, soften: f32) {
    let n = h.n;
    for _ in 0..steps {
        let r = rivers(h);
        for &k in &r.order {
            let k = k as usize;
            let t = r.to[k] as usize;
            if t == k {
                continue;
            }
            let raised = h.v[k] + lift.map_or(0.0, |l| l.v[k]);
            let f = wear * soft.v[k] * r.area[k].powf(0.45) / r.length[k];
            let level = h.v[t].max(0.0);
            // Water only cuts down. It never lifts a point to the level it runs to.
            h.v[k] = if raised > level { (raised + f * level) / (1.0 + f) } else { raised };
        }
        if soften > 0.0 {
            let k = (soften as f64 / (h.cell * h.cell)) as f32;
            let old = h.clone();
            for j in 0..n as isize {
                for i in 0..n as isize {
                    let at = j as usize * n + i as usize;
                    if old.v[at] <= 0.0 {
                        continue;
                    }
                    let around = old.at(i + 1, j) + old.at(i - 1, j) + old.at(i, j + 1) + old.at(i, j - 1);
                    h.v[at] += k.min(0.24) * (around - 4.0 * old.v[at]);
                }
            }
        }
    }
}

/// Loose ground slides until nothing is steeper than `steepest` allows at each point.
pub fn settle(h: &mut Grid, steps: usize, steepest: impl Fn(usize) -> f32) {
    let n = h.n;
    for _ in 0..steps {
        let old = h.clone();
        for j in 1..n - 1 {
            for i in 1..n - 1 {
                let k = j * n + i;
                let limit = steepest(k) * h.cell as f32;
                for (dx, dz, far) in WAYS {
                    let q = ((j as isize + dz) as usize) * n + (i as isize + dx) as usize;
                    let over = old.v[k] - old.v[q] - limit * far;
                    if over > 0.0 {
                        h.v[k] -= over * 0.12;
                        h.v[q] += over * 0.12;
                    }
                }
            }
        }
    }
}
