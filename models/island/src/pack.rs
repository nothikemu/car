//! Writes everything into one file: a JSON header, then numbers, all of it gzipped.

use crate::cover::Cover;
use crate::grid::Grid;
use crate::places::{Place, Rail};
use crate::roads::{Joint, Road};
use flate2::{write::GzEncoder, Compression};
use serde_json::json;
use std::io::Write;
use std::path::Path;

/// Heights are stored in steps of 2 cm, from this level up.
const LOWEST: f64 = -60.0;
const FINE: f64 = 0.02;

struct Parts {
    data: Vec<u8>,
    list: serde_json::Map<String, serde_json::Value>,
}

impl Parts {
    fn add(&mut self, name: &str, bytes: Vec<u8>) {
        while self.data.len() % 4 != 0 {
            self.data.push(0);
        }
        self.list.insert(name.into(), json!([self.data.len(), bytes.len()]));
        self.data.extend(bytes);
    }
}

/// Each value as its difference from what its neighbors suggest, low bytes apart from high ones. Packs far better.
fn plane(n: usize, v: impl Fn(usize) -> i32, wide: bool) -> Vec<u8> {
    let at = |i: isize, j: isize| if i < 0 || j < 0 { 0 } else { v(j as usize * n + i as usize) };
    let mut low = Vec::with_capacity(n * n);
    let mut high = Vec::with_capacity(n * n);
    for j in 0..n as isize {
        for i in 0..n as isize {
            let guess = at(i - 1, j) + at(i, j - 1) - at(i - 1, j - 1);
            let d = v(j as usize * n + i as usize) - guess;
            // Small changes of either sign become small numbers.
            let folded = ((d << 1) ^ (d >> 31)) as u32;
            low.push(folded as u8);
            high.push((folded >> 8) as u8);
        }
    }
    if wide {
        low.extend(high);
    }
    low
}

fn floats(v: impl Iterator<Item = f64>) -> Vec<u8> {
    v.flat_map(|v| (v as f32).to_le_bytes()).collect()
}

pub fn pack(path: &Path, land: &Grid, cover: &Cover, roads: &[Road], rails: &[Rail], places: &[Place]) -> usize {
    let mut parts = Parts { data: vec![], list: Default::default() };
    parts.add("land", plane(land.n, |k| ((land.v[k] as f64 - LOWEST) / FINE).round().clamp(0.0, 65535.0) as i32, true));
    parts.add("woods", plane(cover.woods.n, |k| (cover.woods.v[k] * 63.0).round() as i32, false));
    parts.add("lush", plane(cover.lush.n, |k| (cover.lush.v[k] * 63.0).round() as i32, false));
    parts.add("fields", cover.fields.clone());
    let all = || roads.iter().flat_map(|r| &r.p);
    parts.add("line", floats(all().flat_map(|p| [p.x, p.z, p.y, p.bank])));
    parts.add("sides", floats(all().flat_map(|p| [p.half, p.flat, p.cut[0], p.cut[1], p.fill[0], p.fill[1]])));
    parts.add("bridge", all().map(|p| p.bridge as u8).collect());
    parts.add("places", floats(places.iter().flat_map(|p| [p.x, p.z, p.y, p.heading, p.wide, p.deep, p.floors as f64, p.seed as f64])));

    let joint = |j: &Option<Joint>| j.map(|j| json!([j.road, j.s, j.side]));
    let header = json!({
        "land": { "n": land.n, "cell": land.cell, "lowest": LOWEST, "step": FINE },
        "cover": { "n": cover.woods.n, "cell": cover.woods.cell, "levels": 63 },
        "roads": roads.iter().map(|r| json!({
            "name": r.name, "kind": format!("{:?}", r.kind).to_lowercase(), "closed": r.closed, "points": r.p.len(), "start": joint(&r.start), "end": joint(&r.end),
        })).collect::<Vec<_>>(),
        "rails": rails.iter().map(|r| json!([r.road, r.side, r.from, r.to, r.kind])).collect::<Vec<_>>(),
        "places": places.iter().map(|p| format!("{:?}", p.thing).to_lowercase()).collect::<Vec<_>>(),
        "parts": parts.list,
    })
    .to_string();
    let mut header = header.into_bytes();
    while (header.len() + 4) % 4 != 0 {
        header.push(b' ');
    }
    let mut out = GzEncoder::new(vec![], Compression::best());
    out.write_all(&(header.len() as u32).to_le_bytes()).unwrap();
    out.write_all(&header).unwrap();
    out.write_all(&parts.data).unwrap();
    let bytes = out.finish().unwrap();
    std::fs::write(path, &bytes).unwrap();
    bytes.len()
}
