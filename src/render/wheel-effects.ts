import { clamp, smoothstep, type Vec3 } from '../core/math';
import type { Chassis } from '../sim/chassis';
import type { SurfaceName } from '../sim/ground';

/** One puff of smoke, dust or spray, or one bit of dirt, at the moment it leaves the wheel. Meters, seconds and m/s. */
export interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size: number;
  /** How much wider it gets during its life. */
  grow: number;
  /** How quickly the air stops it, in 1/s, and what pulls it up or down, in m/s². */
  drag: number;
  lift: number;
  color: readonly [number, number, number];
  /** Share of what is behind it that its middle hides. */
  density: number;
}

/** A car of the traffic, which has no wheels that slip. */
export interface Passerby {
  position: Vec3;
  velocity: Vec3;
  heading: number;
  halfWidth: number;
  halfLength: number;
  unpaved: boolean;
}

/** Dust by what the wheels roll on. */
export const DUST: Partial<Record<SurfaceName, { color: readonly [number, number, number]; clod: readonly [number, number, number] }>> = {
  gravel: { color: [0.45, 0.42, 0.37], clod: [0.2, 0.185, 0.16] },
  dirt: { color: [0.37, 0.29, 0.21], clod: [0.13, 0.1, 0.075] },
  sand: { color: [0.58, 0.5, 0.38], clod: [0.42, 0.35, 0.26] },
  grass: { color: [0.3, 0.27, 0.19], clod: [0.07, 0.085, 0.03] },
};
const SMOKE = [0.74, 0.76, 0.8] as const;
const WATER = [0.8, 0.84, 0.88] as const;
/** Cars farther from the camera than this throw nothing up, in meters. */
const SEEN = 190;
/** Spray of a car ahead lands on the glass up to this far behind it, and this far to its side. */
const WAKE = { long: 38, wide: 2.6 };

/** Decides what the wheels of all cars throw up: smoke from sliding rubber, dust from loose ground, spray from wet roads. */
export class WheelEffects {
  /** Parts of puffs still owed by each wheel, for each of the kinds. */
  private readonly owed = new WeakMap<object, Float32Array>();
  private readonly puff: Puff = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: 1, grow: 0, drag: 1, lift: 0, color: SMOKE, density: 0 };

  /** `random` gives numbers from 0 to 1. */
  constructor(
    private readonly add: (puff: Readonly<Puff>) => void,
    private readonly random: () => number = Math.random,
  ) {}

  /** Call each frame. `wet` is how wet the roads are. */
  update(dt: number, cars: readonly Chassis[], traffic: readonly Passerby[], wet: number, eye: Vec3): void {
    if (dt <= 0) return;
    for (const car of cars) {
      const away = Math.hypot(car.body.position.x - eye.x, car.body.position.z - eye.z);
      if (away < SEEN) this.wheels(dt, car, wet, 1 - 0.6 * smoothstep(60, SEEN, away));
    }
    for (const car of traffic) {
      const away = Math.hypot(car.position.x - eye.x, car.position.z - eye.z);
      if (away < SEEN) this.passerby(dt, car, wet, 1 - 0.6 * smoothstep(60, SEEN, away));
    }
  }

  /** How much spray from cars ahead lands on the windshield of a car there, 0 to 1. */
  spray(position: Vec3, heading: number, others: readonly { position: Vec3; velocity: Vec3 }[], wet: number): number {
    let most = 0;
    if (wet < 0.1) return 0;
    const [sin, cos] = [-Math.sin(heading), -Math.cos(heading)];
    for (const { position: p, velocity: v } of others) {
      const [dx, dz] = [p.x - position.x, p.z - position.z];
      const ahead = dx * sin + dz * cos;
      if (ahead < 2 || ahead > WAKE.long) continue;
      const aside = Math.abs(dx * cos - dz * sin);
      const pace = Math.hypot(v.x, v.z);
      most = Math.max(most, smoothstep(WAKE.long, 6, ahead) * smoothstep(WAKE.wide, 0.8, aside) * smoothstep(8, 30, pace) * wet);
    }
    return most;
  }

  /** Whole puffs due now, at so many per second. */
  private due(key: object, slot: number, perSecond: number, dt: number): number {
    let owed = this.owed.get(key);
    if (!owed) this.owed.set(key, (owed = Float32Array.from({ length: 24 }, this.random)));
    owed[slot]! += Math.max(perSecond, 0) * dt;
    const whole = Math.floor(owed[slot]!);
    owed[slot]! -= whole;
    return Math.min(whole, 6);
  }

  /** A number around 0, up to `reach` to either side. */
  private around(reach: number): number {
    return (this.random() * 2 - 1) * reach;
  }

  private wheels(dt: number, car: Chassis, wet: number, share: number): void {
    const { body, wheels } = car;
    const { velocity: v, right, up, back, position: o } = body;
    const speed = Math.hypot(v.x, v.z);
    const { random } = this;
    wheels.forEach((wheel, i) => {
      if (wheel.load <= 0) return;
      const { tire, radius, surface, deep } = wheel;
      const pace = Math.max(speed, Math.abs(wheel.speed * radius));
      const slip = pace * Math.hypot(tire.along, tire.across);
      const slides = smoothstep(1.05, 1.7, tire.strain);
      const side = wheel.x < 0 ? -1 : 1;
      const low = wheel.y + wheel.travel - radius;
      const [x, y, z] = [
        o.x + right.x * wheel.x + up.x * low + back.x * wheel.z,
        o.y + right.y * wheel.x + up.y * low + back.y * wheel.z,
        o.z + right.z * wheel.x + up.z * low + back.z * wheel.z,
      ];
      /** Starts a puff at the wheel that keeps a share of the car's speed. */
      const from = (keeps: number, out: number, rise: number, spread: number): Puff => {
        const p = this.puff;
        // Somewhere along the way since the last frame, or fast cars would leave them in rows.
        const late = random() * dt;
        p.x = x - v.x * late + this.around(0.12);
        p.y = y + 0.04;
        p.z = z - v.z * late + this.around(0.12);
        p.vx = v.x * keeps + right.x * side * out + this.around(spread);
        p.vy = Math.max(v.y * keeps, 0) + rise;
        p.vz = v.z * keeps + right.z * side * out + this.around(spread);
        return p;
      };

      const dust = DUST[surface.name as SurfaceName];
      if (dust) {
        const dry = 1 - 0.95 * wet;
        const rear = i > 1 ? 1 : 0.55;
        const churn = Math.min(speed * 0.62, 19) * surface.loose * rear + slip * slides * 2.4;
        for (let n = this.due(car, i, churn * dry * share, dt); n > 0; n--) {
          const puff = from(0.24, 0.3, 0.5 + random() * 0.9, 0.9);
          Object.assign(puff, { life: 1.7 + random() * 1.6, size: 0.5 + random() * 0.3, grow: 2.4 + random() * 2.2, drag: 1.7, lift: 0.35, color: dust.color, density: (0.13 + 0.2 * smoothstep(3, 26, speed)) * dry });
          this.add(puff);
        }
        // Bits of ground torn loose fly off behind a wheel that spins or slides.
        for (let n = this.due(car, 4 + i, Math.min(slip * slides * 3.4, 34) * share, dt); n > 0; n--) {
          const puff = from(0.55, 0.4, 1.2 + random() * 2.8, 1.4);
          const kick = -Math.sign(wheel.speed * radius - speed || 1) * Math.min(slip, 9) * (0.3 + random() * 0.5);
          puff.vx += -back.x * kick;
          puff.vz += -back.z * kick;
          Object.assign(puff, { life: 0.55 + random() * 0.45, size: 0.022 + random() * 0.045, grow: 0, drag: 0.5, lift: -9.8, color: dust.clod, density: 1 });
          this.add(puff);
        }
        return;
      }
      if (surface.name === 'water') {
        for (let n = this.due(car, 8 + i, Math.min(speed * 2.6, 40) * share, dt); n > 0; n--) {
          const puff = from(0.5, 1 + random() * 3, 1.2 + random() * 2.6, 1);
          Object.assign(puff, { life: 0.7 + random() * 0.4, size: 0.2, grow: 1.1, drag: 1, lift: -9.8, color: WATER, density: 0.42 });
          this.add(puff);
        }
        return;
      }

      // Rubber that slides over dry pavement burns.
      const burns = slides * Math.max(slip - 2.2, 0) * (1 - 0.93 * wet) * clamp(wheel.load / 4200, 0.3, 1.3);
      for (let n = this.due(car, 12 + i, Math.min(burns * 2.3, 46) * share, dt); n > 0; n--) {
        const thick = smoothstep(0, 11, burns);
        const puff = from(0.2, 0.2, 0.25 + random() * 0.5, 0.55);
        Object.assign(puff, { life: 1.5 + random() * 1.3 + thick * 1.5, size: 0.34 + random() * 0.2, grow: 1.7 + random() * 1.4 + thick * 1.7, drag: 2.3, lift: 0.85, color: SMOKE, density: 0.11 + 0.22 * thick });
        this.add(puff);
      }

      if (wet < 0.05) return;
      // Tires wring the road dry and throw the water up behind them.
      const throws = Math.min(Math.max(speed - 5, 0) * 0.8, 26) * wet * (i > 1 ? 1 : 0.7) * (0.6 + deep * 0.8);
      for (let n = this.due(car, 16 + i, throws * share, dt); n > 0; n--) {
        const fast = smoothstep(7, 42, speed);
        const puff = from(0.66, 0.3 + random() * 0.6, 0.4 + random() * (0.7 + fast * 1.5), 0.8);
        Object.assign(puff, { life: 0.7 + random() * 0.7 + fast * 0.4, size: 0.3 + random() * 0.3, grow: 1 + random() * 1.2 + fast * 1.4, drag: 1.8, lift: -0.9, color: WATER, density: (0.05 + 0.1 * fast) * (0.7 + 0.5 * deep) });
        this.add(puff);
      }
      // A puddle parts to both sides.
      for (let n = this.due(car, 20 + i, Math.min(Math.max(speed - 4, 0) * 1.5, 42) * smoothstep(0.25, 0.8, deep) * share, dt); n > 0; n--) {
        const fast = smoothstep(4, 30, speed);
        const puff = from(0.72, 1 + random() * (1.6 + fast * 3), 0.7 + random() * (1 + fast * 2), 0.5);
        Object.assign(puff, { life: 0.4 + random() * 0.3, size: 0.1 + random() * 0.1, grow: 0.5 + fast * 0.7, drag: 0.9, lift: -9.8, color: WATER, density: 0.34 });
        this.add(puff);
      }
    });
  }

  private passerby(dt: number, car: Passerby, wet: number, share: number): void {
    const { position: p, velocity: v, heading, unpaved } = car;
    const speed = Math.hypot(v.x, v.z);
    const [fx, fz] = [-Math.sin(heading), -Math.cos(heading)];
    const { random, puff } = this;
    const throws = unpaved ? Math.min(speed * 0.9, 16) * (1 - 0.95 * wet) : Math.min(Math.max(speed - 6, 0) * 0.9, 18) * wet;
    for (let n = this.due(car, 0, throws * share, dt); n > 0; n--) {
      const [side, late] = [random() < 0.5 ? -1 : 1, random() * dt];
      puff.x = p.x - fx * car.halfLength * 0.62 + side * fz * car.halfWidth * 0.8 - v.x * late;
      puff.y = p.y + 0.06;
      puff.z = p.z - fz * car.halfLength * 0.62 - side * fx * car.halfWidth * 0.8 - v.z * late;
      const keeps = unpaved ? 0.24 : 0.62;
      puff.vx = v.x * keeps + this.around(0.8);
      puff.vy = 0.4 + random() * 1.1;
      puff.vz = v.z * keeps + this.around(0.8);
      if (unpaved) Object.assign(puff, { life: 1.6 + random() * 1.4, size: 0.5, grow: 2.4 + random() * 1.6, drag: 1.7, lift: 0.35, color: DUST.dirt!.color, density: 0.24 * (1 - 0.95 * wet) });
      else Object.assign(puff, { life: 0.8 + random() * 0.6, size: 0.3, grow: 1.4 + random(), drag: 1.8, lift: -0.9, color: WATER, density: 0.13 });
      this.add(puff);
    }
  }
}
