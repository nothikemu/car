import { clamp, type Vec3 } from '../core/math';
import type { RigidBody } from './rigid-body';

/** One contact of the body with something hard. Places and ways are in the world. */
export interface Touch extends Vec3 {
  /** The way out of what was hit, into the car. */
  nx: number;
  ny: number;
  nz: number;
  /** Speed into it in m/s, and how the body slides along it. */
  into: number;
  vx: number;
  vy: number;
  vz: number;
  /** Whether that was metal or stone, which makes sparks. */
  hard: boolean;
}

/** What a contact did to the body. In the car's frame, from the middle of the car on the ground. */
export interface Blow extends Vec3 {
  /** The way the metal went. */
  nx: number;
  ny: number;
  nz: number;
  /** How far, and how far around, in meters. */
  deep: number;
  wide: number;
  /** How much paint came off, 0 to 1. */
  scratch: number;
  /** Tells blows apart. */
  id: number;
}

/** Slower than this nothing bends, in m/s, and this fast it bends as far as it ever does. */
const BENDS = { from: 1.6, most: 20 };
/** How far metal gives way at the slowest and at the fastest, and how wide the dent is, in meters. */
const DEEP = [0.02, 0.36] as const;
const WIDE = [0.24, 0.72] as const;
/** Scratches come at most this often, in seconds, and need this much speed along, in m/s. */
const SCRATCH = { every: 0.05, from: 1 };
/** Blows that are remembered. A car that took more is a wreck anyway. */
const MOST = 360;
/** Contacts kept for whoever shows them, until they are read. */
const KEPT = 40;

/** Remembers what happened to the body of a car, for the eyes. It does not change how the car drives. */
export class Damage {
  /** How many of the blows count. Going back in time lowers this. */
  count = 0;
  readonly blows: Blow[] = [];
  /** Contacts since somebody last looked, for sparks. Whoever reads them empties the list. */
  readonly touches: Touch[] = [];
  private made = 0;
  private sinceScratch = 0;

  constructor(
    private readonly body: RigidBody,
    private readonly middle: { y: number; z: number },
  ) {}

  reset(): void {
    this.count = this.blows.length = this.touches.length = 0;
  }

  step(dt: number): void {
    this.sinceScratch += dt;
  }

  touch(touch: Touch): void {
    if (this.touches.length < KEPT) this.touches.push(touch);
    const { into, vx, vy, vz } = touch;
    const along = Math.hypot(vx, vy, vz);
    const bends = into > BENDS.from;
    if (this.count >= MOST || !(bends || (along > SCRATCH.from && this.sinceScratch > SCRATCH.every))) return;
    this.sinceScratch = 0;
    const { right, up, back, position: o } = this.body;
    const inFrame = (x: number, y: number, z: number): Vec3 => ({ x: x * right.x + y * right.y + z * right.z, y: x * up.x + y * up.y + z * up.z, z: x * back.x + y * back.y + z * back.z });
    const at = inFrame(touch.x - o.x, touch.y - o.y, touch.z - o.z);
    const way = inFrame(touch.nx, touch.ny, touch.nz);
    const hard = clamp((into - BENDS.from) / (BENDS.most - BENDS.from), 0, 1);
    this.blows.length = this.count;
    this.blows.push({
      x: at.x, y: at.y - this.middle.y, z: at.z - this.middle.z,
      nx: way.x, ny: way.y, nz: way.z,
      deep: bends ? DEEP[0] + (DEEP[1] - DEEP[0]) * hard ** 0.85 : 0,
      wide: bends ? WIDE[0] + (WIDE[1] - WIDE[0]) * hard : 0.34,
      scratch: clamp((bends ? 0.25 + hard * 0.5 : 0) + clamp(along / 30, 0, 1) * 0.3, 0, 1),
      id: ++this.made,
    });
    this.count++;
  }
}
