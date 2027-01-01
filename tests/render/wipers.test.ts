import { describe, expect, it } from 'vitest';
import { creepOf, WiperMotion, WIPERS } from '../../src/render/cockpit/wiper-motion';

const DT = 1 / 60;

/** Runs them for some seconds in that much rain, and counts the wipes that began. */
function run(motion: WiperMotion, rain: number, seconds: number): number {
  let wipes = 0;
  for (let t = 0; t < seconds; t += DT) {
    const before = motion.time;
    motion.update(DT, rain);
    if (motion.time < before) wipes++;
  }
  return wipes;
}

describe('the wipers', () => {
  it('rest in dry weather and work harder the more it rains', () => {
    expect(run(new WiperMotion(), 0, 60)).toBe(0);
    const [drizzle, rain, storm] = [0.1, 0.5, 1].map((amount) => run(new WiperMotion(), amount, 60));
    expect(drizzle).toBeGreaterThan(6);
    expect(rain).toBeGreaterThan(2 * drizzle!);
    expect(storm).toBeGreaterThan(rain! + 15);
  });

  it('finish their way and park when the rain stops', () => {
    const motion = new WiperMotion();
    run(motion, 1, 5.3);
    run(motion, 0, 2);
    expect(motion.share).toBe(0);
    expect(run(motion, 0, 10)).toBe(0);
  });

  it('know how long ago they passed each spot', () => {
    const motion = new WiperMotion();
    run(motion, 0.5, 10);
    while (motion.time > DT * 1.5) motion.update(DT, 0.5);
    // Follow a few spots through two wipes, and compare with a stopwatch that starts whenever the blade is on them.
    const spots = [0.1, 0.5, 0.9];
    const watch = spots.map(() => NaN);
    let was = motion.share;
    for (let t = 0; t < 3.2; t += DT / 8) {
      motion.update(DT / 8, 0.5);
      const now = motion.share;
      spots.forEach((spot, i) => {
        watch[i]! += DT / 8;
        if ((was - spot) * (now - spot) <= 0) watch[i] = 0;
        if (!Number.isNaN(watch[i])) expect(Math.abs(motion.since(spot) - watch[i]!)).toBeLessThan(0.012);
      });
      was = now;
    }
  });

  it('stay on the glass and off each other', () => {
    for (const { x, outer, rest, far } of WIPERS) {
      for (let k = 0; k <= 10; k++) {
        const angle = rest + ((far - rest) * k) / 10;
        expect(Math.abs(x + outer * Math.cos(angle))).toBeLessThan(0.65);
        expect(outer * Math.sin(angle)).toBeLessThan(0.73);
      }
    }
    const [driver, passenger] = WIPERS as [(typeof WIPERS)[number], (typeof WIPERS)[number]];
    expect(driver.x + driver.outer).toBeLessThan(passenger.x + passenger.inner + 0.02);
  });

  it('see water run down when the car stands and up when it is fast', () => {
    expect(creepOf(0)).toBeLessThan(0);
    expect(creepOf(40)).toBeGreaterThan(0.05);
  });
});
