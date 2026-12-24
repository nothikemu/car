//! Turns models/build/cockpit.raw into models/cockpit.bin, with the light inside the cabin worked out for every point.
//!
//!     cargo run --release --manifest-path models/bake/Cargo.toml

mod bvh;
mod light;
mod math;
mod mesh;
mod pack;
mod probes;

use math::*;
use std::time::Instant;

/// Longest edge where the driver looks and elsewhere, in meters.
const FINE: f32 = 0.022;
const COARSE: f32 = 0.06;
/// Where light changes this much along an edge longer than `TINY`, cut it.
const STEP: f32 = 0.11;
const TINY: f32 = 0.0075;

fn main() {
    let rays: usize = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(640);
    let start = Instant::now();
    let mut model = mesh::load("models/build/cockpit.raw");
    let size = |m: &mesh::Model| m.parts.iter().map(|p| p.position.len()).sum::<usize>();
    let say = |what: &str| println!("{:5.1} s  {what}", start.elapsed().as_secs_f32());

    // The driver's head, the passenger's, between the seats, and either side of the wheel.
    let e = model.eye;
    let views = [e, [0.37, e[1], e[2]], [0.0, 0.95, 0.1], [0.0, 0.95, 0.75], [-0.62, 0.85, 0.05], [-0.1, 0.8, -0.05], [-0.55, 0.95, -0.12], [0.5, 0.75, -0.05]];
    let turned = mesh::face_outward(&mut model, &views);
    say(&format!("turned {turned} triangles to face the cabin"));

    let see = |model: &mut mesh::Model| {
        let world = light::world(model, true, |_| true);
        light::sight(model, &world);
        world
    };
    for limit in [2.0 * FINE, FINE] {
        see(&mut model);
        for _ in 0..12 {
            let more = mesh::refine(&mut model.parts, |_, part, a, b| {
                let seen = part.seen.get(a).copied().unwrap_or(true) || part.seen.get(b).copied().unwrap_or(true);
                length(sub(part.position[a], part.position[b])) > if seen { limit } else { COARSE }
            });
            if !more {
                break;
            }
        }
    }
    say(&format!("cut to even pieces, {} points", size(&model)));

    // A quick look with few rays shows where shadows need more points.
    for _ in 0..2 {
        let world = see(&mut model);
        let rough = light::solve(&model, &world, 72, 0);
        let bases = light::bases(&model);
        mesh::refine(&mut model.parts, |k, part, a, b| {
            let (p, q) = (part.position[a], part.position[b]);
            let change = (rough.total[bases[k] + a][1][0].sqrt() - rough.total[bases[k] + b][1][0].sqrt()).abs();
            (part.seen[a] || part.seen[b]) && length(sub(p, q)) > TINY && change > STEP
        });
    }
    say(&format!("added detail at shadows, {} points", size(&model)));

    let everything = see(&mut model);
    check_facing(&model, &everything);
    let light = light::solve(&model, &everything, rays, light::BOUNCES);
    say("light solved");
    let shade = light::self_shade(&model, rays / 2);
    let moving: Vec<bool> = model.objects.iter().map(|o| o.moving).collect();
    // The air around things that move: without them, or they would stand in their own light.
    let still = light::world(&model, false, |p| !moving[p.object]);
    let grid = probes::grid(&model, &still, &light, rays);
    let panorama = probes::panorama(&model, &still, &light);
    say("probes and reflections done");
    pack::write("models/cockpit.bin", &model, &light, &shade, &grid, &panorama);
    say("packed");
}

/// Parts seen from behind would be invisible in the game. Lists any the driver could catch sight of.
fn check_facing(model: &mesh::Model, world: &light::World) {
    let mut wrong = std::collections::BTreeMap::new();
    for w in sphere(40_000) {
        if let Some(hit) = world.bvh.trace(model.eye, w, 20.0) {
            let target = world.targets[hit.triangle as usize];
            if hit.back && target.part < light::DRIVER {
                let part = &model.parts[target.part as usize];
                let at = add(model.eye, scale(w, hit.distance));
                let entry = wrong.entry(format!("{} {}", model.objects[part.object].name, part.material)).or_insert((0, at));
                entry.0 += 1;
            }
        }
    }
    for (name, (count, at)) in wrong {
        println!("        facing away: {name}, {count} of 40000 looks, such as at {at:.2?}");
    }
}
