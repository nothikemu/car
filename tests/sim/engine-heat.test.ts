import { describe, expect, test } from 'vitest';
import { EngineHeat } from '../../src/sim/engine-heat';

const run = (heat: EngineHeat, seconds: number, power: number, rpm: number, airSpeed: number) => {
  for (let t = 0; t < seconds; t += 0.05) heat.step(0.05, { power, rpm, running: true, airSpeed });
};

describe('EngineHeat', () => {
  test('cruising settles both temperatures near 90 degrees, oil more slowly than water', () => {
    const heat = new EngineHeat();
    heat.coolant = heat.oil = 20;
    run(heat, 240, 60_000, 3000, 30);
    expect(heat.coolant).toBeGreaterThan(heat.oil);
    run(heat, 1500, 60_000, 3000, 30);
    expect(heat.coolant).toBeGreaterThan(84);
    expect(heat.coolant).toBeLessThan(97);
    expect(heat.oil).toBeGreaterThan(84);
    expect(heat.oil).toBeLessThan(105);
  });

  test('flat out, the oil runs hot but the car survives', () => {
    const heat = new EngineHeat();
    run(heat, 900, 510_000, 7000, 88);
    expect(heat.oil).toBeGreaterThan(108);
    expect(heat.oil).toBeLessThan(140);
    expect(heat.coolant).toBeLessThan(112);
  });

  test('oil pressure rises with revs, falls as oil thins, and is gone with the engine off', () => {
    const heat = new EngineHeat();
    heat.oil = 100;
    const at = (rpm: number) => {
      for (let i = 0; i < 100; i++) heat.step(0.02, { power: 0, rpm, running: true, airSpeed: 0 });
      return heat.oilPressure;
    };
    const [idle, fast] = [at(850), at(6000)];
    expect(idle).toBeGreaterThan(1.2);
    expect(idle).toBeLessThan(2.4);
    expect(fast).toBeGreaterThan(4.6);
    heat.oil = 25;
    expect(at(850)).toBeGreaterThan(idle + 1);
    for (let i = 0; i < 200; i++) heat.step(0.02, { power: 0, rpm: 0, running: false, airSpeed: 0 });
    expect(heat.oilPressure).toBeLessThan(0.05);
  });

  test('burns about 3.6 liters a minute flat out and a little at idle', () => {
    const used = (power: number, rpm: number) => {
      const heat = new EngineHeat();
      const before = heat.fuel;
      run(heat, 60, power, rpm, 50);
      return before - heat.fuel;
    };
    expect(used(520_000, 7000)).toBeGreaterThan(3);
    expect(used(520_000, 7000)).toBeLessThan(4.5);
    expect(used(0, 850)).toBeGreaterThan(0.01);
    expect(used(0, 850)).toBeLessThan(0.05);
  });
});
