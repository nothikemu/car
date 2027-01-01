import { clamp } from '../core/math';
import type { Chassis } from './chassis';

/** How much of their speed two cars keep when they bounce off each other. Bodywork gives and does not spring back. */
const BOUNCE = 0.16;
/** Paint on paint. */
const SCRAPE = 0.3;
/** Speed into each other, in m/s, that counts as a hit of full strength. */
const HARD = 14;
/** How much of the overlap is taken back in one step. */
const PART = 0.3;

/** The outline of a car seen from above: its middle, the ways right and back, and half its width and length. */
interface Box {
  x: number;
  z: number;
  rx: number;
  rz: number;
  bx: number;
  bz: number;
  w: number;
  l: number;
}

const boxes: [Box, Box] = [0, 0].map(() => ({ x: 0, z: 0, rx: 1, rz: 0, bx: 0, bz: 1, w: 1, l: 1 })) as [Box, Box];
const [va, vb, at] = [0, 0, 0].map(() => ({ x: 0, y: 0, z: 0 })) as [Point, Point, Point];
type Point = { x: number; y: number; z: number };

/**
 * Pushes two cars apart if they overlap, each by its weight, and lets them scrape along each other. Returns how fast they
 * ran into each other in m/s, or -1 when they do not touch.
 */
export function collide(a: Chassis, b: Chassis): number {
  const reach = a.car.size.halfLength + b.car.size.halfLength + 1;
  const [pa, pb] = [a.body.position, b.body.position];
  const [dx, dz] = [pb.x - pa.x, pb.z - pa.z];
  if (dx * dx + dz * dz > reach * reach || Math.abs(pb.y - pa.y) > 1.35) return -1;

  const [p, q] = boxes;
  outline(a, p);
  outline(b, q);
  // Along the side of least overlap they get out of each other the soonest.
  let deep = Infinity;
  let [nx, nz] = [0, 0];
  const [ox, oz] = [q.x - p.x, q.z - p.z];
  for (const [x, z] of [[p.rx, p.rz], [p.bx, p.bz], [q.rx, q.rz], [q.bx, q.bz]] as const) {
    const apart = ox * x + oz * z;
    const overlap = half(p, x, z) + half(q, x, z) - Math.abs(apart);
    if (overlap <= 0) return -1;
    if (overlap < deep) {
      const way = apart < 0 ? -1 : 1;
      [deep, nx, nz] = [overlap, x * way, z * way];
    }
  }

  meetingPoint(p, q, nx, nz);
  at.y = (pa.y + pb.y) / 2 - 0.04;
  const [ma, mb] = [1 / a.body.mass, 1 / b.body.mass];
  const out = (Math.max(deep - 0.004, 0) * PART) / (ma + mb);
  pa.x -= nx * out * ma;
  pa.z -= nz * out * ma;
  pb.x += nx * out * mb;
  pb.z += nz * out * mb;

  a.body.speedAt(va, at);
  b.body.speedAt(vb, at);
  const [vx, vz] = [vb.x - va.x, vb.z - va.z];
  const into = -(vx * nx + vz * nz);
  if (into <= 0) return 0;
  const knock = ((1 + (into > 1 ? BOUNCE : 0)) * into) / (a.body.give(at, nx, 0, nz) + b.body.give(at, nx, 0, nz));
  const [tx, tz] = [-nz, nx];
  const scrape = clamp(-(vx * tx + vz * tz) / (a.body.give(at, tx, 0, tz) + b.body.give(at, tx, 0, tz)), -SCRAPE * knock, SCRAPE * knock);
  const [jx, jz] = [nx * knock + tx * scrape, nz * knock + tz * scrape];
  a.body.knock(at, -jx, 0, -jz);
  b.body.knock(at, jx, 0, jz);
  const strength = clamp((into - 0.6) / HARD, 0, 1);
  a.crash.hit = Math.max(a.crash.hit, strength);
  b.crash.hit = Math.max(b.crash.hit, strength);
  // Each takes half of it, and sees the other slide by.
  const along = vx * tx + vz * tz;
  a.crash.damage.touch({ ...at, nx: -nx, ny: 0, nz: -nz, into: into / 2, vx: -tx * along, vy: 0, vz: -tz * along, hard: true });
  b.crash.damage.touch({ ...at, nx, ny: 0, nz, into: into / 2, vx: tx * along, vy: 0, vz: tz * along, hard: true });
  return into;
}

function outline({ body, middle, car }: Chassis, out: Box): void {
  const { position: p, back, up } = body;
  const k = 1 / Math.max(Math.hypot(back.x, back.z), 1e-6);
  out.bx = back.x * k;
  out.bz = back.z * k;
  out.rx = out.bz;
  out.rz = -out.bx;
  out.x = p.x + up.x * middle.y + back.x * middle.z;
  out.z = p.z + up.z * middle.y + back.z * middle.z;
  out.w = car.size.halfWidth;
  out.l = car.size.halfLength;
}

/** How far a car reaches from its middle along a direction. */
function half(b: Box, x: number, z: number): number {
  return Math.abs(b.rx * x + b.rz * z) * b.w + Math.abs(b.bx * x + b.bz * z) * b.l;
}

/** The middle of what they share: corners of one inside the other, or else the two points that reach in the farthest. */
function meetingPoint(p: Box, q: Box, nx: number, nz: number): void {
  let [x, z, count] = [0, 0, 0];
  const corners = (from: Box, inside: Box) => {
    for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const cx = from.x + from.rx * from.w * i + from.bx * from.l * j;
      const cz = from.z + from.rz * from.w * i + from.bz * from.l * j;
      const [ex, ez] = [cx - inside.x, cz - inside.z];
      if (Math.abs(ex * inside.rx + ez * inside.rz) > inside.w || Math.abs(ex * inside.bx + ez * inside.bz) > inside.l) continue;
      [x, z, count] = [x + cx, z + cz, count + 1];
    }
  };
  corners(p, q);
  corners(q, p);
  if (count === 0) {
    for (const [b, way] of [[p, 1], [q, -1]] as const) {
      const [i, j] = [Math.sign(b.rx * nx + b.rz * nz) * way, Math.sign(b.bx * nx + b.bz * nz) * way];
      x += b.x + b.rx * b.w * i + b.bx * b.l * j;
      z += b.z + b.rz * b.w * i + b.bz * b.l * j;
    }
    count = 2;
  }
  at.x = x / count;
  at.z = z / count;
}
