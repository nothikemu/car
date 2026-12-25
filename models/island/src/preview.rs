//! Pictures of the map for checking it by eye.

use crate::grid::{smoothstep, Grid};
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

pub struct Picture {
    pub n: usize,
    pub px: Vec<[u8; 3]>,
}

impl Picture {
    pub fn save(&self, path: &Path) {
        let mut e = png::Encoder::new(BufWriter::new(File::create(path).unwrap()), self.n as u32, self.n as u32);
        e.set_color(png::ColorType::Rgb);
        e.set_depth(png::BitDepth::Eight);
        e.write_header().unwrap().write_image_data(&self.px.concat()).unwrap();
    }

    pub fn dot(&mut self, x: f64, z: f64, span: f64, size: isize, color: [u8; 3]) {
        let k = self.n as f64 / span;
        let (i, j) = ((x * k + self.n as f64 / 2.0) as isize, (z * k + self.n as f64 / 2.0) as isize);
        for b in -size..=size {
            for a in -size..=size {
                let (i, j) = (i + a, j + b);
                if i >= 0 && j >= 0 && (i as usize) < self.n && (j as usize) < self.n {
                    self.px[j as usize * self.n + i as usize] = color;
                }
            }
        }
    }
}

/// The land lit from the north-west, green to gray by height, with lines every 50 meters.
pub fn relief(h: &Grid, size: usize) -> Picture {
    let span = h.cell * h.n as f64;
    let step = span / size as f64;
    let mut px = Vec::with_capacity(size * size);
    for j in 0..size {
        for i in 0..size {
            let (x, z) = ((i as f64 + 0.5) * step - span / 2.0, (j as f64 + 0.5) * step - span / 2.0);
            let v = h.sample(x, z);
            let e = h.cell.max(step);
            let (dx, dz) = ((h.sample(x + e, z) - h.sample(x - e, z)) / (2.0 * e), (h.sample(x, z + e) - h.sample(x, z - e)) / (2.0 * e));
            let k = 1.0 / (1.0 + dx * dx + dz * dz).sqrt();
            let light = ((dx * 0.6 + dz * 0.6) * k + k * 0.55).clamp(0.05, 1.3);
            let steep = smoothstep(0.55, 1.0, dx.hypot(dz));
            let mut c = if v <= 0.0 {
                let d = (-v / 25.0).min(1.0);
                [60.0 * (1.0 - d) + 10.0, 150.0 * (1.0 - d) + 40.0, 170.0 * (1.0 - d) + 80.0]
            } else {
                let t = smoothstep(250.0, 700.0, v);
                let g = [95.0 + 70.0 * t, 125.0 + 10.0 * t, 70.0 + 50.0 * t];
                [0, 1, 2].map(|m| (g[m] * (1.0 - steep) + 130.0 * steep) * light)
            };
            if v > 0.0 && (v / 50.0).floor() != (h.sample(x + step, z) / 50.0).floor() {
                c = c.map(|m| m * 0.75);
            }
            px.push(c.map(|m| m.clamp(0.0, 255.0) as u8));
        }
    }
    Picture { n: size, px }
}
