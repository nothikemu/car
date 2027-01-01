import { quatFromAngles, type Vec3 } from '../../core/math';
import type { CarSpec } from '../../sim/car-spec';
import type { EverydayModel } from '../../../cars/everyday';
import { isSquare, type Land } from '../island/land';
import type { Road } from '../island/road';
import { walks } from '../town/sidewalks';

/** Anything with an engine that physics can take over when something runs into it. */
export interface Standing {
  readonly model: EverydayModel;
  readonly road: Road | null;
  readonly s: number;
  readonly way: 1 | -1;
  readonly lateral: number;
  readonly speed: number;
  readonly heading: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly position: Vec3;
  readonly velocity: Vec3;
  readonly slope: Vec3;
  readonly wheels: readonly { steer: number; spin: number; travel: number }[];
}

/** A car whose owner is somewhere in town. */
export class Parked implements Standing {
  readonly speed = 0;
  readonly velocity: Vec3 = { x: 0, y: 0, z: 0 };
  readonly position: Vec3;
  readonly orientation = { x: 0, y: 0, z: 0, w: 1 };
  readonly slope: Vec3;
  readonly wheels: { steer: number; spin: number; travel: number }[];
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly pose;

  constructor(
    land: Land,
    readonly model: EverydayModel,
    readonly look: number,
    { size, wheelbase }: CarSpec,
    readonly road: Road,
    readonly s: number,
    readonly lateral: number,
    readonly way: 1 | -1,
    /** How it is turned, compared to the way the road goes. */
    turned: number,
    steer: number,
  ) {
    this.halfLength = size.halfLength;
    this.halfWidth = size.halfWidth;
    const p = road.offsetAt(s, lateral);
    this.heading = p.heading + turned;
    const [sin, cos] = [Math.sin(this.heading), Math.cos(this.heading)];
    // Each wheel stands on its own ground. Some of it is higher than the rest.
    const ground = { height: 0, nx: 0, ny: 1, nz: 0, surface: null as never };
    const under = (right: number, back: number) => land.at(p.x + cos * right + sin * back, p.z - sin * right + cos * back, p.y + 1, ground).height;
    const [x, z] = [size.halfWidth - 0.14, wheelbase / 2];
    const [fl, fr, rl, rr] = [under(-x, -z), under(x, -z), under(-x, z), under(x, z)];
    const pitch = Math.atan((fl + fr - rl - rr) / (4 * z));
    const roll = Math.atan((fr + rr - fl - rl) / (4 * x));
    quatFromAngles(this.orientation, this.heading, pitch, roll);
    this.position = { x: p.x, y: (fl + fr + rl + rr) / 4, z: p.z };
    const [dr, db] = [Math.tan(roll), -Math.tan(pitch)];
    const k = 1 / Math.hypot(dr, 1, db);
    this.slope = { x: -(cos * dr + sin * db) * k, y: k, z: -(-sin * dr + cos * db) * k };
    this.wheels = [steer, steer, 0, 0].map((turn) => ({ steer: turn, spin: look, travel: 0 }));
    this.pose = { position: this.position, orientation: this.orientation, slope: this.slope, wheels: this.wheels, brake: 0 };
  }

  readonly heading: number;
}

/** Share of the places along a street, and on the square, that are taken. */
const TAKEN = 0.2;
const SQUARE_TAKEN = 0.5;
/** From one car to the next along the curb, and side by side. */
const ROOM = 5.9;
const BAY = 2.75;
/** Two wheels stand on the curb: the middle of the car this far outside it. */
const ON_CURB = 0.33;
/** What people leave in town overnight. Trucks stand elsewhere. */
const KINDS: readonly EverydayModel[] = ['hatch', 'hatch', 'hatch', 'sedan', 'sedan', 'suv', 'suv', 'pickup', 'van'];

/** Cars all over town: along the curbs, and in bays between the palms of the square. `posts` are poles and trunks that were there first. */
export function parkedCars(land: Land, specs: Record<EverydayModel, CarSpec>, posts: readonly { x: number; z: number }[] = [], seed = 77): Parked[] {
  let state = seed;
  const random = () => ((state = (state * 48271) % 2147483647), state / 2147483647);
  const out: Parked[] = [];
  const near: Parameters<Land['obstacles']>[3] = [];
  /** Whether nothing stands where a car would. */
  const free = (x: number, z: number, heading: number, half: readonly [number, number]) => {
    near.length = 0;
    land.obstacles(x, z, 3, near);
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const clear = (px: number, pz: number, radius: number) => Math.abs((px - x) * cos - (pz - z) * sin) > half[0] + radius || Math.abs((px - x) * sin + (pz - z) * cos) > half[1] + radius;
    return near.every((one) => (one.kind === 'post' ? clear(one.x, one.z, one.radius + 0.15) : true)) && posts.every((post) => clear(post.x, post.z, 0.25));
  };
  const add = (road: Road, s: number, lateral: number, way: 1 | -1, turned: number) => {
    const model = KINDS[Math.floor(random() * KINDS.length)]!;
    const spec = specs[model];
    const p = road.offsetAt(s, lateral);
    const look = Math.floor(random() * 1000);
    const steer = (random() - 0.5) * (random() < 0.3 ? 0.9 : 0.12);
    if (free(p.x, p.z, p.heading + turned, [spec.size.halfWidth, spec.size.halfLength])) out.push(new Parked(land, model, look, spec, road, s, lateral, way, turned, steer));
  };
  for (const { road, side, from, to } of walks(land)) {
    if (road.kind !== 'street') continue;
    for (let s = from + 4.5; s < to - 4.5; s += ROOM) {
      if (random() > TAKEN) continue;
      // Most face the way they drive. A few crossed over for a free place.
      const way = (random() < 0.88 ? side : -side) as 1 | -1;
      const at = s + (random() - 0.5) * 0.5;
      add(road, at, side * (road.pointAt(at).half + ON_CURB + (random() - 0.5) * 0.12), way, (way < 0 ? Math.PI : 0) + (random() - 0.5) * 0.03);
    }
  }
  const ring = land.road('Ring Road');
  // Palms stand every 13 meters, and between two of them there is room for three.
  for (let s = 71 + 6.5; s < 740; s += 13) {
    if (!isSquare(ring, s - 8) || !isSquare(ring, s + 8)) continue;
    for (const k of [-1, 0, 1]) {
      if (random() > SQUARE_TAKEN) continue;
      const half = ring.pointAt(s).half;
      const nose = random() < 0.7;
      add(ring, s + k * BAY + (random() - 0.5) * 0.2, -(half + 3.35 + random() * 0.3), nose ? -1 : 1, (nose ? Math.PI / 2 : -Math.PI / 2) + (random() - 0.5) * 0.05);
    }
  }
  return out;
}
