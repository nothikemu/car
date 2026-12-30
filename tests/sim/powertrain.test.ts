import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { MPH } from '../../src/core/math';
import type { DriverInputs } from '../../src/sim/driver-inputs';
import { Vehicle } from '../../src/sim/vehicle';

const DT = 0.001;
const inputs = (over: Partial<DriverInputs> = {}): DriverInputs => ({ throttle: 0, brake: 0, steer: 0, clutch: 0, handbrake: 0, ...over });

function drive(car: Vehicle, seconds: number, over: Partial<DriverInputs>, watch?: () => void) {
  const i = inputs(over);
  for (let t = 0; t < seconds; t += DT) {
    car.step(DT, i);
    watch?.();
  }
}

const mph = (car: Vehicle) => car.state.speed / MPH;

describe('against the spec sheet', () => {
  test('0-60 mph in 3.0 s with launch control, timed after one foot of rollout', () => {
    const car = new Vehicle(coupe);
    drive(car, 2.5, { throttle: 1, brake: 1 });
    expect(car.state.speed).toBe(0);
    expect(car.state.rpm).toBeGreaterThan(3500);

    let [t, started] = [0, 0];
    while (mph(car) < 60 && t < 8) {
      car.step(DT, inputs({ throttle: 1 }));
      t += DT;
      if (!started && -car.state.position.z > 0.3048) started = t;
    }
    expect(Math.abs(t - started - 3.0)).toBeLessThan(0.15);
  });

  test('just flooring it from a standstill is slower, because the turbo has to wake up', () => {
    const car = new Vehicle(coupe);
    let t = 0;
    while (mph(car) < 60 && t < 8) {
      car.step(DT, inputs({ throttle: 1 }));
      t += DT;
    }
    expect(t).toBeGreaterThan(3.3);
    expect(t).toBeLessThan(4.4);
  });

  test.each([
    [1, 62],
    [2, 89],
    [3, 119],
    [4, 151],
    [5, 187],
  ])('gear %i runs out at %i mph', (gear, target) => {
    const speed = (((7500 * Math.PI) / 30) * coupe.rollingRadius) / (coupe.gearbox.ratios[gear - 1]! * coupe.gearbox.final);
    expect(Math.abs(speed / MPH - target)).toBeLessThan(1);

    const car = new Vehicle(coupe);
    car.setMode('paddles');
    car.reset(0, 0, 0, speed * 0.97);
    car.selectGear(gear);
    drive(car, 4, { throttle: 1 });
    expect(car.state.gear).toBe(gear);
    expect(Math.abs(mph(car) - target)).toBeLessThan(3);
  });

  test('runs up to about 205 mph in sixth', () => {
    const car = new Vehicle(coupe);
    drive(car, 90, { throttle: 1 });
    expect(car.state.gear).toBe(6);
    expect(Math.abs(mph(car) - 205)).toBeLessThan(5);
  });

  test('shifts up between 7,200 rpm and the limiter at full throttle', () => {
    const car = new Vehicle(coupe);
    const shifts: number[] = [];
    let last = 1;
    let rpm = 0;
    drive(car, 45, { throttle: 1 }, () => {
      const { shift } = car.state;
      if (shift.to !== last) {
        shifts.push(rpm);
        last = shift.to;
      }
      rpm = car.state.rpm;
    });
    expect(last).toBe(6);
    expect(shifts).toHaveLength(5);
    for (const at of shifts) {
      expect(at).toBeGreaterThan(7200);
      expect(at).toBeLessThan(7600);
    }
  });
});

describe('automatic', () => {
  test('eases off gently: short shifts on light throttle', () => {
    const car = new Vehicle(coupe);
    let most = 0;
    drive(car, 25, { throttle: 0.22 }, () => (most = Math.max(most, car.state.rpm)));
    expect(most).toBeLessThan(4200);
    expect(car.state.gear).toBeGreaterThan(3);
  });

  test('kicks down when floored', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 60 * MPH);
    drive(car, 6, { throttle: 0.15 });
    const cruising = car.state.gear;
    drive(car, 1.5, { throttle: 1 });
    expect(car.state.gear).toBeLessThan(cruising - 1);
  });

  test('comes down through the gears while braking and does not stall at the end', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 120 * MPH);
    drive(car, 1, { throttle: 0.3 });
    const seen = new Set<number>();
    drive(car, 8, { brake: 0.65 }, () => {
      if (car.state.speed > 0.5) seen.add(car.state.gear);
    });
    expect(car.state.speed).toBeLessThanOrEqual(0);
    expect(car.state.running).toBe(true);
    expect(seen.size).toBeGreaterThan(3);
  });

  test('never revs past the limiter, whatever the driver does', () => {
    const car = new Vehicle(coupe);
    let seed = 5;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let most = 0;
    for (let i = 0; i < 80; i++) drive(car, 1, { throttle: random() > 0.4 ? 1 : 0, brake: random() > 0.75 ? 1 : 0 }, () => (most = Math.max(most, car.state.rpm)));
    expect(most).toBeLessThan(7800);
    expect(car.state.health).toBe(1);
  });
});

describe('taking over from the automatic', () => {
  test('a shift by hand is honored for a few seconds, then the automatic decides again', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 25);
    drive(car, 4, { throttle: 0.25 });
    const chosen = car.state.gear;
    car.requestShift(-1);
    drive(car, 2, { throttle: 0.25 });
    expect(car.state.gear).toBe(chosen - 1);
    drive(car, 4, { throttle: 0.25 });
    expect(car.state.gear).toBeGreaterThanOrEqual(chosen);
  });
});

describe('shifting', () => {
  /** Seconds until a shift is over. `watch` runs after every step of it. */
  const timeShift = (car: Vehicle, over: Partial<DriverInputs> = {}, watch?: (t: number) => void) => {
    car.requestShift(1);
    let t = 0;
    do {
      car.step(DT, inputs({ throttle: 0.6, ...over }));
      t += DT;
      watch?.(t);
    } while (car.state.shift.active && t < 2);
    return t;
  };
  const rolling = (mode: 'paddles' | 'manual' | 'clutch') => {
    const car = new Vehicle(coupe);
    car.setMode(mode);
    car.reset(0, 0, 0, 20);
    if (mode !== 'clutch') car.selectGear(2);
    drive(car, 1.5, { throttle: 0.6 });
    return car;
  };

  test('a second pull while the first shift still runs is honored right after', () => {
    for (const mode of ['paddles', 'manual'] as const) {
      const car = rolling(mode);
      const from = car.state.gear;
      car.requestShift(1);
      drive(car, 0.03, { throttle: 0.4 });
      car.requestShift(1);
      drive(car, 1.6, { throttle: 0.4 });
      expect(car.state.gear).toBe(from + 2);
      // One up and one down again cancel each other out.
      car.requestShift(1);
      drive(car, 0.03, { throttle: 0.4 });
      car.requestShift(-1);
      drive(car, 1.6, { throttle: 0.4 });
      expect(car.state.gear).toBe(from + 2);
    }
  });

  test('paddles are quick. A hand has to get to the lever first, and is quicker while it is still there', () => {
    expect(timeShift(rolling('paddles'))).toBeLessThan(0.16);

    const car = rolling('manual');
    const first = timeShift(car);
    expect(first).toBeGreaterThan(0.42);
    expect(first).toBeLessThan(0.56);
    drive(car, 0.4, { throttle: 0.6 });
    const second = timeShift(car);
    expect(second).toBeLessThan(first - 0.08);
    expect(second).toBeGreaterThan(0.3);
  });

  test('gears change with the lever: out of one as it starts to move, into the next as it arrives', () => {
    const car = rolling('manual');
    const from = car.state.gear;
    let [last, started] = [0, 0];
    timeShift(car, {}, (t) => {
      const { gear, shift } = car.state;
      expect(shift.lever).toBeGreaterThanOrEqual(last);
      if (shift.lever === 0) expect(gear).toBe(from);
      else if (shift.lever < 0.99) expect(gear).toBe(0);
      else if (shift.lever === 1) expect(gear).toBe(from + 1);
      if (shift.lever > 0 && !started) started = t;
      last = shift.lever;
    });
    // As long as a hand takes from the wheel to the knob.
    expect(started).toBeGreaterThan(0.16);
    expect(started).toBeLessThan(0.2);
  });

  test('with the clutch down for a while the hand is waiting at the lever', () => {
    const start = (clutchFor: number) => {
      const car = rolling('clutch');
      drive(car, clutchFor, { clutch: 1 });
      let started = 0;
      timeShift(car, { clutch: 1 }, (t) => {
        if (car.state.shift.lever > 0 && !started) started = t;
      });
      return started;
    };
    expect(start(0.4)).toBeLessThan(0.02);
    expect(start(0.05)).toBeGreaterThan(0.1);
  });

  test('downshifts match revs with a blip', () => {
    const car = new Vehicle(coupe);
    car.setMode('manual');
    car.reset(0, 0, 0, 25);
    car.selectGear(3);
    drive(car, 2, { throttle: 0.1 });
    const before = car.state.rpm;
    car.requestShift(-1);
    let [jerk, blip] = [0, 0];
    drive(car, 0.8, {}, () => {
      jerk = Math.max(jerk, -car.state.accelForward);
      blip = Math.max(blip, car.state.throttle);
    });
    expect(car.state.gear).toBe(2);
    expect(car.state.rpm).toBeGreaterThan(before * 1.15);
    expect(blip).toBeGreaterThan(0.1);
    expect(jerk).toBeLessThan(6);
  });

  test('refuses a downshift that would over-rev, except where the driver works the clutch', () => {
    const car = new Vehicle(coupe);
    car.setMode('manual');
    car.reset(0, 0, 0, 100 * MPH);
    car.selectGear(4);
    drive(car, 0.6, { throttle: 0.3 });
    car.selectGear(2);
    drive(car, 0.6, { throttle: 0.3 });
    expect(car.state.gear).toBe(4);
    expect(car.state.health).toBe(1);
  });

  test('changing mode on the move keeps the gear and the revs', () => {
    const car = new Vehicle(coupe);
    drive(car, 5, { throttle: 0.6 });
    for (const mode of ['paddles', 'manual', 'clutch', 'automatic'] as const) {
      const [gear, rpm] = [car.state.gear, car.state.rpm];
      car.setMode(mode);
      car.step(DT, inputs({ throttle: 0.4 }));
      expect(car.state.gear).toBe(gear);
      expect(Math.abs(car.state.rpm - rpm)).toBeLessThan(60);
      drive(car, 0.3, { throttle: 0.4 });
    }
  });
});

describe('with a clutch pedal', () => {
  const manual = (speed = 0) => {
    const car = new Vehicle(coupe);
    car.setMode('clutch');
    car.reset(0, 0, 0, speed);
    return car;
  };

  test('will not take a gear with the clutch up, and takes it with the clutch down', () => {
    const car = manual();
    car.selectGear(0);
    drive(car, 0.5, { clutch: 1 });
    expect(car.state.gear).toBe(0);
    car.selectGear(1);
    drive(car, 0.5, { clutch: 0 });
    expect(car.state.gear).toBe(0);
    car.selectGear(1);
    expect(car.state.refused || car.gearbox.refused > 0).toBe(true);
    drive(car, 0.1, { clutch: 1 });
    car.selectGear(1);
    drive(car, 0.5, { clutch: 1 });
    expect(car.state.gear).toBe(1);
  });

  test('dumping the clutch at idle stalls it, and the starter brings it back', () => {
    const car = manual();
    drive(car, 0.5, { clutch: 1 });
    car.selectGear(1);
    drive(car, 0.5, { clutch: 1 });
    drive(car, 1.5, { clutch: 0, brake: 0.4 });
    expect(car.state.running).toBe(false);
    drive(car, 0.3, { clutch: 1 });
    car.startEngine();
    drive(car, 2, { clutch: 1 });
    expect(car.state.running).toBe(true);
  });

  test('taking over the clutch at a standstill finds neutral, so nothing stalls', () => {
    const car = new Vehicle(coupe);
    drive(car, 1, {});
    expect(car.state.gear).toBe(1);
    car.setMode('clutch');
    drive(car, 2, {});
    expect([car.state.gear, car.state.running]).toEqual([0, true]);
  });

  test('wanting to go starts a stalled engine, in neutral if the clutch is up', () => {
    const car = manual(5);
    car.stopEngine();
    drive(car, 0.5, {});
    car.startEngine();
    drive(car, 1.5, { throttle: 0.1 });
    expect([car.state.gear, car.state.running]).toEqual([0, true]);
  });

  test('a careful release with some gas pulls away', () => {
    const car = manual();
    drive(car, 0.4, { clutch: 1 });
    car.selectGear(1);
    drive(car, 0.4, { clutch: 1, throttle: 0.12 });
    for (let t = 0; t < 2; t += DT) car.step(DT, inputs({ clutch: 1 - t / 2, throttle: 0.16 }));
    drive(car, 1, { throttle: 0.3 });
    expect(car.state.running).toBe(true);
    expect(car.state.speed).toBeGreaterThan(3);
  });

  test('a money shift over-revs the engine and costs it', () => {
    const car = manual(120 * MPH);
    drive(car, 0.3, { throttle: 0.4 });
    drive(car, 0.1, { clutch: 1 });
    car.selectGear(2);
    drive(car, 0.3, { clutch: 1 });
    let most = 0;
    drive(car, 1, { clutch: 0 }, () => (most = Math.max(most, car.state.rpm)));
    expect(most).toBeGreaterThan(8500);
    expect(car.state.health).toBeLessThan(1);
    car.repair();
    car.reset(0, 0, 0);
    drive(car, 1, {});
    expect(car.state.health).toBe(1);
    expect(car.state.running).toBe(true);
  });
});

describe('driveline', () => {
  test('stamping on and off the gas shunts the car, and the shunt dies away', () => {
    const car = new Vehicle(coupe);
    car.setMode('paddles');
    car.reset(0, 0, 0, 15);
    car.selectGear(2);
    drive(car, 2, {});
    let loudest = 0;
    const pulls: number[] = [];
    drive(car, 1.6, { throttle: 0.35 }, () => {
      loudest = Math.max(loudest, car.state.clunk);
      pulls.push(car.state.accelForward);
    });
    expect(loudest).toBeGreaterThan(0.05);
    // Right after the pedal goes down the pull swings; a second later it is smooth.
    const swing = (from: number, to: number) => {
      const part = pulls.slice(from, to);
      let turns = 0;
      for (let i = 2; i < part.length; i++) if ((part[i]! - part[i - 1]!) * (part[i - 1]! - part[i - 2]!) < 0) turns++;
      return turns;
    };
    expect(swing(0, 700)).toBeGreaterThan(1);
    const [late, end] = [pulls.slice(1100, 1350), pulls.slice(1350)];
    expect(Math.max(...end) - Math.min(...end)).toBeLessThan(1.2);
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(1.8);
  });

  test('lifting off slows the car harder in a low gear', () => {
    const slow = (gear: number) => {
      const car = new Vehicle(coupe);
      car.setMode('paddles');
      car.reset(0, 0, 0, 22);
      car.selectGear(gear);
      drive(car, 1, {});
      const from = car.state.speed;
      drive(car, 1, {});
      return from - car.state.speed;
    };
    expect(slow(2)).toBeGreaterThan(1.5 * slow(5));
  });

  test('coasting in neutral never adds speed', () => {
    const car = new Vehicle(coupe);
    car.setMode('manual');
    car.reset(0, 0, 0, 40);
    car.selectGear(0);
    let slowest = 40;
    drive(car, 5, { throttle: 1 }, () => {
      // Bumps in the road rock the car by a few millimeters per second.
      expect(car.state.speed).toBeLessThan(slowest + 0.1);
      slowest = Math.min(slowest, car.state.speed);
    });
  });
});

describe('staying sane', () => {
  test('reset in the middle of a shift, a stall or a broken engine gives a healthy idling car', () => {
    const troubles: ((car: Vehicle) => void)[] = [
      (car) => {
        drive(car, 4, { throttle: 1 });
        car.requestShift(1);
        drive(car, 0.05, { throttle: 1 });
      },
      (car) => {
        car.setMode('clutch');
        drive(car, 0.1, { clutch: 1 });
        car.selectGear(1);
        drive(car, 0.4, { clutch: 1 });
        drive(car, 1, { clutch: 0, brake: 1 });
      },
      (car) => {
        car.setMode('clutch');
        car.reset(0, 0, 0, 80);
        drive(car, 0.1, { clutch: 1 });
        car.selectGear(1);
        drive(car, 0.3, { clutch: 1 });
        drive(car, 5, {});
      },
    ];
    for (const trouble of troubles) {
      const car = new Vehicle(coupe);
      trouble(car);
      car.repair();
      car.reset(0, 0, 0);
      car.setMode('automatic');
      drive(car, 3, {});
      expect(car.state.running).toBe(true);
      expect(car.state.health).toBe(1);
      expect(Math.abs(car.state.rpm - 850)).toBeLessThan(80);
      expect(car.state.speed).toBeCloseTo(0, 3);
    }
  });

  test('ten minutes of random driving in every mode stays finite', () => {
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const car = new Vehicle(coupe);
    const modes = ['automatic', 'paddles', 'manual', 'clutch'] as const;
    for (let i = 0; i < 600; i++) {
      if (i % 40 === 0) car.setMode(modes[(i / 40) % 4]!);
      if (random() < 0.3) car.requestShift(random() < 0.6 ? 1 : -1);
      if (random() < 0.05) car.state.running ? car.stopEngine() : car.startEngine();
      drive(car, 1, { throttle: random(), brake: random() < 0.3 ? random() : 0, steer: random() * 2 - 1, clutch: random() < 0.3 ? random() : 0 });
    }
    const flat = JSON.stringify(car.state, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? 'BAD' : v));
    expect(flat).not.toContain('BAD');
    expect(Math.abs(car.state.speed)).toBeLessThan(110);
  }, 60000);
});
