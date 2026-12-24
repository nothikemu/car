import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { MPH, headingOf } from '../../src/core/math';
import { PlaceholderVehicle } from '../../src/sim/placeholder-vehicle';
import type { DriverInputs } from '../../src/sim/driver-inputs';

const DT = 0.001;
const G = 9.80665;
const inputs = (over: Partial<DriverInputs> = {}): DriverInputs => ({ throttle: 0, brake: 0, steer: 0, ...over });

function drive(car: PlaceholderVehicle, seconds: number, over: Partial<DriverInputs>) {
  const i = inputs(over);
  for (let t = 0; t < seconds; t += DT) car.step(DT, i);
}

describe('straight line', () => {
  test('reaches 60 mph in about three seconds', () => {
    const car = new PlaceholderVehicle(coupe);
    let t = 0;
    while (car.state.speed < 60 * MPH && t < 10) {
      car.step(DT, inputs({ throttle: 1 }));
      t += DT;
    }
    expect(t).toBeGreaterThan(2.7);
    expect(t).toBeLessThan(3.3);
  });

  test('settles at about 205 mph', () => {
    const car = new PlaceholderVehicle(coupe);
    drive(car, 120, { throttle: 1 });
    expect(car.state.speed / MPH).toBeGreaterThan(200);
    expect(car.state.speed / MPH).toBeLessThan(210);
  });

  test('drives toward -Z at heading zero', () => {
    const car = new PlaceholderVehicle(coupe);
    drive(car, 2, { throttle: 1 });
    expect(car.state.position.z).toBeLessThan(-10);
    expect(car.state.position.x).toBeCloseTo(0, 9);
  });

  test('brakes from 60 mph to a full stop without rolling back', () => {
    const car = new PlaceholderVehicle(coupe);
    car.reset(0, 0, 0, 60 * MPH);
    drive(car, 2.7, { brake: 1 });
    expect(car.state.speed).toBe(0);
    drive(car, 5, {});
    expect(car.state.speed).toBe(0);
  });

  test('turns each wheel by distance over tire radius', () => {
    const car = new PlaceholderVehicle(coupe);
    drive(car, 3, { throttle: 1 });
    const distance = -car.state.position.z;
    expect(car.state.wheels[0].spin).toBeCloseTo(distance / coupe.tireRadiusFront, 6);
    expect(car.state.wheels[3].spin).toBeCloseTo(distance / coupe.tireRadiusRear, 6);
  });
});

describe('steering', () => {
  test('steering right curves the path right', () => {
    const car = new PlaceholderVehicle(coupe);
    car.reset(0, 0, 0, 15);
    drive(car, 1, { steer: 0.3, throttle: 0.2 });
    expect(car.state.position.x).toBeGreaterThan(0.5);
    expect(headingOf(car.state.orientation)).toBeLessThan(0);
  });

  test('steers the front wheels only', () => {
    const car = new PlaceholderVehicle(coupe);
    car.step(DT, inputs({ steer: 1 }));
    const [fl, fr, rl, rr] = car.state.wheels;
    expect(fl.steer).toBeLessThan(0);
    expect(fr.steer).toBe(fl.steer);
    expect(rl.steer).toBe(0);
    expect(rr.steer).toBe(0);
  });

  test('full lock is 450 degrees at the wheel and matches the steering ratio', () => {
    const car = new PlaceholderVehicle(coupe);
    car.step(DT, inputs({ steer: -1 }));
    expect((car.state.steeringWheel * 180) / Math.PI).toBeCloseTo(450, 9);
    expect(car.state.steeringWheel / car.state.wheels[0].steer).toBeCloseTo(coupe.steeringRatio, 9);
  });

  test('drives a circle of wheelbase over tan(steer) at walking pace', () => {
    const car = new PlaceholderVehicle(coupe);
    car.reset(0, 0, 0, 2);
    // Hold 2 m/s against rolling drag while turning, long enough to pass the opposite side of the circle.
    const xs: number[] = [];
    for (let t = 0; t < 40; t += DT) {
      car.state.speed = 2;
      car.step(DT, inputs({ steer: 0.5 }));
      xs.push(car.state.position.x);
    }
    const steer = Math.abs(car.state.wheels[0].steer);
    const rearRadius = coupe.wheelbase / Math.tan(steer);
    const middleRadius = Math.hypot(rearRadius, coupe.wheelbase / 2);
    const width = Math.max(...xs) - Math.min(...xs);
    expect(Math.abs(width - 2 * middleRadius)).toBeLessThan(0.15);
  });

  test('never corners harder than the grip cap', () => {
    for (const speed of [5, 15, 30, 60, 90]) {
      for (const steer of [-1, -0.3, 0.3, 1]) {
        const car = new PlaceholderVehicle(coupe);
        car.reset(0, 0, 0, speed);
        for (let i = 0; i < 3000; i++) {
          car.step(DT, inputs({ steer, throttle: 1 }));
          expect(Math.abs(car.state.accelRight)).toBeLessThanOrEqual(1.0 * G + 1e-9);
        }
      }
    }
  });
});

describe('brake lights', () => {
  test('follow the brake while driving forward', () => {
    const car = new PlaceholderVehicle(coupe);
    car.reset(0, 0, 0, 20);
    car.step(DT, inputs({ brake: 0.6 }));
    expect(car.state.brake).toBe(0.6);
    car.step(DT, inputs({ throttle: 1 }));
    expect(car.state.brake).toBe(0);
  });

  test('go out in reverse, where the brake key drives the car', () => {
    const car = new PlaceholderVehicle(coupe);
    drive(car, 2, { brake: 1 });
    expect(car.state.speed).toBeLessThan(0);
    expect(car.state.brake).toBe(0);
  });
});

describe('reverse', () => {
  test('holding the brake at a stop backs the car up, and throttle drives off again', () => {
    const car = new PlaceholderVehicle(coupe);
    drive(car, 2, { brake: 1 });
    expect(car.state.speed).toBeLessThan(-1);
    expect(car.state.position.z).toBeGreaterThan(0.5);

    drive(car, 4, { throttle: 1 });
    expect(car.state.speed).toBeGreaterThan(5);
  });

  test('a braking stop pauses before it reverses', () => {
    const car = new PlaceholderVehicle(coupe);
    car.reset(0, 0, 0, 10);
    let stoppedFor = 0;
    for (let t = 0; t < 3 && car.state.speed >= 0; t += DT) {
      car.step(DT, inputs({ brake: 1 }));
      if (car.state.speed === 0) stoppedFor += DT;
    }
    expect(stoppedFor).toBeGreaterThan(0.25);
  });
});

describe('robustness', () => {
  test('a minute of random inputs leaves every number finite', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const car = new PlaceholderVehicle(coupe);
    let i = inputs();
    for (let n = 0; n < 60000; n++) {
      if (n % 150 === 0) i = inputs({ throttle: random(), brake: random(), steer: random() * 2 - 1 });
      car.step(DT, i);
    }
    const flat = JSON.stringify(car.state, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? 'BAD' : v));
    expect(flat).not.toContain('BAD');
  });

  test('inputs outside their range are limited', () => {
    const [wild, sane] = [new PlaceholderVehicle(coupe), new PlaceholderVehicle(coupe)];
    drive(wild, 1, { throttle: 50, steer: 9 });
    drive(sane, 1, { throttle: 1, steer: 1 });
    expect(wild.state).toEqual(sane.state);
  });

  test('reset clears all motion', () => {
    const car = new PlaceholderVehicle(coupe);
    drive(car, 3, { throttle: 1, steer: 0.4 });
    car.reset(10, -20, 0.5);
    const fresh = new PlaceholderVehicle(coupe);
    fresh.reset(10, -20, 0.5);
    expect(car.state).toEqual(fresh.state);
    expect(car.state.position.x).toBe(10);
    expect(headingOf(car.state.orientation)).toBeCloseTo(0.5, 12);
  });
});
