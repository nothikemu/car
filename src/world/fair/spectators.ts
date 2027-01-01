import type { Obstacle } from '../../sim/ground';
import type { Land } from '../island/land';
import type { Barrier, Person } from './site';

/** A line across a road: its middle, the way the road goes there, and how far the pavement reaches to both sides. */
interface Line {
  x: number;
  z: number;
  heading: number;
  left: number;
  right: number;
}

/** Barriers stand this far off the pavement, this many on each side, and nobody stands where the ground is this much higher or lower. */
const OFF = 3.4;
const LENGTH = 2.4;
const COUNT = 7;
const LEVEL = 1.3;

/** People behind barriers on both sides of a start line, wherever there is room for them. */
export function spectators(land: Land, lines: readonly Line[]): { people: Person[]; barriers: Barrier[]; solid: Obstacle[] } {
  const [people, barriers, solid, near]: [Person[], Barrier[], Obstacle[], Obstacle[]] = [[], [], [], []];
  const spot = { height: 0, nx: 0, ny: 1, nz: 0, surface: null as never };
  let state = 23;
  const random = () => ((state = (state * 48271) % 2147483647), state / 2147483647);
  for (const { x, z, heading, left, right } of lines) {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const road = land.at(x, z, 400, spot).height;
    const at = (lateral: number, along: number) => {
      const [px, pz] = [x + cos * lateral - sin * along, z - sin * lateral - cos * along];
      const y = land.at(px, pz, road + 2, spot).height;
      near.length = 0;
      land.obstacles(px, pz, 1, near);
      const other = land.nearestRoad(px, pz, 1);
      const paved = other !== null && Math.abs(other.lateral) < other.point.half + 0.6;
      return { x: px, y, z: pz, good: Math.abs(y - road) < LEVEL && y > 0.4 && near.length === 0 && !paved };
    };
    for (const side of [-1, 1] as const) {
      const edge = side * ((side < 0 ? left : right) + OFF);
      for (let i = 0; i < COUNT; i++) {
        const along = (i - (COUNT - 1) / 2) * LENGTH;
        const middle = at(edge, along);
        const [a, b] = [at(edge, along - LENGTH / 2), at(edge, along + LENGTH / 2)];
        if (!middle.good || !a.good || !b.good) continue;
        barriers.push({ x: middle.x, y: middle.y, z: middle.z, heading: heading + Math.PI / 2 });
        solid.push({ kind: 'wall', ax: a.x, az: a.z, bx: b.x, bz: b.z, bottom: middle.y - 1, top: middle.y + 1.1 });
        for (let n = 0; n < 3; n++) {
          const one = at(edge + side * (0.6 + random() * 1.1), along + (n - 1) * 0.78 + (random() - 0.5) * 0.3);
          if (!one.good || random() < 0.12) continue;
          const mood = random();
          // Toward the road, and a little down it, where the cars come from.
          people.push({ x: one.x, y: one.y, z: one.z, heading: heading + side * (Math.PI / 2) + (random() - 0.5) * 0.8, mood: mood < 0.28 ? 'clap' : mood < 0.5 ? 'dance' : mood < 0.72 ? 'film' : 'idle' });
        }
      }
    }
  }
  return { people, barriers, solid };
}
