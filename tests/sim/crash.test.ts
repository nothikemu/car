import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { SURFACES, type Ground, type GroundPoint } from '../../src/sim/ground';
import { Vehicle } from '../../src/sim/vehicle';

/** Steep heaps and holes, a few meters across, where a car lies on its belly and catches everywhere. */
class Rubble implements Ground {
  constructor(private readonly tall: number) {}
  height(x: number, z: number): number {
    return this.tall * Math.sin(x * 1.1) * Math.sin(z * 0.9);
  }
  at(x: number, z: number, _near: number, out: GroundPoint): GroundPoint {
    const [dx, dz] = [this.tall * 1.1 * Math.cos(x * 1.1) * Math.sin(z * 0.9), this.tall * 0.9 * Math.sin(x * 1.1) * Math.cos(z * 0.9)];
    const k = 1 / Math.hypot(dx, 1, dz);
    return Object.assign(out, { height: this.height(x, z), nx: -dx * k, ny: k, nz: -dz * k, surface: SURFACES.grass });
  }
  obstacles(): void {}
}

describe('a car among rocks', () => {
  test('loses its speed and its spin there, and never gains any', () => {
    for (const [tall, speed, spin] of [[0.5, 20, 0], [0.8, 15, 4], [1.1, 25, -6], [0.8, 8, 12]] as const) {
      const car = new Vehicle(coupe, new Rubble(tall));
      car.stopEngine();
      car.reset(0, 0, 0.4, speed);
      car.chassis.body.spin.y = spin;
      const idle = { ...createDriverInputs(), brake: 0.2 };
      const { body } = car.chassis;
      const energy = () => {
        const { velocity: v, spin: w, right: r, up: u, back: b, position: p } = body;
        const along = (a: typeof r) => w.x * a.x + w.y * a.y + w.z * a.z;
        const { pitch, yaw, roll } = coupe.inertia;
        return 0.5 * (coupe.massKg * (v.x ** 2 + v.y ** 2 + v.z ** 2) + pitch * along(r) ** 2 + yaw * along(u) ** 2 + roll * along(b) ** 2) + coupe.massKg * 9.81 * (p.y + 2 * tall);
      };
      const start = energy();
      let [most, fastest] = [0, 0];
      for (let i = 0; i < 12000; i++) {
        car.step(0.001, idle);
        most = Math.max(most, energy());
        fastest = Math.max(fastest, Math.hypot(body.spin.x, body.spin.y, body.spin.z));
      }
      const label = `${tall} m, ${speed} m/s, ${spin} rad/s`;
      expect(most / start, label).toBeLessThan(1.25);
      expect(fastest, label).toBeLessThan(16);
      expect(energy() / start, label).toBeLessThan(0.75);
      expect(Math.hypot(body.velocity.x, body.velocity.z), label).toBeLessThan(6);
    }
  });
});

describe('a car on its roof', () => {
  test('stops spinning, whatever the stability control thinks of it', () => {
    for (const spin of [3, -3]) {
      const car = new Vehicle(coupe);
      car.reset(0, 0, 0, 15);
      const { body } = car.chassis;
      // Half a turn about the back axis, and down onto the road.
      Object.assign(body.orientation, { x: 0, y: 0, z: 1, w: 0 });
      body.position.y = 1.05;
      Object.assign(body.velocity, { x: 0, y: 0, z: -15 });
      body.spin.y = spin;
      body.step(0);
      let fastest = 0;
      for (let i = 0; i < 9000; i++) {
        car.step(0.001, { ...createDriverInputs(), throttle: 1, steer: 1 });
        if (i > 1500) fastest = Math.max(fastest, Math.abs(body.spin.y));
      }
      expect(fastest).toBeLessThan(4);
      expect(Math.abs(body.spin.y)).toBeLessThan(0.5);
    }
  });
});

/** A road eight meters wide, with a bank on its right that rises this much per meter. */
class Bank implements Ground {
  constructor(private readonly steep: number) {}
  at(x: number, _z: number, _near: number, out: GroundPoint): GroundPoint {
    const over = x > 4;
    const k = 1 / Math.hypot(this.steep, 1);
    return Object.assign(out, { height: over ? (x - 4) * this.steep : 0, nx: over ? -this.steep * k : 0, ny: over ? k : 1, nz: 0, surface: !over ? SURFACES.asphalt : this.steep > 0.87 ? SURFACES.rock : SURFACES.grass });
  }
  obstacles(): void {}
}

describe('a car that runs up the side of a cutting', () => {
  const run = (steep: number, speed: number, angle: number, help: boolean) => {
    const car = new Vehicle(coupe, new Bank(steep));
    Object.assign(car.aids, { stability: help });
    car.reset(1.5, 0, -angle, speed);
    const { body } = car.chassis;
    const rest = body.position.y;
    let [highest, flattest, fastest] = [0, 1, 0];
    for (let i = 0; i < 4000; i++) {
      // Steers away from it, after a moment.
      car.step(0.001, { ...createDriverInputs(), throttle: 0.3, steer: i > 300 && i < 1300 ? -0.12 : 0 });
      highest = Math.max(highest, body.position.y - rest);
      flattest = Math.min(flattest, body.up.y);
      fastest = Math.max(fastest, body.velocity.y);
    }
    return { highest, flattest, fastest, speed: Math.hypot(body.velocity.x, body.velocity.z), up: body.up.y };
  };
  const cases = [[1.05, 17, 0.1], [1.05, 17, 0.45], [1.4, 17, 0.2], [2.5, 30, 0.1], [1.05, 30, 0.15], [0.65, 17, 0.3], [0.65, 30, 0.15], [0.45, 17, 0.3]] as const;

  test.each(cases)('is not thrown into the air by a bank that rises %f per meter, at %i m/s and %f rad', (steep, speed, angle) => {
    // At most as fast upward as it came at the bank, and as high as that speed can carry it.
    const into = speed * Math.sin(angle);
    const { highest, fastest } = run(steep, speed, angle, false);
    expect(fastest).toBeLessThan(into * 0.9 + 0.6);
    expect(highest).toBeLessThan((into * into) / (2 * 9.81) + 0.45);
  });

  test.each(cases)('comes down on its wheels with driving help: %f per meter, %i m/s, %f rad', (steep, speed, angle) => {
    const result = run(steep, speed, angle, true);
    expect(result.flattest).toBeGreaterThan(0.6);
    expect(result.up).toBeGreaterThan(0.85);
    expect(result.speed).toBeGreaterThan(speed * 0.6);
  });
});

describe('a jump that starts with one side of the car', () => {
  test('ends on four wheels with driving help, and on the roof without', () => {
    const ends = [true, false].map((help) => {
      const car = new Vehicle(coupe);
      Object.assign(car.aids, { stability: help });
      car.reset(0, 0, 0, 25);
      const { body } = car.chassis;
      body.position.y += 0.6;
      body.velocity.y = 3.5;
      // Rolling to the left.
      Object.assign(body.spin, { x: body.back.x * 2.6, y: 0, z: body.back.z * 2.6 });
      let flattest = 1;
      for (let i = 0; i < 5000; i++) {
        car.step(0.001, createDriverInputs());
        flattest = Math.min(flattest, body.up.y);
      }
      return { flattest, up: body.up.y };
    });
    expect(ends[0]!.flattest).toBeGreaterThan(0.5);
    expect(ends[0]!.up).toBeGreaterThan(0.99);
    expect(ends[1]!.flattest).toBeLessThan(0);
  });
});
