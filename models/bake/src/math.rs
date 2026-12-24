//! Small vector helpers and a loop that uses every core.

use std::sync::atomic::{AtomicUsize, Ordering};

pub type V3 = [f32; 3];

pub fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub fn scale(a: V3, k: f32) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}
pub fn dot(a: V3, b: V3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
pub fn length(a: V3) -> f32 {
    dot(a, a).sqrt()
}
pub fn unit(a: V3) -> V3 {
    scale(a, 1.0 / length(a).max(1e-12))
}
pub fn luminance(c: V3) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

/// `n` directions spread evenly over the sphere. Every point uses the same ones, so what error there is changes
/// smoothly along a surface instead of speckling it.
pub fn sphere(n: usize) -> Vec<V3> {
    let golden = std::f32::consts::PI * (3.0 - 5f32.sqrt());
    (0..n)
        .map(|i| {
            let y = 1.0 - (2.0 * i as f32 + 1.0) / n as f32;
            let r = (1.0 - y * y).sqrt();
            let a = golden * i as f32;
            [a.cos() * r, y, a.sin() * r]
        })
        .collect()
}

/// Fills `out` by calling `work(index)` for every item, spread over all cores in runs of `chunk`.
pub fn parallel<T: Send>(out: &mut [T], chunk: usize, work: impl Fn(usize) -> T + Sync) {
    let next = AtomicUsize::new(0);
    let total = out.len();
    let chunks: Vec<_> = out.chunks_mut(chunk).map(|c| std::sync::Mutex::new(Some(c))).collect();
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get());
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| loop {
                let k = next.fetch_add(1, Ordering::Relaxed);
                if k * chunk >= total {
                    break;
                }
                let run = chunks[k].lock().unwrap().take().unwrap();
                for (i, slot) in run.iter_mut().enumerate() {
                    *slot = work(k * chunk + i);
                }
            });
        }
    });
}
