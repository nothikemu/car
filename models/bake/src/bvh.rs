//! A box tree over triangles, for finding the first thing a ray hits.

use crate::math::*;

pub struct Hit {
    pub triangle: u32,
    pub distance: f32,
    pub u: f32,
    pub v: f32,
    /// The ray came from behind the triangle.
    pub back: bool,
}

#[derive(Clone, Copy)]
struct Node {
    min: V3,
    /// First child, or first triangle of a leaf.
    first: u32,
    max: V3,
    /// Triangles in a leaf, 0 for a branch.
    count: u32,
}

struct Triangle {
    a: V3,
    ab: V3,
    ac: V3,
    id: u32,
}

pub struct Bvh {
    nodes: Vec<Node>,
    triangles: Vec<Triangle>,
}

const BINS: usize = 16;
const LEAF: usize = 4;

impl Bvh {
    /// `corners` holds three points per triangle; `keep` picks the ones that count.
    pub fn new(corners: &[[V3; 3]], keep: impl Fn(usize) -> bool) -> Bvh {
        let mut items: Vec<(V3, V3, V3, u32)> = corners
            .iter()
            .enumerate()
            .filter(|(i, _)| keep(*i))
            .map(|(i, t)| {
                let mut lo = t[0];
                let mut hi = t[0];
                for p in &t[1..] {
                    for k in 0..3 {
                        lo[k] = lo[k].min(p[k]);
                        hi[k] = hi[k].max(p[k]);
                    }
                }
                (lo, hi, scale(add(lo, hi), 0.5), i as u32)
            })
            .collect();
        let mut nodes = vec![Node { min: [0.0; 3], first: 0, max: [0.0; 3], count: 0 }];
        let n = items.len();
        split(&mut nodes, 0, &mut items, 0, n);
        let triangles = items
            .iter()
            .map(|item| {
                let t = &corners[item.3 as usize];
                Triangle { a: t[0], ab: sub(t[1], t[0]), ac: sub(t[2], t[0]), id: item.3 }
            })
            .collect();
        Bvh { nodes, triangles }
    }

    pub fn trace(&self, origin: V3, direction: V3, reach: f32) -> Option<Hit> {
        let inverse = [1.0 / direction[0], 1.0 / direction[1], 1.0 / direction[2]];
        let mut best: Option<Hit> = None;
        let mut limit = reach;
        let mut stack = [0u32; 64];
        let mut depth = 0;
        let mut at = 0u32;
        if self.enter(0, origin, inverse, limit).is_none() {
            return None;
        }
        loop {
            let node = &self.nodes[at as usize];
            if node.count > 0 {
                for t in &self.triangles[node.first as usize..(node.first + node.count) as usize] {
                    let p = cross(direction, t.ac);
                    let det = dot(t.ab, p);
                    if det.abs() < 1e-14 {
                        continue;
                    }
                    let inv = 1.0 / det;
                    let s = sub(origin, t.a);
                    let u = dot(s, p) * inv;
                    if !(0.0..=1.0).contains(&u) {
                        continue;
                    }
                    let q = cross(s, t.ab);
                    let v = dot(direction, q) * inv;
                    if v < 0.0 || u + v > 1.0 {
                        continue;
                    }
                    let distance = dot(t.ac, q) * inv;
                    if distance > 1e-5 && distance < limit {
                        limit = distance;
                        best = Some(Hit { triangle: t.id, distance, u, v, back: det < 0.0 });
                    }
                }
            } else {
                let (a, b) = (node.first, node.first + 1);
                match (self.enter(a, origin, inverse, limit), self.enter(b, origin, inverse, limit)) {
                    (Some(x), Some(y)) => {
                        let (near, far) = if x <= y { (a, b) } else { (b, a) };
                        stack[depth] = far;
                        depth += 1;
                        at = near;
                        continue;
                    }
                    (Some(_), None) => {
                        at = a;
                        continue;
                    }
                    (None, Some(_)) => {
                        at = b;
                        continue;
                    }
                    (None, None) => {}
                }
            }
            loop {
                if depth == 0 {
                    return best;
                }
                depth -= 1;
                at = stack[depth];
                if self.enter(at, origin, inverse, limit).is_some() {
                    break;
                }
            }
        }
    }

    #[inline]
    fn enter(&self, node: u32, origin: V3, inverse: V3, limit: f32) -> Option<f32> {
        let n = &self.nodes[node as usize];
        let mut near = 0f32;
        let mut far = limit;
        for k in 0..3 {
            let a = (n.min[k] - origin[k]) * inverse[k];
            let b = (n.max[k] - origin[k]) * inverse[k];
            near = near.max(a.min(b));
            far = far.min(a.max(b));
        }
        (near <= far).then_some(near)
    }
}

fn split(nodes: &mut Vec<Node>, at: usize, items: &mut [(V3, V3, V3, u32)], base: usize, count: usize) {
    let mut lo = [f32::MAX; 3];
    let mut hi = [f32::MIN; 3];
    let mut mid_lo = lo;
    let mut mid_hi = hi;
    for (a, b, c, _) in items[..count].iter() {
        for k in 0..3 {
            lo[k] = lo[k].min(a[k]);
            hi[k] = hi[k].max(b[k]);
            mid_lo[k] = mid_lo[k].min(c[k]);
            mid_hi[k] = mid_hi[k].max(c[k]);
        }
    }
    nodes[at].min = lo;
    nodes[at].max = hi;

    let area = |lo: V3, hi: V3| {
        let d = sub(hi, lo);
        d[0] * d[1] + d[1] * d[2] + d[2] * d[0]
    };
    let mut best = (f32::MAX, 0usize, 0usize);
    if count > LEAF {
        for axis in 0..3 {
            let span = mid_hi[axis] - mid_lo[axis];
            if span < 1e-9 {
                continue;
            }
            let mut bins = [([f32::MAX; 3], [f32::MIN; 3], 0usize); BINS];
            for (a, b, c, _) in items[..count].iter() {
                let k = (((c[axis] - mid_lo[axis]) / span * BINS as f32) as usize).min(BINS - 1);
                for j in 0..3 {
                    bins[k].0[j] = bins[k].0[j].min(a[j]);
                    bins[k].1[j] = bins[k].1[j].max(b[j]);
                }
                bins[k].2 += 1;
            }
            let mut right = [0f32; BINS];
            let (mut l, mut h, mut n) = ([f32::MAX; 3], [f32::MIN; 3], 0);
            for k in (1..BINS).rev() {
                for j in 0..3 {
                    l[j] = l[j].min(bins[k].0[j]);
                    h[j] = h[j].max(bins[k].1[j]);
                }
                n += bins[k].2;
                right[k] = if n > 0 { area(l, h) * n as f32 } else { f32::MAX };
            }
            (l, h, n) = ([f32::MAX; 3], [f32::MIN; 3], 0);
            for k in 0..BINS - 1 {
                for j in 0..3 {
                    l[j] = l[j].min(bins[k].0[j]);
                    h[j] = h[j].max(bins[k].1[j]);
                }
                n += bins[k].2;
                if n > 0 && right[k + 1] < f32::MAX {
                    let cost = area(l, h) * n as f32 + right[k + 1];
                    if cost < best.0 {
                        best = (cost, axis, k);
                    }
                }
            }
        }
    }
    if best.0 == f32::MAX {
        nodes[at].first = base as u32;
        nodes[at].count = count as u32;
        return;
    }
    let (_, axis, bin) = best;
    let span = mid_hi[axis] - mid_lo[axis];
    let goes_left = |c: V3| (((c[axis] - mid_lo[axis]) / span * BINS as f32) as usize).min(BINS - 1) <= bin;
    let mut middle = 0;
    for i in 0..count {
        if goes_left(items[i].2) {
            items.swap(i, middle);
            middle += 1;
        }
    }
    let first = nodes.len();
    let blank = nodes[at];
    nodes.push(blank);
    nodes.push(blank);
    nodes[at].first = first as u32;
    nodes[at].count = 0;
    let (left, right) = items[..count].split_at_mut(middle);
    split(nodes, first, left, base, middle);
    split(nodes, first + 1, right, base + middle, count - middle);
}
