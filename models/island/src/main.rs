//! Makes the island: its land, its roads and what stands where. How to run it stands in models/README.md.

mod cover;
mod erode;
mod grid;
mod noise;
mod pack;
mod places;
mod plan;
mod preview;
mod roads;
mod shape;

use grid::{smoothstep, Grid};
use std::path::{Path, PathBuf};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let out = Path::new(args.get(1).map_or("models", |s| s.as_str()));
    let looks = args.get(2).map(|s| s.to_string());
    let started = Instant::now();
    let say = |what: &str| eprintln!("{:6.1} s  {what}", started.elapsed().as_secs_f64());

    // Rain takes half a minute, so its work is kept while only the roads change.
    let kept = looks.as_ref().map(|dir| Path::new(dir).join("land.raw"));
    let land = kept.as_ref().and_then(read).unwrap_or_else(|| {
        let land = land(&say);
        if let Some(path) = &kept {
            std::fs::write(path, land.v.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).unwrap();
        }
        land
    });
    let shore = land.distance_to_zero();
    let mut plan = plan::Plan { land: &land, router: roads::Router::new(&land, &shore), roads: vec![], say: &say, kept: looks.as_ref().map(PathBuf::from) };
    plan.build();
    let roads = plan.roads;
    let carved = roads::carve(&land, &roads);
    say("roads cut into the land");
    let rails = places::rails(&roads, &carved);
    let mut builder = places::Builder { roads: &roads, land: &carved, shore: &shore, places: vec![] };
    builder.build();
    let places = builder.places;
    say(&format!("{} rails, {:.1} km; {} buildings", rails.len(), rails.iter().map(|r| r.to - r.from).sum::<f64>() / 1000.0, places.len()));
    let cover = cover::cover(&carved, &places);
    let size = pack::pack(&out.join("island.bin"), &carved, &cover, &roads, &rails, &places);
    say(&format!("packed into {:.1} MB", size as f64 / 1e6));

    if let Some(dir) = &looks {
        let mut picture = preview::relief(&carved, 2048);
        for road in &roads {
            let color = match road.kind {
                roads::Kind::Highway => [255, 90, 60],
                roads::Kind::Coast => [255, 200, 60],
                roads::Kind::Pass => [255, 255, 255],
                roads::Kind::Dirt => [200, 130, 70],
                roads::Kind::Runway => [220, 120, 255],
                _ => [200, 220, 255],
            };
            for p in &road.p {
                picture.dot(p.x, p.z, 2.0 * shape::HALF, 1, if p.bridge { [255, 0, 255] } else { color });
            }
        }
        for p in &places {
            picture.dot(p.x, p.z, 2.0 * shape::HALF, 1, [255, 60, 200]);
        }
        picture.save(&Path::new(dir).join("land.png"));
        let mut picture = preview::relief(&carved, 2048);
        for (k, px) in picture.px.iter_mut().enumerate() {
            let (x, z) = (carved.x(k % 2048), carved.x(k / 2048));
            let (w, l, f) = (cover.woods.sample(x, z), cover.lush.sample(x, z), cover.fields[k]);
            if carved.v[k] > 0.0 {
                let light = px[1] as f64 / 125.0;
                let ground = [150.0 - 75.0 * l, 135.0 - 5.0 * l, 80.0 - 25.0 * l];
                let crop = [[0.0; 3], [150.0, 170.0, 80.0], [210.0, 185.0, 90.0], [120.0, 90.0, 60.0], [100.0, 140.0, 60.0], [140.0, 110.0, 170.0], [185.0, 175.0, 110.0], [160.0, 160.0, 90.0]][(f & 7) as usize];
                let base = if f > 0 { crop } else { ground };
                *px = [0, 1, 2].map(|m| ((base[m] * (1.0 - w) + [38.0, 62.0, 30.0][m] * w) * light).clamp(0.0, 255.0) as u8);
            }
        }
        picture.save(&Path::new(dir).join("cover.png"));
    }
    say("done");
}

fn read(path: &PathBuf) -> Option<Grid> {
    let bytes = std::fs::read(path).ok()?;
    let v: Vec<f32> = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    let n = (v.len() as f64).sqrt() as usize;
    Some(Grid { n, cell: 2.0 * shape::HALF / n as f64, v })
}

/// The land without roads, 4 m between points.
fn land(say: &dyn Fn(&str)) -> Grid {
    // Rain works on a coarse map first, then on finer ones, so that big valleys and small gullies both come out.
    let n = 512;
    let cell = 2.0 * shape::HALF / n as f64;
    let shore = Grid::from(n, cell, shape::outline).distance_to_zero();
    let target = shore.map(|d, x, z| if d > 0.0 { shape::target(x, z, d) } else { -1.0 });
    // Rock is not the same everywhere. Without that, every slope would wear into the same comb of parallel gullies.
    let soft = |n: usize, cell: f64| Grid::from(n, cell, |x, z| (1.5 * noise::fractal(x / 520.0, z / 520.0, 4, 0.55, 82)).exp());
    let lift = target.map(|t, x, z| (t * 0.02 * (1.0 + 0.55 * noise::fractal(x / 640.0, z / 640.0, 3, 0.5, 83))).max(0.0));
    let mut h = target.map(|t, x, z| if t > 0.0 { t * 0.35 + 0.16 * (60.0 + t) * noise::fractal(x / 430.0, z / 430.0, 5, 0.6, 81) + 14.0 } else { t });
    erode::erode(&mut h, Some(&lift), &soft(n, cell), 70, 0.034, 22.0);
    say("big valleys");

    // Keep the heights that were planned, and take the valleys from the rain.
    let (planned, worn) = (target.blur(260.0), h.blur(260.0));
    let mut h = Grid { v: (0..n * n).map(|k| if target.v[k] > 0.0 { (planned.v[k] + 1.15 * (h.v[k] - worn.v[k])).max(1.5) } else { target.v[k] }).collect(), ..h };
    // The passes and the cliffs come last, or the averaging above would fill them in.
    h = h.map(|v, x, z| if v > 0.0 { shape::valleys(v, x, z).max(shape::cliff(x, z, shore.sample(x, z))) } else { v });
    for (steps, wear, soften) in [(8, 0.014, 11.0), (4, 0.008, 3.0)] {
        h = h.finer();
        let shore = Grid::from(h.n, h.cell, shape::outline).distance_to_zero();
        h = Grid { v: h.v.iter().zip(&shore.v).map(|(v, d)| if *d > 0.0 { v.max(0.6) } else { v.min(-0.2) }).collect(), ..h };
        let give = soft(h.n, h.cell);
        erode::erode(&mut h, None, &give, steps, wear, soften);
        let slope = h.slope();
        erode::settle(&mut h, 6, |k| if slope.v[k] > 1.3 { 1.5 } else { 0.95 });
    }
    say("gullies");

    let h = h.map(|v, x, z| if v > 0.0 { shape::crater(v, x, z) } else { v });
    let shore = Grid::from(h.n, h.cell, shape::outline).distance_to_zero();
    let rocky = Grid::from(256, 32.0, shape::steep_shore).blur(170.0);
    let h = Grid {
        v: (0..h.v.len())
            .map(|k| {
                let (x, z) = (h.x(k % h.n), h.x(k / h.n));
                let d = shore.v[k] as f64;
                if d <= 0.0 {
                    return shape::floor(x, z, d, rocky.sample(x, z)) as f32;
                }
                let v = shape::level(h.v[k] as f64, x, z);
                // Beaches slope up from the water. Cliffs stand almost in it.
                let rise = if shape::steep_shore(x, z) > 0.4 { 1.6 } else { 0.055 };
                let reach = if rise > 1.0 { 40.0 } else { 90.0 };
                grid::lerp((d * rise).min(v), v, smoothstep(0.35 * reach, reach, d)) as f32
            })
            .collect(),
        ..h
    };
    let h = shape::detail(&h);
    say("shore and crater");
    h
}
