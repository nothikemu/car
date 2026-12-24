import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { Engine } from '../../src/sim/engine';

const DT = 0.001;
const RPM = (2 * Math.PI) / 60;
const HP = 745.7;
const LB_FT = 1.355818;

/** Holds the engine at a fixed speed, as a dyno does, and returns its torque after `seconds`. */
function dyno(engine: Engine, rpm: number, pedal: number, seconds: number): number {
  let torque = 0;
  for (let t = 0; t < seconds; t += DT) torque = engine.step(DT, pedal, rpm * RPM);
  return torque;
}

/** Runs the engine on its own, out of gear. */
function freewheel(engine: Engine, pedal: number, seconds: number, start: number, watch?: (rpm: number) => void): number {
  let speed = start * RPM;
  for (let t = 0; t < seconds; t += DT) {
    speed = Math.max(0, speed + (engine.step(DT, pedal, speed) / coupe.engine.inertia) * DT);
    watch?.(speed / RPM);
  }
  return speed / RPM;
}

const running = () => {
  const engine = new Engine(coupe.engine);
  engine.startRunning();
  return engine;
};

describe('on the dyno', () => {
  test('peaks at 650 lb-ft and 700 hp', () => {
    let [torque, power] = [0, 0];
    for (let rpm = 1500; rpm <= 7500; rpm += 250) {
      const t = dyno(running(), rpm, 1, 6);
      torque = Math.max(torque, t);
      power = Math.max(power, t * rpm * RPM);
    }
    expect(Math.abs(torque / LB_FT / 650 - 1)).toBeLessThan(0.02);
    expect(Math.abs(power / HP / 700 - 1)).toBeLessThan(0.02);
  });

  test('part throttle gives part torque', () => {
    const [half, full] = [dyno(running(), 4000, 0.4, 6), dyno(running(), 4000, 1, 6)];
    expect(half).toBeGreaterThan(0.1 * full);
    expect(half).toBeLessThan(0.75 * full);
  });

  test('a closed throttle brakes the car, harder at high rpm', () => {
    const [low, high] = [dyno(running(), 2500, 0, 2), dyno(running(), 7000, 0, 2)];
    expect(low).toBeLessThan(-20);
    expect(high).toBeLessThan(low);
    expect(high).toBeGreaterThan(-160);
  });
});

describe('turbo', () => {
  /** Seconds from flooring it to 90% of full torque, after cruising off boost. */
  function rise(rpm: number): number {
    const full = dyno(running(), rpm, 1, 6);
    const engine = running();
    dyno(engine, rpm, 0.05, 6);
    let t = 0;
    while (dyno(engine, rpm, 1, DT) < 0.9 * full && t < 6) t += DT;
    return t;
  }

  test('lags at low rpm and answers quickly at high rpm', () => {
    expect(rise(2500)).toBeGreaterThan(0.7);
    expect(rise(2500)).toBeLessThan(2.2);
    expect(rise(5000)).toBeGreaterThan(0.2);
    expect(rise(5000)).toBeLessThan(0.7);
  });

  test('makes no useful boost near idle and holds the wastegate setting above 3,000 rpm', () => {
    const low = running();
    dyno(low, 1200, 1, 6);
    expect(low.boost).toBeLessThan(0.35);
    for (const rpm of [3200, 5000, 7000]) {
      const engine = running();
      dyno(engine, rpm, 1, 6);
      expect(Math.abs(engine.boost - coupe.engine.boostTarget)).toBeLessThan(0.08);
    }
  });

  test('never overshoots far past the wastegate setting', () => {
    const engine = running();
    dyno(engine, 6000, 0, 2);
    let most = 0;
    for (let t = 0; t < 3; t += DT) {
      engine.step(DT, 1, 6000 * RPM);
      most = Math.max(most, engine.boost);
    }
    expect(most).toBeGreaterThan(coupe.engine.boostTarget);
    expect(most).toBeLessThan(coupe.engine.boostTarget + 0.25);
  });

  test('blows off when the throttle shuts on boost, and the gauge falls to vacuum', () => {
    const engine = running();
    dyno(engine, 5000, 1, 3);
    expect(engine.blowOff).toBe(0);
    let loudest = 0;
    for (let t = 0; t < 0.5; t += DT) {
      engine.step(DT, 0, 5000 * RPM);
      loudest = Math.max(loudest, engine.blowOff);
    }
    expect(loudest).toBeGreaterThan(0.3);
    expect(engine.boost).toBeLessThan(-0.5);
  });

  test('keeps the turbo spinning through a quick lift, so boost returns faster', () => {
    const back = (lift: number) => {
      const engine = running();
      dyno(engine, 3500, 1, 4);
      const full = dyno(engine, 3500, 1, DT);
      dyno(engine, 3500, 0, lift);
      let t = 0;
      while (dyno(engine, 3500, 1, DT) < 0.9 * full && t < 5) t += DT;
      return t;
    };
    expect(back(0.25)).toBeLessThan(0.7 * back(8));
  });
});

describe('on its own', () => {
  test('settles at idle', () => {
    const engine = running();
    expect(Math.abs(freewheel(engine, 0, 6, 1500) - coupe.engine.idleRpm)).toBeLessThan(50);
  });

  test('takes a moment to answer the pedal', () => {
    const engine = running();
    const before = dyno(engine, 3000, 0.1, 3);
    const at20ms = dyno(engine, 3000, 1, 0.02);
    const at300ms = dyno(engine, 3000, 1, 0.28);
    expect(at20ms - before).toBeLessThan(0.35 * (at300ms - before));
  });

  test('bounces off the limiter without passing it', () => {
    const engine = running();
    let [most, cuts, was] = [0, 0, false];
    freewheel(engine, 1, 4, 3000, (rpm) => {
      most = Math.max(most, rpm);
      if (engine.limiting && !was) cuts++;
      was = engine.limiting;
    });
    expect(most).toBeGreaterThan(coupe.engine.redlineRpm);
    expect(most).toBeLessThan(coupe.engine.redlineRpm + 250);
    expect(cuts).toBeGreaterThan(10);
  });

  test('revs to the red in about half a second out of gear', () => {
    const engine = running();
    freewheel(engine, 0, 3, 900);
    let [t, speed] = [0, 900 * RPM];
    while (speed / RPM < 7000 && t < 3) {
      speed += (engine.step(DT, 1, speed) / coupe.engine.inertia) * DT;
      t += DT;
    }
    expect(t).toBeGreaterThan(0.3);
    expect(t).toBeLessThan(1.1);
  });
});

describe('starting and stalling', () => {
  test('the starter turns it over, then it catches and idles', () => {
    const engine = new Engine(coupe.engine);
    expect(engine.running).toBe(false);
    engine.crank();
    let caught = 0;
    freewheel(engine, 0, 4, 0, () => {
      if (!engine.running) caught += DT;
    });
    expect(engine.running).toBe(true);
    expect(caught).toBeGreaterThan(0.4);
    expect(caught).toBeLessThan(1.6);
    expect(Math.abs(freewheel(engine, 0, 3, 900) - coupe.engine.idleRpm)).toBeLessThan(50);
  });

  test('dies when dragged below its lowest speed, and makes no power until restarted', () => {
    const engine = running();
    dyno(engine, 250, 0, 0.2);
    expect(engine.running).toBe(false);
    expect(dyno(engine, 2000, 1, 1)).toBeLessThan(0);
  });
});

describe('abuse', () => {
  test('redline is safe, far past it is not', () => {
    const [safe, abused] = [running(), running()];
    dyno(safe, 7600, 1, 20);
    expect(safe.health).toBe(1);
    dyno(abused, 9300, 0, 0.6);
    expect(abused.health).toBeLessThan(0.75);
    expect(abused.health).toBeGreaterThan(0);
  });

  test('a worn engine loses power, and a dead one stops for good', () => {
    const engine = running();
    dyno(engine, 9300, 0, 0.6);
    expect(dyno(engine, 5000, 1, 4)).toBeLessThan(0.93 * dyno(running(), 5000, 1, 4));
    dyno(engine, 10500, 0, 3);
    expect(engine.health).toBe(0);
    expect(engine.running).toBe(false);
    engine.crank();
    freewheel(engine, 0, 3, 0);
    expect(engine.running).toBe(false);
  });
});
