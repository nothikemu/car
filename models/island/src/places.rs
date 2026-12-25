//! What stands on the island: rails beside drops, houses along streets, and landmarks.

use crate::grid::Grid;
use crate::noise::{dice, fractal};
use crate::plan::{town, AVENUES, LIGHTHOUSE, QUAY, UPPER};
use crate::roads::{Kind, Road, STEP};
use crate::shape::{AIRFIELD, VOLCANO};

/// A guardrail or low wall along one side of a road, from one distance to another.
pub struct Rail {
    pub road: usize,
    pub side: f64,
    pub from: f64,
    pub to: f64,
    /// 0 steel, 1 stone.
    pub kind: u8,
}

/// Rails go where a car that leaves the road would fall.
pub fn rails(roads: &[Road], land: &Grid) -> Vec<Rail> {
    let mut out = vec![];
    for (r, road) in roads.iter().enumerate() {
        if matches!(road.kind, Kind::Dirt | Kind::Street | Kind::Runway) {
            continue;
        }
        let n = road.p.len();
        for side in [-1.0, 1.0] {
            let mut need: Vec<bool> = road
                .p
                .iter()
                .map(|p| {
                    let (rx, rz) = (-p.az * side, p.ax * side);
                    let drop = |d: f64| p.y - land.sample(p.x + rx * (p.flat + d), p.z + rz * (p.flat + d));
                    // The outside of a tight bend gets one sooner.
                    let outside = p.bend * side > 0.008;
                    !p.bridge && (drop(6.0) > if outside { 1.6 } else { 2.6 } || drop(13.0) > if outside { 3.6 } else { 6.0 })
                })
                .collect();
            // Close short gaps, then drop short pieces.
            close(&mut need, true, 9, road.closed);
            close(&mut need, false, 6, road.closed);
            // Leave the mouths of other roads open.
            for (q, other) in roads.iter().enumerate() {
                for joint in [other.start, other.end].into_iter().flatten() {
                    if joint.road == r && joint.side * side >= 0.0 && q != r {
                        let gap = ((other.kind.build().half + 15.0) / STEP) as isize;
                        for k in -gap..=gap {
                            let at = (joint.s / STEP) as isize + k;
                            if road.closed || (at >= 0 && at < n as isize) {
                                need[at.rem_euclid(n as isize) as usize] = false;
                            }
                        }
                    }
                }
            }
            for (end, k) in [(road.start, 0..6usize), (road.end, n.saturating_sub(6)..n)] {
                if end.is_some_and(|j| j.side != 0.0) {
                    k.for_each(|k| need[k] = false);
                }
            }
            let mut k = 0;
            while k < n {
                if !need[k] {
                    k += 1;
                    continue;
                }
                let a = k;
                while k < n && need[k] {
                    k += 1;
                }
                if k - a >= 5 {
                    let kind = u8::from(matches!(road.kind, Kind::Pass | Kind::Lane));
                    out.push(Rail { road: r, side, from: a as f64 * STEP, to: (k - 1) as f64 * STEP, kind });
                }
            }
        }
    }
    out
}

/// Fills runs of `!value` shorter than `most` with `value`.
fn close(v: &mut [bool], value: bool, most: usize, closed: bool) {
    let n = v.len();
    let mut k = 0;
    while k < n {
        if v[k] == value {
            k += 1;
            continue;
        }
        let a = k;
        while k < n && v[k] != value {
            k += 1;
        }
        if k - a < most && (closed || (a > 0 && k < n)) {
            v[a..k].fill(value);
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Thing {
    TownHouse,
    Shop,
    Villa,
    Farm,
    Warehouse,
    Hangar,
    Tower,
    Lighthouse,
    Turbine,
    Church,
    Observatory,
    Pier,
    Mast,
}

/// A building's ground plan: the middle of its front edge, the way that front looks, and its size.
pub struct Place {
    pub thing: Thing,
    pub x: f64,
    pub z: f64,
    pub y: f64,
    /// The way out of the front door: zero is -Z, left is positive.
    pub heading: f64,
    pub wide: f64,
    pub deep: f64,
    pub floors: u8,
    pub seed: u16,
}

impl Place {
    /// The corners, and a few points between them.
    fn points(&self) -> Vec<(f64, f64)> {
        let (s, c) = self.heading.sin_cos();
        let mut out = vec![];
        for a in [-0.5, 0.0, 0.5] {
            for b in [0.0, 0.5, 1.0] {
                // Right of the front is (c, -s), and into the house is (s, c).
                let (u, v) = (a * self.wide, b * self.deep);
                out.push((self.x + c * u + s * v, self.z - s * u + c * v));
            }
        }
        out
    }

    fn middle(&self) -> (f64, f64) {
        let (s, c) = self.heading.sin_cos();
        (self.x + s * self.deep / 2.0, self.z + c * self.deep / 2.0)
    }

    fn touches(&self, o: &Place) -> bool {
        let ((ax, az), (bx, bz)) = (self.middle(), o.middle());
        for h in [self.heading, o.heading] {
            for (ex, ez) in [(h.cos(), -h.sin()), (h.sin(), h.cos())] {
                let half = |p: &Place| {
                    let (s, c) = p.heading.sin_cos();
                    (p.wide * (c * ex - s * ez).abs() + p.deep * (s * ex + c * ez).abs()) / 2.0
                };
                if ((bx - ax) * ex + (bz - az) * ez).abs() > half(self) + half(o) + 0.05 {
                    return false;
                }
            }
        }
        true
    }
}

pub struct Builder<'a> {
    pub roads: &'a [Road],
    pub land: &'a Grid,
    pub shore: &'a Grid,
    pub places: Vec<Place>,
}

impl Builder<'_> {
    /// Room between a spot and the flat strip of the nearest road.
    fn room(&self, x: f64, z: f64) -> f64 {
        let mut best = f64::MAX;
        for road in self.roads {
            // Points are 4 m apart, so far ones can be skipped quickly.
            let mut k = 0;
            while k < road.p.len() {
                let p = &road.p[k];
                let d = (p.x - x).hypot(p.z - z);
                best = best.min(d - p.flat);
                k += 1 + ((d - p.flat - best.max(0.0)) / (STEP * 1.6)).max(0.0) as usize;
            }
        }
        best
    }

    fn fits(&self, place: &Place, room: f64, steepest: f64) -> bool {
        let heights: Vec<f64> = place.points().iter().map(|(x, z)| self.land.sample(*x, *z)).collect();
        let (low, high) = heights.iter().fold((f64::MAX, f64::MIN), |(a, b), h| (a.min(*h), b.max(*h)));
        low > 1.6
            && (high - low) < steepest * place.deep.max(place.wide)
            && self.places.iter().all(|o| (o.x - place.x).hypot(o.z - place.z) > 80.0 || !place.touches(o))
            && place.points().iter().all(|(x, z)| self.shore.sample(*x, *z) > 5.0 && self.room(*x, *z) > room)
    }

    /// Lines both sides of a stretch of road with buildings.
    #[allow(clippy::too_many_arguments)]
    fn along(&mut self, road: usize, sides: &[f64], from: f64, to: f64, gap: (f64, f64), back: (f64, f64), seed: u32, make: impl Fn(f64) -> (Thing, f64, f64, u8)) {
        for side in sides {
            let mut s = from;
            let mut turn = 0;
            while s < to {
                turn += 1;
                let roll = |m: i64| dice(turn, m + 10 * (*side as i64 + 1), seed);
                let (thing, wide, deep, floors) = make(roll(1));
                let set = back.0 + (back.1 - back.0) * roll(2);
                let k = (((s + wide / 2.0) / STEP).round() as usize).min(self.roads[road].p.len() - 1);
                let p = self.roads[road].p[k];
                let (rx, rz) = (-p.az * side, p.ax * side);
                let (x, z) = (p.x + rx * (p.flat + set), p.z + rz * (p.flat + set));
                // The front looks back at the road.
                let heading = (rx).atan2(rz);
                let mut place = Place { thing, x, z, y: 0.0, heading, wide, deep, floors, seed: (roll(3) * 65535.0) as u16 };
                if self.fits(&place, back.0.min(0.4) - 0.3, if floors > 0 { 0.3 } else { 0.1 }) {
                    place.y = p.y + p.bank * p.flat * side;
                    let low = place.points().iter().map(|(x, z)| self.land.sample(*x, *z)).fold(f64::MAX, f64::min);
                    if back.0 > 2.0 {
                        place.y = (self.land.sample(x, z)).max(low);
                    }
                    self.places.push(place);
                    s += wide + gap.0 + (gap.1 - gap.0) * roll(4);
                } else {
                    s += 3.0;
                }
            }
        }
    }

    fn single(&mut self, thing: Thing, x: f64, z: f64, heading: f64, wide: f64, deep: f64, floors: u8) {
        let mut place = Place { thing, x, z, y: 0.0, heading, wide, deep, floors, seed: (dice(x as i64, z as i64, 7) * 65535.0) as u16 };
        place.y = place.points().iter().map(|(x, z)| self.land.sample(*x, *z)).sum::<f64>() / 9.0;
        self.places.push(place);
    }

    pub fn build(&mut self) {
        let find = |name: &str| self.roads.iter().position(|r| r.name == name).unwrap();
        let ring = find("Ring Road");
        let (pass, valley, hills, cape, crater) = (find("Vesper Pass"), find("Valley Highway"), find("Windmill Road"), find("Cape Lane"), find("Crater Road"));
        let near = |road: usize, x: f64, z: f64| self.roads[road].nearest(x, z) as f64 * STEP;

        // The church first, at the top of the town, so that nothing else takes its spot.
        let (x, z) = town(AVENUES[3] + 62.0, UPPER - 26.0);
        self.single(Thing::Church, x, z, 0.05 + std::f64::consts::PI, 13.0, 27.0, 2);

        // Along the quay the houses are taller and full of shops.
        let (a, b) = (town(395.0, QUAY), town(-395.0, QUAY));
        let (a, b) = (near(ring, a.0, a.1), near(ring, b.0, b.1));
        self.along(ring, &[1.0], a.min(b), a.max(b), (0.0, 0.0), (0.3, 0.3), 301, |r| (if r < 0.8 { Thing::Shop } else { Thing::TownHouse }, 9.0 + 7.0 * r, 12.5, 3 + (r * 1.99) as u8));
        for k in 0..self.roads.len() {
            if self.roads[k].kind != Kind::Street {
                continue;
            }
            let length = self.roads[k].length();
            let shops = if self.roads[k].name.starts_with("Main") || self.roads[k].name.starts_with("Harbor") { 0.6 } else { 0.18 };
            self.along(k, &[-1.0, 1.0], 6.0, length - 6.0, (0.0, 0.4), (0.3, 0.3), 310 + k as u32, move |r| {
                let r2 = (r * 7.31).fract();
                (if r2 < shops { Thing::Shop } else { Thing::TownHouse }, 8.0 + 6.5 * r, 11.0 + 2.0 * r2, 2 + (r2 * 1.8 + r * 0.7) as u8)
            });
        }
        // Villas up the hill, and houses thinning out along the roads out of town.
        self.along(pass, &[-1.0, 1.0], 30.0, 900.0, (9.0, 34.0), (5.0, 14.0), 401, |r| (Thing::Villa, 11.0 + 6.0 * r, 9.0 + 3.0 * r, 1 + (r * 1.9) as u8));
        self.along(ring, &[-1.0, 1.0], b.max(a) + 40.0, b.max(a) + 900.0, (12.0, 60.0), (5.0, 12.0), 402, |r| (Thing::Villa, 10.0 + 6.0 * r, 9.0 + 3.0 * r, 1 + (r * 1.9) as u8));
        let end = self.roads[ring].length();
        self.along(ring, &[-1.0, 1.0], end - 1100.0, end - 40.0, (12.0, 60.0), (5.0, 12.0), 403, |r| (Thing::Villa, 10.0 + 6.0 * r, 9.0 + 3.0 * r, 1 + (r * 1.9) as u8));

        // A fishing village in the northern cove, and one on the cape.
        for (x, z, seed) in [(-1130.0, -1790.0, 404), (2820.0, 1700.0, 405)] {
            let s = near(ring, x, z);
            self.along(ring, &[-1.0, 1.0], s - 260.0, s + 260.0, (2.0, 14.0), (1.5, 5.0), seed, |r| (if r > 0.86 { Thing::Shop } else { Thing::Villa }, 9.0 + 5.0 * r, 9.0 + 2.0 * r, 1 + (r * 2.0) as u8));
        }
        // Farms.
        for (road, seed) in [(valley, 406), (cape, 407), (hills, 408)] {
            let length = self.roads[road].length();
            self.along(road, &[-1.0, 1.0], 120.0, length - 120.0, (160.0, 420.0), (16.0, 44.0), seed, |r| (Thing::Farm, 13.0 + 7.0 * r, 9.0 + 3.0 * r, 1 + (r * 1.6) as u8));
        }
        for name in ["Shepherds' Track", "Vineyard Track", "Eagle Track"] {
            let road = find(name);
            let length = self.roads[road].length();
            self.along(road, &[-1.0, 1.0], 150.0, length - 100.0, (300.0, 600.0), (12.0, 30.0), 409 + road as u32, |r| (Thing::Farm, 12.0 + 6.0 * r, 8.0 + 3.0 * r, 1));
        }

        // The airfield: hangars and a tower north of the runway.
        let (ax, az, turn, ..) = AIRFIELD;
        let (s, c) = turn.sin_cos();
        let field = |along: f64, across: f64| (ax + along * c - across * s, az + along * s + across * c);
        for (k, along) in [-330.0, -262.0, -194.0, 150.0, 214.0].into_iter().enumerate() {
            let (x, z) = field(along, -112.0);
            self.single(Thing::Hangar, x, z, std::f64::consts::PI - turn, 52.0, 44.0 + 6.0 * (k % 2) as f64, 1);
        }
        let (x, z) = field(-60.0, -118.0);
        self.single(Thing::Tower, x, z, std::f64::consts::PI - turn, 9.0, 9.0, 6);

        // Landmarks.
        self.single(Thing::Lighthouse, LIGHTHOUSE.0 - 16.0, LIGHTHOUSE.1 + 12.0, 0.6, 8.0, 8.0, 9);
        let top = self.roads[crater].p.last().unwrap();
        let (x, z) = (top.x + 26.0 * top.ax, top.z + 26.0 * top.az);
        self.single(Thing::Observatory, x, z, (top.ax).atan2(top.az), 15.0, 15.0, 2);
        self.single(Thing::Mast, VOLCANO.0 - 150.0, VOLCANO.1 - 330.0, 0.0, 3.0, 3.0, 20);
        for (x, z) in [(-1890.0, 640.0), (-1690.0, 760.0), (-1480.0, 830.0), (-1270.0, 905.0), (-1060.0, 960.0), (-1990.0, 430.0)] {
            // The highest spot nearby that is clear of the road.
            let mut best = (f64::MIN, x, z);
            for a in -6..=6 {
                for b in -6..=6 {
                    let (px, pz) = (x + a as f64 * 14.0, z + b as f64 * 14.0);
                    let h = self.land.sample(px, pz);
                    if h > best.0 && self.room(px, pz) > 14.0 {
                        best = (h, px, pz);
                    }
                }
            }
            self.single(Thing::Turbine, best.1, best.2, -0.7, 4.0, 4.0, 1);
        }
        for u in [-260.0, -40.0, 210.0] {
            let (x, z) = town(u, 240.0);
            self.single(Thing::Pier, x, z, 0.0, 4.0, 62.0, 0);
        }
        let _ = fractal;
    }
}
