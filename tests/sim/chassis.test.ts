import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { createDriverInputs, type DriverInputs } from '../../src/sim/driver-inputs';
import { bumpAt, LevelGround, SURFACES, type Ground, type GroundPoint, type Obstacle, type Surface } from '../../src/sim/ground';
import { Vehicle } from '../../src/sim/vehicle';

const DT = 0.001;
const G = 9.80665;
const DEGREE = Math.PI / 180;

/** Ground that falls by `tilt` radians toward a heading: 0 is down toward +Z, a quarter turn is down toward +X. */
class Slope implements Ground {
  constructor(
    private readonly tilt: number,
    private readonly way = 0,
  ) {}

  at(x: number, z: number, _near: number, out: GroundPoint): GroundPoint {
    const [fall, sin, cos] = [Math.tan(this.tilt), Math.sin(this.way), Math.cos(this.way)];
    const k = 1 / Math.hypot(fall, 1);
    return Object.assign(out, { height: -fall * (x * sin + z * cos), nx: fall * sin * k, ny: k, nz: fall * cos * k, surface: SURFACES.asphalt });
  }

  obstacles(): void {}
}

function drive(car: Vehicle, seconds: number, over: Partial<DriverInputs> = {}, watch?: () => void) {
  const inputs = { ...createDriverInputs(), ...over };
  for (let t = 0; t < seconds; t += DT) {
    car.step(DT, inputs);
    watch?.();
  }
}

const onGround = (surface: Surface, ...solid: Obstacle[]) => new LevelGround(surface, solid);

describe('on its springs', () => {
  test('stands level, with its weight where the car says it is', () => {
    const car = new Vehicle(coupe);
    drive(car, 2);
    const { wheels, pitch, roll, position } = car.state;
    const total = wheels.reduce((sum, { load }) => sum + load, 0);
    expect(total / (coupe.massKg * G)).toBeCloseTo(1, 2);
    expect((wheels[0].load + wheels[1].load) / total).toBeCloseTo(coupe.frontWeight, 1);
    expect(Math.abs(pitch)).toBeLessThan(0.2 * DEGREE);
    expect(Math.abs(roll)).toBeLessThan(0.2 * DEGREE);
    expect(Math.abs(position.y)).toBeLessThan(0.01);
  });

  test('dives under braking, squats under power, and leans out of a corner', () => {
    const at = (speed: number, over: Partial<DriverInputs>, seconds: number) => {
      const car = new Vehicle(coupe);
      car.reset(0, 0, 0, speed);
      drive(car, seconds, over);
      return car.state;
    };
    const braking = at(40, { brake: 1 }, 1).pitch / DEGREE;
    expect(braking).toBeLessThan(-0.8);
    expect(braking).toBeGreaterThan(-2.2);
    expect(at(8, { throttle: 1 }, 1.2).pitch / DEGREE).toBeGreaterThan(0.4);
    // Turning right pushes the car right, so it leans to the left: its right side comes up.
    const corner = at(25, { steer: 0.2 }, 1.5);
    expect(corner.accelRight / G).toBeGreaterThan(0.9);
    expect(corner.roll / DEGREE).toBeGreaterThan(1);
    expect(corner.roll / DEGREE).toBeLessThan(3.5);
  });

  test('moves weight to the outside wheels in a corner', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 25);
    drive(car, 1.5, { steer: 0.2 });
    const [fl, fr, rl, rr] = car.state.wheels;
    expect(fl.load).toBeGreaterThan(fr.load * 2);
    expect(rl.load).toBeGreaterThan(rr.load * 1.5);
  });

  test('keeps its tires on the ground while the body moves over them', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 40);
    drive(car, 2, { brake: 0.8, steer: 0.05 }, () => {
      for (const wheel of car.chassis.wheels) {
        const hub = car.chassis.body.point({ x: 0, y: 0, z: 0 }, wheel.x, wheel.y + wheel.travel, wheel.z);
        expect(Math.abs(hub.y - wheel.radius - bumpAt(hub.x, hub.z))).toBeLessThan(0.006);
      }
    });
  });

  test('lands from a jump without going through the ground or bouncing off', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 25);
    car.chassis.body.position.y += 1.6;
    let [lowest, highest] = [9, -9];
    drive(car, 0.9, {}, () => (lowest = Math.min(lowest, car.state.position.y)));
    drive(car, 2.5, {}, () => (highest = Math.max(highest, car.state.position.y)));
    expect(lowest).toBeGreaterThan(-0.17);
    expect(highest).toBeLessThan(0.25);
    expect(car.state.speed).toBeGreaterThan(18);
  });
});

describe('on a slope', () => {
  test.each([0, Math.PI / 2, 2.2])('stays where it was parked (way %f)', (way) => {
    const car = new Vehicle(coupe, new Slope(0.2, way));
    drive(car, 6);
    expect(Math.hypot(car.state.position.x, car.state.position.z)).toBeLessThan(0.05);
  });

  test('rolls downhill in neutral with nobody on the brake, and pulls away uphill', () => {
    const ground = new Slope(0.12);
    const loose = new Vehicle(coupe, ground);
    loose.setMode('clutch');
    drive(loose, 3);
    expect(loose.state.position.z).toBeGreaterThan(3);

    const climbing = new Vehicle(coupe, ground);
    let back = 0;
    drive(climbing, 4, { throttle: 0.6 }, () => (back = Math.max(back, climbing.state.position.z)));
    expect(back).toBeLessThan(0.4);
    expect(climbing.state.speed).toBeGreaterThan(10);
    expect(climbing.state.position.y).toBeGreaterThan(1.5);
  });
});

describe('at the limit', () => {
  test('stops from 60 mph in about 100 feet with anti-lock brakes, and still steers', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 26.82);
    drive(car, 4, { brake: 1 });
    expect(-car.state.position.z * 3.281).toBeGreaterThan(85);
    expect(-car.state.position.z * 3.281).toBeLessThan(112);

    const [steady, locked] = [new Vehicle(coupe), new Vehicle(coupe)];
    locked.aids.antiLock = locked.aids.stability = false;
    for (const each of [steady, locked]) {
      each.reset(0, 0, 0, 26.82);
      drive(each, 1.6, { brake: 1, steer: 0.35 });
    }
    expect(steady.state.position.x).toBeGreaterThan(locked.state.position.x + 1);
  });

  test('traction control keeps a floored start straight. Without it the wheels light up', () => {
    const slip = (traction: boolean) => {
      const car = new Vehicle(coupe);
      car.aids.traction = traction;
      let most = 0;
      drive(car, 3, { throttle: 1 }, () => (most = Math.max(most, car.state.wheels[2].slip)));
      return { most, speed: car.state.speed };
    };
    const [helped, raw] = [slip(true), slip(false)];
    expect(helped.most).toBeLessThan(2);
    expect(raw.most).toBeGreaterThan(4);
    expect(helped.speed).toBeGreaterThan(raw.speed);
  });

  test('loose ground makes for longer stops and slower starts than a road', () => {
    const measure = (surface: Surface) => {
      const [stopping, starting] = [new Vehicle(coupe, onGround(surface)), new Vehicle(coupe, onGround(surface))];
      stopping.reset(0, 0, 0, 25);
      drive(stopping, 7, { brake: 1 });
      drive(starting, 5, { throttle: 1 });
      return { stop: -stopping.state.position.z, speed: starting.state.speed };
    };
    const [road, dirt, grass, sand] = [SURFACES.asphalt, SURFACES.dirt, SURFACES.grass, SURFACES.sand].map(measure);
    expect(dirt!.stop).toBeGreaterThan(road!.stop * 1.2);
    expect(grass!.stop).toBeGreaterThan(dirt!.stop);
    expect(dirt!.speed).toBeLessThan(road!.speed * 0.75);
    expect(sand!.speed).toBeLessThan(grass!.speed);
    expect(sand!.speed).toBeGreaterThan(8);
  });
});

describe('running into things', () => {
  const rail: Obstacle = { kind: 'wall', ax: 6, az: 400, bx: 6, bz: -400, bottom: -1, top: 1 };
  const tree: Obstacle = { kind: 'post', x: 0.3, z: -20, radius: 0.2, bottom: -1, top: 6 };

  test('a rail at a flat angle turns the car along it and costs a little speed', () => {
    const car = new Vehicle(coupe, onGround(SURFACES.asphalt, rail));
    car.reset(0, 0, -0.25, 30);
    let hit = 0;
    drive(car, 2.5, { throttle: 0.3 }, () => {
      hit = Math.max(hit, car.state.hit);
      expect(car.state.position.x).toBeLessThan(6);
    });
    expect(hit).toBeGreaterThan(0.2);
    expect(car.state.speed).toBeGreaterThan(20);
    expect(Math.abs(car.state.sideways)).toBeLessThan(2);
  });

  test('a tree stops it, and does not end up inside the car', () => {
    const car = new Vehicle(coupe, onGround(SURFACES.asphalt, tree));
    car.reset(0, 0, 0, 25);
    let ahead = 0;
    drive(car, 0.8, {}, () => (ahead = Math.min(ahead, car.state.position.z)));
    expect(ahead).toBeGreaterThan(-20 + coupe.size.halfLength - 0.45);
    expect(Math.hypot(car.state.speed, car.state.sideways)).toBeLessThan(9);
    expect(car.state.hit).toBeGreaterThan(0);
  });

  test('something lower than the bumper or higher than the roof is no obstacle', () => {
    for (const heights of [{ bottom: -3, top: -0.5 }, { bottom: 5, top: 9 }]) {
      const car = new Vehicle(coupe, onGround(SURFACES.asphalt, { ...tree, ...heights }));
      car.reset(0, 0, 0, 25);
      drive(car, 1.5);
      expect(car.state.position.z).toBeLessThan(-30);
    }
  });

  test('a car on its roof slides to a stop', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 20);
    const { body } = car.chassis;
    body.position.y = 1.2;
    Object.assign(body.orientation, { x: 0, y: 0, z: 1, w: 0 });
    drive(car, 8);
    expect(Math.hypot(body.velocity.x, body.velocity.y, body.velocity.z)).toBeLessThan(0.3);
    expect(body.position.y).toBeGreaterThan(0.3);
  });
});
