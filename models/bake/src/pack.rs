//! Writes the file the game loads: a JSON header and plain arrays, squeezed by gzip, which every browser can open.
//!
//! Numbers are stored as steps from the one before, high bytes apart from low bytes. That is what gzip likes best.

use crate::light::{bases, Light, Response};
use crate::math::*;
use crate::mesh::{Model, Part};
use crate::probes::{Grid, PANORAMA, PANORAMA_AT, ROUGHNESS};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;

/// Behind this the driver only sees things in the mirrors.
const BEHIND: f32 = 0.42;

struct Blob(Vec<u8>);

impl Blob {
    fn shorts(&mut self, columns: usize, values: &[u16]) -> usize {
        let start = self.0.len();
        for c in 0..columns {
            let mut last = 0u16;
            let steps: Vec<u16> = values.iter().skip(c).step_by(columns).map(|v| { let d = v.wrapping_sub(last); last = *v; d.wrapping_shl(1) ^ (((d as i16) >> 15) as u16) }).collect();
            self.0.extend(steps.iter().map(|d| (d >> 8) as u8));
            self.0.extend(steps.iter().map(|d| *d as u8));
        }
        start
    }
    fn bytes(&mut self, columns: usize, values: &[u8]) -> usize {
        let start = self.0.len();
        for c in 0..columns {
            let mut last = 0u8;
            self.0.extend(values.iter().skip(c).step_by(columns).map(|v| { let d = v.wrapping_sub(last); last = *v; d }));
        }
        start
    }
    /// Corner numbers: each a small step from the one before, in as few bytes as it needs.
    fn corners(&mut self, values: impl Iterator<Item = u32>) -> usize {
        let start = self.0.len();
        let mut last = 0i64;
        for v in values {
            let d = v as i64 - last;
            last = v as i64;
            let mut z = ((d << 1) ^ (d >> 63)) as u64;
            while z >= 128 {
                self.0.push(z as u8 | 128);
                z >>= 7;
            }
            self.0.push(z as u8);
        }
        start
    }
}

fn byte(x: f32) -> u8 {
    (x.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}
fn signed(x: f32) -> u8 {
    byte(x * 0.5 + 0.5)
}
/// Dark values get finer steps.
fn root(x: f32, brightest: f32) -> u8 {
    byte((x.max(0.0) / brightest).sqrt())
}

fn flat(r: &Response) -> V3 {
    [r[0][0], r[1][0], r[2][0]]
}
/// Where the light comes from on average, as a share of it.
fn lean(r: &Response) -> V3 {
    let whole = luminance(flat(r)).max(1e-6);
    std::array::from_fn(|a| luminance([r[0][a + 1], r[1][a + 1], r[2][a + 1]]) / whole)
}

pub const BRIGHTEST_SKY: f32 = 1.0;
pub const BRIGHTEST_BOUNCE: f32 = 0.35;
pub const BRIGHTEST_GLOW: f32 = 0.5;

/// Sixteen bytes per point, the meaning of each explained in src/render/cockpit/model.ts.
fn light_bytes(light: &Light, shade: &[f32], n: usize, moving: bool) -> [u8; 16] {
    let (total, bounced, glow) = (&light.total[n], &light.bounced[n], light.glow[n]);
    if moving {
        let s = root(shade[n], 1.0);
        return [s, s, s, byte(light.open[n].max(shade[n])), 128, 128, 128, 0, s, s, s, 0, 128, 128, 128, 0];
    }
    let (sky, from) = (flat(total), lean(total));
    let (warm, toward) = (flat(bounced), lean(bounced));
    let g = glow.map(|x| root(x, BRIGHTEST_GLOW));
    [
        root(sky[0], BRIGHTEST_SKY), root(sky[1], BRIGHTEST_SKY), root(sky[2], BRIGHTEST_SKY), byte(light.open[n]),
        signed(from[0]), signed(from[1]), signed(from[2]), g[0],
        root(warm[0], BRIGHTEST_BOUNCE), root(warm[1], BRIGHTEST_BOUNCE), root(warm[2], BRIGHTEST_BOUNCE), g[1],
        signed(toward[0]), signed(toward[1]), signed(toward[2]), g[2],
    ]
}

fn pack_part(blob: &mut Blob, part: &Part, triangles: &[[u32; 3]], to_local: impl Fn(V3) -> V3, turn: impl Fn(V3) -> V3, light: impl Fn(usize) -> [u8; 16]) -> Value {
    // Renumber the corners in the order the triangles use them.
    let mut order: Vec<u32> = vec![];
    let mut number: HashMap<u32, u32> = HashMap::new();
    let mut corners = Vec::with_capacity(triangles.len() * 3);
    for v in triangles.iter().flatten() {
        corners.push(*number.entry(*v).or_insert_with(|| { order.push(*v); order.len() as u32 - 1 }));
    }
    let points: Vec<V3> = order.iter().map(|v| to_local(part.position[*v as usize])).collect();
    let mut min = [f32::MAX; 3];
    let mut max = [f32::MIN; 3];
    let mut uv_min = [f32::MAX; 2];
    let mut uv_max = [f32::MIN; 2];
    for p in &points {
        for k in 0..3 {
            min[k] = min[k].min(p[k]);
            max[k] = max[k].max(p[k]);
        }
    }
    for v in &order {
        for k in 0..2 {
            uv_min[k] = uv_min[k].min(part.uv[*v as usize][k]);
            uv_max[k] = uv_max[k].max(part.uv[*v as usize][k]);
        }
    }
    let span: V3 = std::array::from_fn(|k| (max[k] - min[k]).max(1e-6));
    let uv_span: [f32; 2] = std::array::from_fn(|k| (uv_max[k] - uv_min[k]).max(1e-6));
    let step = |x: f32| (x.clamp(0.0, 1.0) * 65535.0 + 0.5) as u16;
    let position: Vec<u16> = points.iter().flat_map(|p| (0..3).map(|k| step((p[k] - min[k]) / span[k])).collect::<Vec<_>>()).collect();
    let normal: Vec<u16> = order.iter().flat_map(|v| turn(part.normal[*v as usize]).map(|x| (x * 32767.0).round() as i16 as u16)).collect();
    let uv: Vec<u16> = order.iter().flat_map(|v| (0..2).map(|k| step((part.uv[*v as usize][k] - uv_min[k]) / uv_span[k])).collect::<Vec<_>>()).collect();
    let lit: Vec<u8> = order.iter().flat_map(|v| light(*v as usize)).collect();
    json!({
        "material": part.material, "vertices": order.len(), "triangles": triangles.len(),
        "min": min, "span": span, "uvMin": uv_min, "uvSpan": uv_span,
        "position": blob.shorts(3, &position), "normal": blob.shorts(3, &normal), "uv": blob.shorts(2, &uv),
        "light": blob.bytes(16, &lit), "index": blob.corners(corners.into_iter()),
    })
}

pub fn write(path: &str, model: &Model, light: &Light, shade: &[f32], grid: &Grid, panorama: &[[f32; 4]]) {
    let bases = bases(model);
    let mut blob = Blob(vec![]);
    let mut objects = vec![];
    for (k, object) in model.objects.iter().enumerate() {
        // Parts that turn on their own keep their own axes. The rest is written in the car's.
        let own = object.moving || object.name.starts_with("needle") || object.name == "lever";
        let (origin, axes) = if own { (object.origin, object.axes) } else { ([0.0; 3], [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]) };
        let turn = |v: V3| axes.map(|a| dot(a, v));
        let mut parts = vec![];
        for (n, part) in model.parts.iter().enumerate().filter(|(_, p)| p.object == k) {
            let behind = |t: &[u32; 3]| object.name == "cabin" && t.iter().all(|v| part.position[*v as usize][2] > BEHIND);
            let (rear, front): (Vec<_>, Vec<_>) = part.triangles.iter().copied().partition(behind);
            for (triangles, zone) in [(front, "front"), (rear, "rear")] {
                if triangles.is_empty() {
                    continue;
                }
                let mut packed = pack_part(&mut blob, part, &triangles, |p| turn(sub(p, origin)), turn, |v| light_bytes(light, shade, bases[n] + v, object.moving));
                packed["zone"] = zone.into();
                parts.push(packed);
            }
        }
        objects.push(json!({ "name": object.name, "origin": origin, "axes": axes, "moving": object.moving, "parts": parts }));
    }

    let mut layers = [vec![], vec![], vec![], vec![]];
    for p in &grid.points {
        let glow = p.glow.map(|x| root(x, BRIGHTEST_GLOW));
        layers[0].extend([root(p.sky[0], 1.0), root(p.sky[1], 1.0), root(p.sky[2], 1.0), 255]);
        layers[1].extend([signed(p.sky_from[0]), signed(p.sky_from[1]), signed(p.sky_from[2]), glow[0]]);
        layers[2].extend([root(p.bounce[0], BRIGHTEST_BOUNCE), root(p.bounce[1], BRIGHTEST_BOUNCE), root(p.bounce[2], BRIGHTEST_BOUNCE), glow[1]]);
        layers[3].extend([signed(p.bounce_from[0]), signed(p.bounce_from[1]), signed(p.bounce_from[2]), glow[2]]);
    }
    let layers: Vec<usize> = layers.iter().map(|l| blob.bytes(4, l)).collect();
    let picture: Vec<u8> = panorama.iter().flat_map(|p| [root(p[0], BRIGHTEST_BOUNCE), root(p[1], BRIGHTEST_BOUNCE), root(p[2], BRIGHTEST_BOUNCE), byte(p[3])]).collect();

    // How the bounced light around the driver changes as the sun moves around the car.
    let (mut warm, mut toward) = ([0.0; 3], [0.0; 3]);
    let mut count = 0.0;
    for (n, part) in model.parts.iter().enumerate() {
        for (i, p) in part.position.iter().enumerate().filter(|(_, p)| !part.thin && crate::mesh::in_view(**p)) {
            let _ = p;
            let b = &light.bounced[bases[n] + i];
            warm = add(warm, flat(b));
            toward = add(toward, scale(lean(b), luminance(flat(b))));
            count += 1.0;
        }
    }
    let header = json!({
        "eye": model.eye, "mirrors": model.mirrors, "objects": objects,
        "brightest": { "sky": BRIGHTEST_SKY, "bounce": BRIGHTEST_BOUNCE, "glow": BRIGHTEST_GLOW },
        "bounce": { "color": scale(warm, 1.0 / count), "toward": scale(toward, 1.0 / luminance(warm).max(1e-6)) },
        "grid": { "min": grid.min, "step": grid.step, "size": grid.size, "layers": layers },
        "panorama": { "width": PANORAMA.0, "height": PANORAMA.1, "roughness": ROUGHNESS, "center": PANORAMA_AT, "pixels": blob.bytes(4, &picture) },
    });
    let text = serde_json::to_vec(&header).unwrap();
    let mut zip = flate2::write::GzEncoder::new(vec![], flate2::Compression::best());
    zip.write_all(&(text.len() as u32).to_le_bytes()).unwrap();
    zip.write_all(&text).unwrap();
    zip.write_all(&blob.0).unwrap();
    let out = zip.finish().unwrap();
    let count = |f: &dyn Fn(&Value) -> u64| objects.iter().flat_map(|o| o["parts"].as_array().unwrap()).map(f).sum::<u64>();
    println!("{path}: {:.2} MB from {:.1} MB, {} points, {} triangles", out.len() as f64 / 1e6, blob.0.len() as f64 / 1e6, count(&|p| p["vertices"].as_u64().unwrap()), count(&|p| p["triangles"].as_u64().unwrap()));
    std::fs::write(path, out).unwrap();
}
