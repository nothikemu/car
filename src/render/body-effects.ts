import { clamp, smoothstep } from '../core/math';
import type { Chassis } from '../sim/chassis';
import type { Touch } from '../sim/damage';
import type { Spark } from './sparks';
import type { Puff } from './wheel-effects';

/** Hot metal, in the scene's units of light. */
const HOT = [46, 40, 30] as const;
const FLAME = [5.5, 4.6, 4.2] as const;
/** Bits that come off in a crash: dark plastic, glass and paint. */
const BITS = [[0.012, 0.012, 0.013], [0.34, 0.38, 0.4], [0.02, 0.02, 0.022]] as const;
const DUST = [0.42, 0.4, 0.37] as const;
/** From this speed on bits come off, in m/s. */
const KNOCK = 3;

/** What the engine and the driver do, as far as the exhaust shows it. */
export interface Exhaust {
  throttle: number;
  rpm: number;
  redline: number;
  /** How readily it pops, 0 to 1. */
  pops: number;
  shifting: boolean;
  running: boolean;
}

/** Decides what flies when the body of a car meets something, and when flames come out of its exhaust. */
export class BodyEffects {
  private popping = 0;
  private foot = 0;
  private shifted = false;

  constructor(
    private readonly spark: (spark: Readonly<Spark>) => void,
    private readonly puff: (puff: Readonly<Puff>) => void,
    private readonly random: () => number = Math.random,
  ) {}

  private around(reach: number): number {
    return (this.random() * 2 - 1) * reach;
  }

  /** Reads the contacts of a car since the last time, and empties the list. */
  contacts({ body, crash }: Chassis): void {
    const { touches } = crash.damage;
    // One point can touch in many steps of a frame. Together they make no more sparks than the hardest of them would.
    const share = 1 / Math.max(touches.length / 3, 1);
    const knocks = touches.filter(({ into }) => into > KNOCK).length;
    for (const touch of touches) this.contact(touch, body.velocity, share, 1 / Math.max(knocks / 2, 1));
    touches.length = 0;
  }

  private contact({ x, y, z, nx, ny, nz, into, vx, vy, vz, hard }: Touch, { x: cx, z: cz }: { x: number; z: number }, share: number, part: number): void {
    const { random } = this;
    const along = Math.hypot(vx, vy, vz);
    const floor = y - 0.42 * (1 - Math.abs(ny));
    if (hard) {
      const many = (smoothstep(3, 30, along) * 9 + smoothstep(2, 12, into) * 16) * share;
      for (let n = Math.floor(many + random()); n > 0; n--) {
        const keeps = 0.25 + random() * 0.65;
        this.spark({
          x: x + this.around(0.08), y: y + this.around(0.1), z: z + this.around(0.08),
          vx: vx * keeps + nx * (0.5 + random() * 2.5) + this.around(1.6), vy: vy * keeps + ny * random() * 2 + 0.4 + random() * 3.2, vz: vz * keeps + nz * (0.5 + random() * 2.5) + this.around(1.6),
          life: 0.18 + random() ** 2 * 0.75, floor, width: 0.006 + random() * 0.006, color: HOT,
        });
      }
    }
    if (into < KNOCK) return;
    const strong = smoothstep(KNOCK, 15, into);
    for (let n = Math.floor(strong * 9 * part + random()); n > 0; n--) {
      const keeps = 0.25 + random() * 0.4;
      this.puff({
        x, y, z, vx: cx * keeps + nx * 2 * random() + this.around(3), vy: 1 + random() * 3.5, vz: cz * keeps + nz * 2 * random() + this.around(3),
        life: 0.7 + random() * 0.8, size: 0.014 + random() * 0.045, grow: 0, drag: 0.35, lift: -9.8, color: BITS[Math.floor(random() * BITS.length)]!, density: 1,
      });
    }
    for (let n = Math.floor(strong * 2.4 * part + random()); n > 0; n--) {
      this.puff({ x, y, z, vx: cx * 0.15 + nx + this.around(1), vy: 0.5 + random(), vz: cz * 0.15 + nz + this.around(1), life: 0.7 + random() * 0.7, size: 0.2, grow: 0.8 + random() * 0.7, drag: 2.2, lift: 0.1, color: DUST, density: 0.1 * strong });
    }
  }

  /** `pipes` are the ends of the exhaust in the car's frame. */
  exhaust(dt: number, { body, middle }: Chassis, pipes: readonly (readonly [number, number, number])[], { throttle, rpm, redline, pops, shifting, running }: Exhaust): void {
    const { random } = this;
    const high = smoothstep(0.55, 0.85, rpm / redline);
    // Fuel that did not burn goes off in the hot pipe: when the foot comes off, and between two gears at full throttle.
    if (this.foot > 0.55 && throttle < 0.2 && high > 0) this.popping = Math.max(this.popping, high * (0.25 + 0.75 * random()) * pops);
    const bang = shifting && !this.shifted && throttle > 0.7 && high > 0.3 ? pops : 0;
    this.shifted = shifting;
    this.foot += (throttle - this.foot) * Math.min(dt * 14, 1);
    this.popping = Math.max(this.popping - dt, 0);
    if (!running || pipes.length === 0) return;
    const fire = bang > 0 ? random() < bang : this.popping > 0 && random() < dt * 17 * pops;
    if (!fire) return;
    const { right, up, back, position: o, velocity: v } = body;
    const big = 0.55 + random() * 0.75 + bang * 0.4;
    for (const [px, py, pz] of pipes) {
      if (random() < 0.25) continue;
      const [qy, qz] = [py + middle.y, pz + middle.z];
      const long = (0.16 + random() * 0.24) * big;
      this.spark({
        x: o.x + right.x * px + up.x * qy + back.x * qz, y: o.y + right.y * px + up.y * qy + back.y * qz, z: o.z + right.z * px + up.z * qy + back.z * qz,
        vx: v.x, vy: v.y, vz: v.z, life: 0.045 + random() * 0.05, floor: 0, width: (0.09 + random() * 0.05) * clamp(big, 0.6, 1.2), color: FLAME,
        flame: [back.x * long, back.y * long + 0.02 * long, back.z * long],
      });
    }
  }
}
