//! Which roads there are and where they go.

use crate::grid::{lerp, smoothstep, Grid};
use crate::noise::noise;
use crate::roads::{bank_up, knots, raise, smooth, Joint, Kind, Point, Road, Router, Taste, STEP};
use crate::shape::{AIRFIELD, TOWN, VOLCANO};
use std::path::PathBuf;

fn digest(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ b as u64).wrapping_mul(0x100_0000_01b3))
}

/// Bends the straight lines of the town plan a little, so that it looks grown.
pub fn town(u: f64, v: f64) -> (f64, f64) {
    let (x, z) = (TOWN.0 + u, TOWN.1 + v);
    let (s, c) = (-0.05f64).sin_cos();
    let (dx, dz) = (u * c - v * s, u * s + v * c);
    let _ = (x, z);
    (TOWN.0 + dx + 13.0 * noise(u / 260.0, v / 260.0, 201), TOWN.1 + dz + 10.0 * noise(u / 230.0, v / 230.0, 202))
}

/// A straight line in the plan of the town, as points on the map.
fn street(u0: f64, v0: f64, u1: f64, v1: f64) -> Vec<(f64, f64)> {
    let count = ((u1 - u0).hypot(v1 - v0) / 12.0).ceil() as usize;
    (0..=count).map(|k| k as f64 / count as f64).map(|t| town(u0 + (u1 - u0) * t, v0 + (v1 - v0) * t)).collect()
}

/// Where the lighthouse stands, on the far side of its islet.
pub const LIGHTHOUSE: (f64, f64) = (-3390.0, 1960.0);

/// Streets along the shore, as depth into the plan, and the avenues that cross them.
pub const QUAY: f64 = 196.0;
pub const MAIN: f64 = 122.0;
pub const MARKET: f64 = 48.0;
pub const UPPER: f64 = -28.0;
pub const AVENUES: [f64; 6] = [-330.0, -205.0, -70.0, 60.0, 190.0, 320.0];

pub struct Plan<'a> {
    pub land: &'a Grid,
    pub router: Router<'a>,
    pub roads: Vec<Road>,
    pub say: &'a dyn Fn(&str),
    /// Where found routes are kept, so that unchanged ones need not be looked for again.
    pub kept: Option<PathBuf>,
}

impl Plan<'_> {
    fn add(&mut self, name: &str, kind: Kind, closed: bool, line: Vec<(f64, f64)>, bridges: &[(f64, f64, f64, f64)], start: Option<Joint>, end: Option<Joint>) -> usize {
        let ends = (start.map(|j| self.meet(j)), end.map(|j| self.meet(j)));
        let p = raise(&line, kind, closed, self.land, bridges, ends);
        self.router.occupy(&p, kind.build().half);
        let mut road = Road { name: name.into(), kind, closed, p, start, end };
        if let Some(j) = start.filter(|j| j.side == 0.0) {
            // As wide as the road it goes on from, at first.
            let from = self.at(j);
            for (k, p) in road.p.iter_mut().enumerate() {
                let t = smoothstep(4.0, 60.0, k as f64 * STEP);
                p.half = lerp(from.half, p.half, t);
                p.flat = lerp(from.flat, p.flat, t);
            }
        }
        bank_up(&mut road, self.land);
        let steep = road.p.windows(2).map(|w| ((w[1].y - w[0].y) / STEP).abs()).fold(0.0, f64::max);
        let tight = road.p.iter().map(|p| p.bend.abs()).fold(0.0, f64::max);
        let (lowest, highest) = road.p.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p.y), b.max(p.y)));
        (self.say)(&format!("{name}: {:.1} km, {lowest:.0} to {highest:.0} m, steepest {:.0}%, tightest bend {:.0} m", road.length() / 1000.0, steep * 100.0, 1.0 / tight.max(1e-6)));
        self.roads.push(road);
        self.roads.len() - 1
    }

    /// Height and slope at the edge of the road that another one joins.
    fn meet(&self, j: Joint) -> (f64, f64) {
        let p = self.at(j);
        if j.side == 0.0 {
            let before = self.at(Joint { s: j.s - 2.0 * STEP, ..j });
            return (p.y, (p.y - before.y) / (2.0 * STEP));
        }
        (p.y, p.bank * j.side)
    }

    fn at(&self, j: Joint) -> Point {
        let road = &self.roads[j.road];
        road.p[((j.s / STEP).round() as usize).min(road.p.len() - 1)]
    }

    /// Goes on where another road ends.
    fn after(&self, road: usize) -> Joint {
        Joint { road, s: (self.roads[road].p.len() - 1) as f64 * STEP, side: 0.0 }
    }

    /// Joins `road` near a spot, from the side that `toward` is on.
    fn joint(&self, road: usize, x: f64, z: f64, toward: (f64, f64)) -> Joint {
        let r = &self.roads[road];
        let k = r.nearest(x, z);
        let p = r.p[k];
        let side = ((toward.0 - p.x) * -p.az + (toward.1 - p.z) * p.ax).signum();
        Joint { road, s: k as f64 * STEP, side }
    }

    /// The spot of a joint and the direction out of the road there.
    fn out(&self, j: Joint) -> ((f64, f64), (f64, f64)) {
        let p = self.at(j);
        if j.side == 0.0 {
            return ((p.x, p.z), (p.ax, p.az));
        }
        ((p.x, p.z), (-p.az * j.side, p.ax * j.side))
    }

    /// A road from one joint over some guide points to another joint or to a spot.
    #[allow(clippy::too_many_arguments)]
    fn route(&mut self, name: &str, taste: Taste, start: Joint, lead: Vec<(f64, f64)>, via: &[(f64, f64)], end: Result<Joint, (f64, f64)>, bridges: &[(f64, f64, f64, f64)]) -> usize {
        let build = taste.kind.build();
        let free = self.router.busy.clone();
        let mut line = vec![];
        let (from, to) = (self.out(start), end.map(|j| self.out(j)));
        let file = self.kept.as_ref().map(|dir| dir.join(format!("route-{}-{:x}", name.replace(' ', "-"), digest(&format!("{from:?}{to:?}{lead:?}{via:?}{:?}", taste.kind)))));
        if let Some(text) = file.as_ref().and_then(|f| std::fs::read_to_string(f).ok()) {
            line = text.lines().map(|l| l.split_once(' ').unwrap()).map(|(a, b)| (a.parse().unwrap(), b.parse().unwrap())).collect();
        }
        let known = !line.is_empty();
        for _ in 0..if known { 0 } else { 8 } {
            line = self.way(taste, start, &lead, via, end);
            // The finder does not remember where it has been, so it may cross its own way. Then it has to try again.
            let knots = knots(&line, 2.0 * (build.half + build.bench) + 7.0);
            if knots.is_empty() {
                break;
            }
            for (x, z) in knots {
                self.router.avoid(x, z, 6.0, 1.5);
            }
        }
        self.router.busy = free;
        if let (Some(f), false) = (file, known) {
            std::fs::write(f, line.iter().map(|(x, z)| format!("{x} {z}\n")).collect::<String>()).unwrap();
        }
        let line = smooth(&line, build.smooth, build.radius, false);
        self.add(name, taste.kind, false, line, bridges, Some(start), end.ok())
    }

    fn way(&self, taste: Taste, start: Joint, lead: &[(f64, f64)], via: &[(f64, f64)], end: Result<Joint, (f64, f64)>) -> Vec<(f64, f64)> {
        let (from, leave) = self.out(start);
        // Square to the other road for the first stretch.
        let stub = if start.side == 0.0 { 20.0 } else { 18.0 + self.roads[start.road].kind.build().half };
        let mut line = vec![from, (from.0 + leave.0 * stub, from.1 + leave.1 * stub)];
        line.extend(lead);
        let heading = |l: &Vec<(f64, f64)>| {
            let (a, b) = (l[l.len() - 2], l[l.len() - 1]);
            let d = (b.0 - a.0).hypot(b.1 - a.1);
            ((b.0 - a.0) / d, (b.1 - a.1) / d)
        };
        for g in via {
            let part = self.router.find(*line.last().unwrap(), Some(heading(&line)), *g, None, 70.0, taste);
            line.extend(&part[1..]);
        }
        match end {
            Ok(j) => {
                let (to, out) = self.out(j);
                let stub = 18.0 + self.roads[j.road].kind.build().half;
                let gate = (to.0 + out.0 * stub, to.1 + out.1 * stub);
                let part = self.router.find(*line.last().unwrap(), Some(heading(&line)), gate, Some((-out.0, -out.1)), 24.0, taste);
                line.extend(&part[1..part.len() - 1]);
                line.push(gate);
                line.push(to);
            }
            Err(to) => {
                let part = self.router.find(*line.last().unwrap(), Some(heading(&line)), to, None, 24.0, taste);
                line.extend(&part[1..]);
            }
        }
        line
    }

    /// A road along given points, for the town and the airfield.
    fn straight(&mut self, name: &str, kind: Kind, line: &[(f64, f64)], start: Option<Joint>, end: Option<Joint>) -> usize {
        let mut line = line.to_vec();
        if let Some(j) = start {
            line[0] = self.out(j).0;
        }
        if let Some(j) = end {
            *line.last_mut().unwrap() = self.out(j).0;
        }
        let build = kind.build();
        self.add(name, kind, false, smooth(&line, build.smooth, build.radius, false), &[], start, end)
    }

    pub fn build(&mut self) {
        let coast = Taste { kind: Kind::Coast, shore: Some(75.0) };
        let pass = Taste { kind: Kind::Pass, shore: None };
        let dirt = Taste { kind: Kind::Dirt, shore: None };
        let lane = Taste { kind: Kind::Lane, shore: None };
        let highway = Taste { kind: Kind::Highway, shore: None };

        // The airfield needs the flattest spot, so it comes first.
        let (ax, az, turn, long, _) = AIRFIELD;
        let (s, c) = turn.sin_cos();
        let field = |along: f64, across: f64| (ax + along * c - across * s, az + along * s + across * c);
        let runway = self.straight("Runway", Kind::Runway, &[field(-long, 0.0), field(0.0, 0.0), field(long, 0.0)], None, None);
        for k in -9..=9 {
            // Its aprons and hangars stand north of it.
            for across in [-130.0, -80.0] {
                let (x, z) = field(k as f64 * 92.0, across);
                self.router.avoid(x, z, 70.0, 1.0);
            }
        }

        // Around the island: the quay in town, then clockwise along the coast.
        let quay = street(400.0, QUAY, -400.0, QUAY);
        let mut ring = quay.clone();
        for g in [
            (-300.0, 1770.0), (-1200.0, 1800.0), (-2250.0, 1450.0), (-2830.0, 700.0), (-2960.0, -100.0), (-3500.0, -820.0), (-2750.0, -1560.0),
            (-1700.0, -1650.0), (-1080.0, -1800.0), (-480.0, -2330.0), (500.0, -2470.0), (1500.0, -2100.0), (2500.0, -1780.0), (3000.0, -900.0),
            (3280.0, 200.0), (3180.0, 1000.0), (2820.0, 1750.0), (2300.0, 2330.0), (1900.0, 1900.0), (1580.0, 1560.0),
        ] {
            let (a, b) = (ring[ring.len() - 2], ring[ring.len() - 1]);
            let d = (b.0 - a.0).hypot(b.1 - a.1);
            let part = self.router.find(b, Some(((b.0 - a.0) / d, (b.1 - a.1) / d)), g, None, 90.0, coast);
            ring.extend(&part[1..]);
        }
        let (a, b) = (ring[ring.len() - 2], ring[ring.len() - 1]);
        let d = (b.0 - a.0).hypot(b.1 - a.1);
        let into = (quay[1].0 - quay[0].0, quay[1].1 - quay[0].1);
        let l = into.0.hypot(into.1);
        let gate = (quay[0].0 - into.0 / l * 30.0, quay[0].1 - into.1 / l * 30.0);
        let part = self.router.find(b, Some(((b.0 - a.0) / d, (b.1 - a.1) / d)), gate, Some((into.0 / l, into.1 / l)), 24.0, coast);
        ring.extend(&part[1..part.len() - 1]);
        ring.push(gate);
        let build = Kind::Coast.build();
        let ring = smooth(&ring, build.smooth, build.radius, true);
        let ring = self.add("Ring Road", Kind::Coast, true, ring, &[], None, None);

        // Over the mountains: on from the main avenue, then hairpins to the saddle and down to the north coast.
        let avenue = self.streets(ring);
        let north = self.joint(ring, 2300.0, -1850.0, (2100.0, -1400.0));
        let start = self.after(avenue);
        let over = self.route("Vesper Pass", pass, start, vec![], &[(1650.0, -600.0)], Ok(north), &[]);

        // Four lanes through the valley behind the hills, from the town to the airfield.
        let start = self.joint(ring, 60.0, 1640.0, (60.0, 1200.0));
        let west = self.joint(ring, -1830.0, -1640.0, (-1750.0, -1200.0));
        let valley = self.route("Valley Highway", highway, start, vec![], &[(-620.0, 560.0)], Ok(west), &[]);

        let top = self.joint(over, 1650.0, -560.0, (900.0, -900.0));
        let crater = self.route("Crater Road", pass, top, vec![], &[], Err((VOLCANO.0 + 330.0, VOLCANO.1 - 40.0)), &[]);

        // Out to the lighthouse over the only bridge.
        let shore = self.joint(ring, -2560.0, 1240.0, (-2640.0, 1500.0));
        self.route("Lighthouse Road", lane, shore, vec![(-2672.0, 1352.0), (-2650.0, 1420.0), (-2608.0, 1580.0), (-2596.0, 1640.0)], &[], Err(LIGHTHOUSE), &[(-2700.0, 1366.0, -2560.0, 1612.0)]);

        // Over the western hills, past the wind turbines.
        let south = self.joint(ring, -1980.0, 1560.0, (-1900.0, 1200.0));
        let back = self.joint(valley, -1090.0, 60.0, (-1200.0, 400.0));
        let hills = self.route("Windmill Road", pass, south, vec![], &[(-1350.0, 880.0)], Ok(back), &[]);

        // Gravel. Rally country: the west flank, the back of the volcano, the eastern ridge and the vineyards.
        let a = self.joint(ring, -2900.0, 300.0, (-2500.0, 300.0));
        let b = self.joint(hills, -2030.0, 90.0, (-2300.0, 200.0));
        self.route("Shepherds' Track", dirt, a, vec![], &[], Ok(b), &[]);
        let a = self.joint(ring, -1120.0, -1790.0, (-1000.0, -1500.0));
        let b = self.joint(valley, -1500.0, -260.0, (-1200.0, -500.0));
        self.route("Cinder Track", dirt, a, vec![], &[(-760.0, -1060.0)], Ok(b), &[]);
        let a = self.joint(over, 1960.0, -1180.0, (2300.0, -1000.0));
        let b = self.joint(ring, 3040.0, -640.0, (2700.0, -600.0));
        self.route("Eagle Track", dirt, a, vec![], &[], Ok(b), &[]);
        let a = self.joint(over, 1590.0, 860.0, (2050.0, 900.0));
        let b = self.joint(ring, 3080.0, 1150.0, (2700.0, 1100.0));
        self.route("Vineyard Track", dirt, a, vec![], &[(2050.0, 900.0)], Ok(b), &[]);
        let a = self.joint(ring, 1930.0, 1880.0, (2300.0, 1800.0));
        let b = self.joint(ring, 2830.0, 1700.0, (2500.0, 1700.0));
        self.route("Cape Lane", lane, a, vec![], &[], Ok(b), &[]);
        let _ = (runway, crater);
        self.check();
    }

    /// The town: three streets along the slope, and avenues that run down to the quay. Returns the avenue that goes on
    /// into the mountains.
    fn streets(&mut self, ring: usize) -> usize {
        let on = |plan: &Self, road: usize, u: f64, v: f64, tu: f64, tv: f64| {
            let at = town(u, v);
            plan.joint(road, at.0, at.1, town(tu, tv))
        };
        let [west, a, middle, b, c, east] = AVENUES;
        let start = on(self, ring, middle, QUAY, middle, 0.0);
        let harbor = self.straight("Harbor Avenue", Kind::Street, &street(middle, QUAY, middle, -150.0), Some(start), None);

        // The outer avenues turn into Upper Street at the top.
        let mut sides = vec![];
        for (name, u) in [("West Avenue", west), ("East Avenue", east)] {
            let mut line = street(u, QUAY, u, UPPER);
            line.extend(&street(u, UPPER, middle, UPPER)[1..]);
            let start = on(self, ring, u, QUAY, u, 0.0);
            let end = on(self, harbor, middle, UPPER, u, UPPER);
            sides.push(self.straight(name, Kind::Street, &line, Some(start), Some(end)));
        }
        let mut rows = vec![];
        for (name, v) in [("Main Street", MAIN), ("Market Street", MARKET)] {
            for (k, u) in [west, east].into_iter().enumerate() {
                let start = on(self, harbor, middle, v, u, v);
                let end = on(self, sides[k], u, v, middle, v);
                let name = format!("{name} {}", ["West", "East"][k]);
                rows.push(self.straight(&name, Kind::Street, &street(middle, v, u, v), Some(start), Some(end)));
            }
        }
        for (name, u) in [("Net Lane", a), ("Baker Lane", b), ("Church Lane", c)] {
            let k = usize::from(u > middle);
            let across = [(ring, QUAY), (rows[k], MAIN), (rows[2 + k], MARKET), (sides[k], UPPER)];
            for w in across.windows(2) {
                let start = on(self, w[0].0, u, w[0].1, u, w[1].1);
                let end = on(self, w[1].0, u, w[1].1, u, w[0].1);
                self.straight(name, Kind::Street, &street(u, w[0].1, u, w[1].1), Some(start), Some(end));
            }
        }
        harbor
    }

    /// Warns when roads cross without meaning to.
    fn check(&self) {
        for (i, a) in self.roads.iter().enumerate() {
            for (j, b) in self.roads.iter().enumerate().skip(i + 1) {
                let room = a.kind.build().half + b.kind.build().half + 4.0;
                let meets = |j: &Option<Joint>, r: usize, q: &Point| j.is_some_and(|j| j.road == r && { let p = self.at(j); (p.x - q.x).hypot(p.z - q.z) < 60.0 });
                let mut last: Option<(f64, f64)> = None;
                for p in &a.p {
                    for q in &b.p {
                        if a.kind != Kind::Street && b.kind != Kind::Street && (p.x - q.x).hypot(p.z - q.z) < room && !meets(&b.start, i, q) && !meets(&b.end, i, q) && !meets(&a.start, j, p) && !meets(&a.end, j, p)
                            && last.is_none_or(|l| (l.0 - p.x).hypot(l.1 - p.z) > 80.0)
                        {
                            last = Some((p.x, p.z));
                            (self.say)(&format!("  {} runs into {} at {:.0}, {:.0} ({:+.0} m)", a.name, b.name, p.x, p.z, p.y - q.y));
                        }
                    }
                }
            }
        }
    }
}
