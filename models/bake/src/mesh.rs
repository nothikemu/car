//! Reads what models/cockpit/build.py wrote, and cuts big triangles so light can change across them.

use crate::math::*;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
struct Header {
    eye: V3,
    mirrors: serde_json::Value,
    objects: Vec<ObjectIn>,
    materials: HashMap<String, MaterialIn>,
    shell: Soup,
    /// What the game does not draw, or draws elsewhere, but light has to get around: the driver's head, and both arms.
    head: Soup,
    arms: Soup,
}
#[derive(Deserialize)]
struct ObjectIn {
    name: String,
    origin: V3,
    axes: [V3; 3],
    parts: Vec<PartIn>,
}
#[derive(Deserialize)]
struct PartIn {
    material: String,
    vertices: usize,
    triangles: usize,
    position: usize,
    normal: usize,
    uv: usize,
    index: usize,
}
#[derive(Deserialize)]
struct MaterialIn {
    albedo: V3,
    thin: bool,
    glow: Option<String>,
}
#[derive(Deserialize)]
struct Soup {
    triangles: usize,
    position: usize,
}

pub struct Object {
    pub name: String,
    pub origin: V3,
    pub axes: [V3; 3],
    /// Turns with the steering wheel, so its light cannot be worked out once and for all.
    pub moving: bool,
}

/// All triangles of one material in one object. Positions and normals are in the car's frame.
pub struct Part {
    /// Which points the driver can see. Filled in by `light::sight`.
    pub seen: Vec<bool>,
    pub object: usize,
    pub material: String,
    pub albedo: V3,
    pub thin: bool,
    pub glow: Option<usize>,
    pub position: Vec<V3>,
    pub normal: Vec<V3>,
    pub uv: Vec<[f32; 2]>,
    pub triangles: Vec<[u32; 3]>,
}

pub struct Model {
    pub eye: V3,
    /// Passed on to the game as it is.
    pub mirrors: serde_json::Value,
    pub objects: Vec<Object>,
    pub parts: Vec<Part>,
    pub shell: Vec<[V3; 3]>,
    pub head: Vec<[V3; 3]>,
    pub arms: Vec<[V3; 3]>,
}

pub const GLOWS: [&str; 3] = ["cluster", "screen", "strip"];

fn floats(data: &[u8], at: usize, count: usize) -> Vec<f32> {
    data[at..at + count * 4].chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect()
}
fn triples(data: &[u8], at: usize, count: usize) -> Vec<V3> {
    floats(data, at, count * 3).chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect()
}

pub fn load(path: &str) -> Model {
    let file = std::fs::read(path).expect("run models/cockpit/build.py first");
    let length = u32::from_le_bytes(file[..4].try_into().unwrap()) as usize;
    let header: Header = serde_json::from_slice(&file[4..4 + length]).unwrap();
    let data = &file[4 + length..];

    let soup = |s: &Soup| triples(data, s.position, s.triangles * 3).chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
    let mut objects = vec![];
    let mut parts = vec![];
    for o in &header.objects {
        let turn = |v: V3| add(add(scale(o.axes[0], v[0]), scale(o.axes[1], v[1])), scale(o.axes[2], v[2]));
        for p in &o.parts {
            let m = &header.materials[&p.material];
            parts.push(Part {
                seen: vec![],
                object: objects.len(),
                material: p.material.clone(),
                albedo: m.albedo,
                thin: m.thin,
                glow: m.glow.as_ref().and_then(|g| GLOWS.iter().position(|x| x == g)),
                position: triples(data, p.position, p.vertices).into_iter().map(|v| add(o.origin, turn(v))).collect(),
                normal: triples(data, p.normal, p.vertices).into_iter().map(|v| unit(turn(v))).collect(),
                uv: floats(data, p.uv, p.vertices * 2).chunks_exact(2).map(|c| [c[0], c[1]]).collect(),
                triangles: data[p.index..p.index + p.triangles * 12]
                    .chunks_exact(12)
                    .map(|c| [0, 4, 8].map(|k| u32::from_le_bytes(c[k..k + 4].try_into().unwrap())))
                    .collect(),
            });
        }
        let moving = o.name == "steering_wheel" || o.name.starts_with("paddle");
        objects.push(Object { name: o.name.clone(), origin: o.origin, axes: o.axes, moving });
    }
    Model { eye: header.eye, mirrors: header.mirrors, objects, parts, shell: soup(&header.shell), head: soup(&header.head), arms: soup(&header.arms) }
}

/// Whether a point is where the driver may look with a turned head: anywhere but the footwells and the far back.
pub fn in_view(p: V3) -> bool {
    p[2] < 0.95 && p[1] > 0.40
}

fn spot(p: V3) -> [i32; 3] {
    p.map(|x| (x * 1e5).round() as i32)
}
type Edge = ([i32; 3], [i32; 3]);
fn edge(a: V3, b: V3) -> Edge {
    let (a, b) = (spot(a), spot(b));
    if a < b { (a, b) } else { (b, a) }
}

/// Cuts every edge that `long` picks, in all parts at once so neighbors keep matching corners. Returns whether any were.
pub fn refine(parts: &mut [Part], long: impl Fn(usize, &Part, usize, usize) -> bool) -> bool {
    let mut cuts: HashSet<Edge> = HashSet::new();
    for (k, part) in parts.iter().enumerate().filter(|(_, p)| !p.thin) {
        for t in &part.triangles {
            for i in 0..3 {
                let (a, b) = (t[i] as usize, t[(i + 1) % 3] as usize);
                if long(k, part, a, b) {
                    cuts.insert(edge(part.position[a], part.position[b]));
                }
            }
        }
    }
    if cuts.is_empty() {
        return false;
    }
    for part in parts.iter_mut().filter(|p| !p.thin) {
        let mut middles: HashMap<(u32, u32), u32> = HashMap::new();
        let mut out = Vec::with_capacity(part.triangles.len());
        for t in std::mem::take(&mut part.triangles) {
            let mut mid = [u32::MAX; 3];
            for i in 0..3 {
                let (a, b) = (t[i], t[(i + 1) % 3]);
                if !cuts.contains(&edge(part.position[a as usize], part.position[b as usize])) {
                    continue;
                }
                mid[i] = *middles.entry((a.min(b), a.max(b))).or_insert_with(|| {
                    let (a, b) = (a as usize, b as usize);
                    part.position.push(scale(add(part.position[a], part.position[b]), 0.5));
                    part.normal.push(unit(add(part.normal[a], part.normal[b])));
                    part.uv.push([(part.uv[a][0] + part.uv[b][0]) / 2.0, (part.uv[a][1] + part.uv[b][1]) / 2.0]);
                    part.position.len() as u32 - 1
                });
            }
            let cut = mid.map(|m| m != u32::MAX);
            match cut.iter().filter(|c| **c).count() {
                0 => out.push(t),
                3 => out.extend([[t[0], mid[0], mid[2]], [mid[0], t[1], mid[1]], [mid[2], mid[1], t[2]], [mid[0], mid[1], mid[2]]]),
                1 => {
                    let i = cut.iter().position(|c| *c).unwrap();
                    let (a, b, c) = (t[i], t[(i + 1) % 3], t[(i + 2) % 3]);
                    out.extend([[a, mid[i], c], [mid[i], b, c]]);
                }
                _ => {
                    // Edge i is whole. The corner across from it comes off, and the rest splits along its shorter diagonal.
                    let i = cut.iter().position(|c| !*c).unwrap();
                    let (a, b, c) = (t[i], t[(i + 1) % 3], t[(i + 2) % 3]);
                    let (bc, ca) = (mid[(i + 1) % 3], mid[(i + 2) % 3]);
                    out.push([bc, c, ca]);
                    let span = |x: u32, y: u32| length(sub(part.position[x as usize], part.position[y as usize]));
                    if span(a, bc) < span(b, ca) {
                        out.extend([[a, b, bc], [a, bc, ca]]);
                    } else {
                        out.extend([[a, b, ca], [b, bc, ca]]);
                    }
                }
            }
        }
        part.triangles = out;
    }
    true
}

/// Turns every separate piece so that its front is the side people see. Shapes come out of the modelling tools facing
/// either way, and the game does not draw backs. `views` are points in the open air of the cabin.
pub fn face_outward(model: &mut Model, views: &[V3]) -> usize {
    let mut turned = 0;
    let directions = sphere(16_000);
    for thin in [false, true] {
        // Pieces: triangles joined by corners in the same spot.
        let mut corners = vec![];
        let mut origin = vec![];
        let mut parent: Vec<u32> = vec![];
        fn root(parent: &mut [u32], mut i: u32) -> u32 {
            while parent[i as usize] != i {
                parent[i as usize] = parent[parent[i as usize] as usize];
                i = parent[i as usize];
            }
            i
        }
        for (k, part) in model.parts.iter().enumerate().filter(|(_, p)| p.thin == thin && !p.material.starts_with("w")) {
            let mut spots: HashMap<[i32; 3], u32> = HashMap::new();
            for (i, t) in part.triangles.iter().enumerate() {
                let id = parent.len() as u32;
                parent.push(id);
                for v in t {
                    let first = *spots.entry(spot(part.position[*v as usize])).or_insert(id);
                    let (a, b) = (root(&mut parent, first), root(&mut parent, id));
                    parent[b as usize] = a;
                }
                corners.push(t.map(|v| part.position[v as usize]));
                origin.push((k, i));
            }
        }
        let bvh = crate::bvh::Bvh::new(&corners, |_| true);
        let mut votes: Vec<Vec<(u32, bool)>> = views.iter().map(|_| vec![]).collect();
        parallel(&mut votes, 1, |v| directions.iter().filter_map(|w| bvh.trace(views[v], *w, 20.0)).map(|h| (h.triangle, h.back)).collect());
        let mut tally: HashMap<u32, i32> = HashMap::new();
        for (triangle, back) in votes.into_iter().flatten() {
            *tally.entry(root(&mut parent, triangle)).or_default() += if back { -1 } else { 1 };
        }
        let mut flipped: HashSet<(usize, u32)> = HashSet::new();
        for (n, (k, i)) in origin.iter().enumerate() {
            if tally.get(&root(&mut parent, n as u32)).is_some_and(|t| *t < 0) {
                let part = &mut model.parts[*k];
                part.triangles[*i].swap(1, 2);
                turned += 1;
                for v in part.triangles[*i] {
                    if flipped.insert((*k, v)) {
                        part.normal[v as usize] = scale(part.normal[v as usize], -1.0);
                    }
                }
            }
        }
    }
    turned
}
