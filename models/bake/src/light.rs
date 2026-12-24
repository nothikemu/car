//! Works out how light arrives at every corner of the model.
//!
//! For each point it answers: if the world outside shines with brightness L(w) from direction w, how brightly is this
//! point lit? The answer is kept to first order, as `flat` (light from everywhere) plus `lean` (how it changes with
//! direction), for each color. The game multiplies that by today's sky and sun, so one bake serves day and night.

use crate::bvh::Bvh;
use crate::math::*;
use crate::mesh::{Model, Part};

/// Response of one point to light from outside: red, green and blue, each flat and along x, y and z.
pub type Response = [[f32; 4]; 3];

pub struct Light {
    /// Everything, and the share that arrived after at least one bounce inside the cabin.
    pub total: Vec<Response>,
    pub bounced: Vec<Response>,
    /// Light from the dials, the screen and the light strips.
    pub glow: Vec<[f32; 3]>,
    /// 1 in the open, falling toward 0 in creases and under parts closer than `NEAR`.
    pub open: Vec<f32>,
}

/// What a ray can land on: which part and which of its triangles, or the bare shell.
#[derive(Clone, Copy)]
pub struct Target {
    pub part: u32,
    pub triangle: u32,
}
pub const SHELL: u32 = u32::MAX;
pub const DRIVER: u32 = u32::MAX - 1;

const NEAR: f32 = 0.07;
pub const BOUNCES: usize = 5;
/// Rays start this far off the surface, so they do not hit it.
const LIFT: f32 = 0.0004;

#[derive(Clone, Copy)]
struct Landing {
    corners: [u32; 3],
    u: u8,
    v: u8,
    ray: u16,
    part: u16,
}

struct First {
    direct: Response,
    glow: [f32; 3],
    open: f32,
    all: f32,
    coarse: bool,
    landings: Vec<Landing>,
}

pub struct World {
    pub bvh: Bvh,
    pub targets: Vec<Target>,
}

/// Everything solid. `include` can leave parts out, and `arms` the driver's arms.
pub fn world(model: &Model, arms: bool, include: impl Fn(&Part) -> bool) -> World {
    let mut corners = vec![];
    let mut targets = vec![];
    for (k, part) in model.parts.iter().enumerate().filter(|(_, p)| !p.thin && include(p)) {
        for (i, t) in part.triangles.iter().enumerate() {
            corners.push(t.map(|v| part.position[v as usize]));
            targets.push(Target { part: k as u32, triangle: i as u32 });
        }
    }
    let mut soups = vec![(&model.shell, SHELL), (&model.head, DRIVER)];
    if arms {
        soups.push((&model.arms, DRIVER));
    }
    for (soup, part) in soups {
        for t in soup {
            corners.push(*t);
            targets.push(Target { part, triangle: 0 });
        }
    }
    World { bvh: Bvh::new(&corners, |_| true), targets }
}

/// Where each part's points start in the long lists.
pub fn bases(model: &Model) -> Vec<usize> {
    let mut at = 0;
    model.parts.iter().map(|p| { let start = at; at += p.position.len(); start }).collect()
}

/// Marks the points the driver can see from where the head may move to.
pub fn sight(model: &mut Model, world: &World) {
    let eye = model.eye;
    // The last one leans between the seats to look back.
    let heads = [eye, add(eye, [0.07, 0.02, -0.05]), add(eye, [-0.07, -0.05, 0.03]), add(eye, [0.17, 0.0, 0.12])];
    for part in &mut model.parts {
        let mut seen = vec![false; part.position.len()];
        parallel(&mut seen, 512, |i| {
            let start = add(part.position[i], scale(part.normal[i], LIFT));
            crate::mesh::in_view(start)
                && heads.iter().any(|head| {
                    let to = sub(*head, start);
                    dot(to, part.normal[i]) > -0.02 && world.bvh.trace(start, unit(to), length(to)).is_none()
                })
        });
        part.seen = seen;
    }
}

/// A small piece of something that shines by itself.
pub struct Spark {
    at: V3,
    normal: V3,
    area: f32,
    lamp: usize,
}

/// Dials, screens and light strips as many small pieces, spread evenly over their surfaces. They are far too thin and
/// small to be found by rays sent out in fixed directions, so every point looks at them one by one instead.
pub fn sparks(model: &Model) -> Vec<Spark> {
    const COUNTS: [usize; 3] = [66, 28, 150];
    let mut out = vec![];
    for (lamp, count) in COUNTS.iter().enumerate() {
        let mut pieces = vec![];
        let mut total = 0.0;
        for part in model.parts.iter().filter(|p| p.glow == Some(lamp)) {
            for t in &part.triangles {
                let [a, b, c] = t.map(|v| part.position[v as usize]);
                let normal = cross(sub(b, a), sub(c, a));
                let area = length(normal) / 2.0;
                if area > 1e-10 {
                    total += area;
                    pieces.push((total, a, b, c, unit(normal)));
                }
            }
        }
        for i in 0..*count {
            let goal = (i as f32 + 0.5) / *count as f32 * total;
            let (_, a, b, c, normal) = pieces[pieces.partition_point(|p| p.0 < goal).min(pieces.len() - 1)];
            let (mut u, mut v) = ((i as f32 * 0.7548777).fract(), (i as f32 * 0.5698403).fract());
            if u + v > 1.0 {
                (u, v) = (1.0 - u, 1.0 - v);
            }
            let at = add(add(scale(a, 1.0 - u - v), scale(b, u)), scale(c, v));
            out.push(Spark { at, normal, area: total / *count as f32, lamp });
        }
    }
    out
}

/// Share of a point's view that each lamp fills, seen from a surface with this normal, or from all around without one.
pub fn sparkle(world: &World, sparks: &[Spark], at: V3, normal: Option<V3>, every: usize) -> [f32; 3] {
    let mut out = [0.0; 3];
    for s in sparks.iter().step_by(every) {
        let to = sub(s.at, at);
        let far = dot(to, to);
        let toward = scale(to, 1.0 / far.sqrt().max(1e-6));
        // Thin tubes shine all around, faces mostly forward.
        let shining = if s.lamp == 2 { 0.7 } else { -dot(toward, s.normal) };
        let facing = normal.map_or(0.25, |n| dot(n, toward));
        if shining <= 0.0 || facing <= 0.0 {
            continue;
        }
        // Up close a piece is not a point. Spreading it out keeps bright dots from forming along a strip.
        let share = every as f32 * s.area * shining * facing / (std::f32::consts::PI * (far + s.area * 3.0));
        if share < 2e-6 {
            continue;
        }
        let reach = far.sqrt() - 0.004;
        if reach <= 0.0 || world.bvh.trace(at, toward, reach).is_none() {
            out[s.lamp] += share;
        }
    }
    out
}

pub fn solve(model: &Model, world: &World, rays: usize, bounces: usize) -> Light {
    let bases = bases(model);
    let owner: Vec<(usize, usize)> = model.parts.iter().enumerate().flat_map(|(k, p)| (0..p.position.len()).map(move |i| (k, i))).collect();
    let directions = sphere(rays);
    let lamps = sparks(model);
    let weight = 4.0 / rays as f32; // 4 pi of sphere, times 1/pi for a matte surface

    // Whole neighborhoods look in the same direction at once: their rays run through the same parts of the tree.
    // Points out of the driver's sight make do with every third direction.
    const GROUP: usize = 128;
    let mut groups: Vec<Vec<First>> = (0..owner.len().div_ceil(GROUP)).map(|_| vec![]).collect();
    parallel(&mut groups, 1, |g| {
        let members = &owner[g * GROUP..owner.len().min((g + 1) * GROUP)];
        let mut out: Vec<First> = members.iter().map(|_| First { direct: [[0.0; 4]; 3], glow: [0.0; 3], open: 0.0, all: 0.0, landings: vec![], coarse: false }).collect();
        for (f, (k, i)) in out.iter_mut().zip(members) {
            f.coarse = !model.parts[*k].seen[*i];
        }
        for (r, w) in directions.iter().enumerate() {
            for (f, (k, i)) in out.iter_mut().zip(members) {
                let part = &model.parts[*k];
                let normal = part.normal[*i];
                let facing = dot(normal, *w);
                if facing <= 0.0 || (f.coarse && r % 3 != 0) {
                    continue;
                }
                let share = facing * if f.coarse { 3.0 * weight } else { weight };
                f.all += share;
                let start = add(part.position[*i], scale(normal, LIFT));
                match world.bvh.trace(start, *w, 20.0) {
                    None => {
                        f.open += share;
                        for c in &mut f.direct {
                            c[0] += share;
                            for a in 0..3 {
                                c[a + 1] += share * w[a];
                            }
                        }
                    }
                    Some(hit) => {
                        f.open += share * (hit.distance / NEAR).min(1.0);
                        let target = world.targets[hit.triangle as usize];
                        if hit.back || target.part >= DRIVER {
                            continue;
                        }
                        let other = &model.parts[target.part as usize];
                        let base = bases[target.part as usize] as u32;
                        f.landings.push(Landing {
                            corners: other.triangles[target.triangle as usize].map(|v| v + base),
                            u: (hit.u * 255.0) as u8,
                            v: (hit.v * 255.0) as u8,
                            ray: r as u16,
                            part: target.part as u16,
                        });
                    }
                }
            }
        }
        for (f, (k, i)) in out.iter_mut().zip(members) {
            f.open /= f.all.max(1e-6);
            if bounces > 0 {
                let part = &model.parts[*k];
                let start = add(part.position[*i], scale(part.normal[*i], LIFT));
                f.glow = sparkle(world, &lamps, start, Some(part.normal[*i]), if f.coarse { 5 } else { 1 });
                // The lamps themselves are not lit by each other worth mentioning.
                if part.glow.is_some() {
                    f.glow = [0.0; 3];
                }
            }
        }
        out
    });
    let first: Vec<First> = groups.into_iter().flatten().collect();

    let mut total: Vec<Response> = first.iter().map(|f| f.direct).collect();
    let mut glow: Vec<[f32; 3]> = first.iter().map(|f| f.glow).collect();
    for _ in 0..bounces {
        let mut next = vec![([[0f32; 4]; 3], [0f32; 3]); total.len()];
        parallel(&mut next, 256, |n| {
            let (k, i) = owner[n];
            let normal = model.parts[k].normal[i];
            let f = &first[n];
            let mut light = f.direct;
            let mut lamp = f.glow;
            for l in &f.landings {
                let share = dot(normal, directions[l.ray as usize]) * if f.coarse { 3.0 * weight } else { weight };
                let (u, v) = (l.u as f32 / 255.0, l.v as f32 / 255.0);
                let parts = [1.0 - u - v, u, v];
                let albedo = model.parts[l.part as usize].albedo;
                for (corner, p) in l.corners.iter().zip(parts) {
                    let from = &total[*corner as usize];
                    for c in 0..3 {
                        for a in 0..4 {
                            light[c][a] += share * albedo[c] * p * from[c][a];
                        }
                    }
                    let g = &glow[*corner as usize];
                    for c in 0..3 {
                        lamp[c] += share * luminance(albedo) * p * g[c];
                    }
                }
            }
            (light, lamp)
        });
        for (n, (l, g)) in next.into_iter().enumerate() {
            total[n] = l;
            glow[n] = g;
        }
    }
    let bounced = total
        .iter()
        .zip(&first)
        .map(|(t, f)| std::array::from_fn(|c| std::array::from_fn(|a| t[c][a] - f.direct[c][a])))
        .collect();
    Light { total, bounced, glow, open: first.iter().map(|f| f.open).collect() }
}

/// How open each point of the moving parts is when only they are in the way.
pub fn self_shade(model: &Model, rays: usize) -> Vec<f32> {
    let mut corners = vec![];
    for part in model.parts.iter().filter(|p| model.objects[p.object].moving && !p.thin) {
        corners.extend(part.triangles.iter().map(|t| t.map(|v| part.position[v as usize])));
    }
    let bvh = Bvh::new(&corners, |_| true);
    let owner: Vec<(usize, usize)> = model.parts.iter().enumerate().flat_map(|(k, p)| (0..p.position.len()).map(move |i| (k, i))).collect();
    let directions = sphere(rays);
    let mut out = vec![1f32; owner.len()];
    parallel(&mut out, 256, |n| {
        let (k, i) = owner[n];
        let part = &model.parts[k];
        if !model.objects[part.object].moving {
            return 1.0;
        }
        let start = add(part.position[i], scale(part.normal[i], LIFT));
        let (mut open, mut all) = (0.0, 0.0);
        for w in &directions {
            let facing = dot(part.normal[i], *w);
            if facing > 0.0 {
                all += facing;
                open += facing * bvh.trace(start, *w, 0.5).map_or(1.0, |h| (h.distance / 0.25).min(1.0));
            }
        }
        open / all
    });
    out
}
