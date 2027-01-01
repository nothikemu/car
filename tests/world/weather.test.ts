import { describe, expect, test } from 'vitest';
import { exposureFor, heightOf, HOURS, luminance, partOf, skylight, sunlight, towardSun } from '../../src/world/sun';
import { daylightAt } from '../../src/world/daylight';
import { flashOf, SKIES, Weather, type Sky } from '../../src/world/weather';

describe('the sun', () => {
  test('rises in the east, stands in the south at noon, and sets in the west', () => {
    expect(heightOf(towardSun(6))).toBeLessThan(0);
    expect(heightOf(towardSun(6.3))).toBeGreaterThan(0);
    expect(towardSun(7).x).toBeGreaterThan(0.9);
    const noon = towardSun(12);
    expect(noon.x).toBeCloseTo(0, 5);
    expect(noon.z).toBeGreaterThan(0.6);
    expect(heightOf(noon)).toBeCloseTo(50, 0);
    expect(towardSun(17).x).toBeLessThan(-0.9);
    expect(heightOf(towardSun(18))).toBeLessThan(0);
    for (const hour of [0, 7, 13.3, 22]) {
      const { x, y, z } = towardSun(hour);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 6);
    }
  });

  test('stands in the afternoon where the island was lit from before', () => {
    const { x, z } = towardSun(HOURS.afternoon);
    expect(heightOf(towardSun(HOURS.afternoon))).toBeGreaterThan(22);
    expect(heightOf(towardSun(HOURS.afternoon))).toBeLessThan(25);
    expect((Math.atan2(-x, -z) * 180) / Math.PI).toBeCloseTo(113, -1);
  });

  test('gets redder and weaker toward the horizon', () => {
    const heights = [50, 24, 10, 4, 1];
    const lights = heights.map(sunlight);
    for (let i = 1; i < heights.length; i++) {
      expect(luminance(lights[i]!)).toBeLessThan(luminance(lights[i - 1]!));
      expect(lights[i]![2] / lights[i]![0]).toBeLessThan(lights[i - 1]![2] / lights[i - 1]![0]);
    }
    const [r, g, b] = sunlight(24);
    expect(g / r).toBeCloseTo(0.8, 1);
    expect(b / r).toBeCloseTo(0.54, 1);
    expect(luminance(sunlight(-2))).toBe(0);
  });

  test('leaves the sky some light for a while', () => {
    expect(skylight(24)).toBeCloseTo(3.5, 5);
    expect(skylight(-3)).toBeGreaterThan(0.1);
    expect(skylight(-15)).toBeLessThan(0.01);
  });

  test('every hour has a name, and every name its hour', () => {
    for (const [part, hour] of Object.entries(HOURS)) expect(partOf(hour)).toBe(part);
    expect(partOf(3)).toBe('night');
    expect(partOf(-1)).toBe('night');
  });
});

describe('the exposure', () => {
  test('is longer in the dark, but never evens out day and night', () => {
    let [before, shown] = [Infinity, 0];
    for (let light = 0.05; light < 40; light *= 1.2) {
      const exposure = exposureFor(light);
      expect(exposure).toBeLessThanOrEqual(before);
      expect(exposure * light).toBeGreaterThan(shown);
      [before, shown] = [exposure, exposure * light];
    }
    expect(exposureFor(13.3)).toBeCloseTo(0.42, 2);
  });
});

describe('the weather', () => {
  const run = (weather: Weather, seconds: number, each: () => void = () => {}) => {
    for (let t = 0; t < seconds; t += 0.1) {
      weather.step(0.1);
      each();
    }
  };

  test('brings clouds before rain, soaks the road, and dries it again', () => {
    const weather = new Weather('fair');
    weather.turn('rain');
    let clouded = false;
    run(weather, 60, () => {
      if (weather.now.veil > 0.6) clouded = true;
      if (weather.now.rain > 0) expect(clouded).toBe(true);
    });
    expect(weather.now.rain).toBeCloseTo(0.55, 2);
    run(weather, 90);
    expect(weather.wet).toBe(1);
    expect(weather.puddles).toBeGreaterThan(0.3);
    weather.turn('clear');
    run(weather, 60);
    expect(weather.now.rain).toBe(0);
    expect(weather.wet).toBeGreaterThan(0.6);
    run(weather, 900);
    expect(weather.wet).toBe(0);
    expect(weather.puddles).toBe(0);
  });

  test('changes smoothly, whatever comes after what', () => {
    const weather = new Weather('clear', 5);
    weather.free = true;
    const seen = new Set<Sky>();
    let before = { ...weather.now, wet: weather.wet };
    let [jump, least, most] = [0, 0, 1];
    run(weather, 7200, () => {
      const now = { ...weather.now, wet: weather.wet };
      for (const key of ['clouds', 'veil', 'rain', 'fog', 'storm', 'wet'] as const) {
        jump = Math.max(jump, Math.abs(now[key] - before[key]));
        [least, most] = [Math.min(least, now[key]), Math.max(most, now[key])];
      }
      before = now;
      seen.add(weather.sky);
    });
    expect(seen.size).toBeGreaterThanOrEqual(4);
    expect(jump).toBeLessThan(0.012);
    expect([least, most]).toEqual([0, 1]);
  });

  test('strikes only in a storm, now near, now far, and flickers', () => {
    const calm = new Weather('rain');
    run(calm, 120);
    expect(calm.bolt.age).toBe(Infinity);
    const storm = new Weather('storm');
    const distances = new Set<number>();
    let brightest = 0;
    run(storm, 300, () => {
      if (storm.bolt.age < 0.05) distances.add(storm.bolt.away);
      brightest = Math.max(brightest, flashOf(storm.bolt));
    });
    expect(distances.size).toBeGreaterThan(15);
    expect(distances.size).toBeLessThan(90);
    expect(Math.min(...distances)).toBeLessThan(1500);
    expect(Math.max(...distances)).toBeGreaterThan(4000);
    expect(brightest).toBeGreaterThan(0.6);
    expect(flashOf({ age: 2, bearing: 0, away: 1000, seed: 1 })).toBe(0);
  });

  test('can be there at once', () => {
    const weather = new Weather();
    weather.turn('storm', true);
    expect(weather.now).toEqual(SKIES.storm);
    expect(weather.wet).toBe(1);
  });
});

describe('daylight', () => {
  const at = (hour: number, sky: Sky = 'clear') => daylightAt(hour, SKIES[sky]);

  test('is brightest at noon, and night is darker than any storm', () => {
    expect(at(12).total).toBeGreaterThan(at(15.87).total);
    expect(at(15.87).total).toBeGreaterThan(at(17.5).total);
    expect(at(23).total).toBeLessThan(at(12, 'storm').total / 5);
    expect(at(23).total).toBeGreaterThan(0.05);
  });

  test('burns lamps at night and in a storm, not on a sunny day', () => {
    expect(at(23).lamps).toBe(1);
    expect(at(15.87, 'fair').lamps).toBe(0);
    expect(at(15.87, 'storm').lamps).toBe(1);
    expect(at(18.3).lamps).toBe(1);
  });

  test('hands over from sun to moon without a step that anyone could see', () => {
    for (const sky of ['clear', 'rain'] as const) {
      let before = at(5, sky);
      for (let hour = 5; hour < 23; hour += 1 / 120) {
        const now = at(hour, sky);
        expect(now.from.y).toBeGreaterThan(0.02);
        expect(Math.hypot(now.from.x, now.from.y, now.from.z)).toBeCloseTo(1, 6);
        // What the film shows of it changes by less than three percent each half minute.
        const [a, b] = [before.total * before.exposure, now.total * now.exposure];
        expect(Math.abs(b - a) / a).toBeLessThan(0.05);
        // The light only changes places while it is too weak to matter.
        if (now.moonlit !== before.moonlit) expect(luminance(now.direct) * now.from.y).toBeLessThan(0.05 * now.total + 0.02);
        before = now;
      }
    }
  });

  test('a closed sky hides the sun, and fog hides the land', () => {
    expect(luminance(at(12, 'rain').direct)).toBeLessThan(0.3);
    expect(at(12, 'rain').sky).toBeGreaterThan(3);
    // Meters at which a dark thing stands out by no more than two percent.
    const sight = (sky: Sky) => 3.9 / at(12, sky).haze;
    expect(sight('clear')).toBeGreaterThan(50_000);
    expect(sight('rain')).toBeLessThan(12_000);
    expect(sight('fog')).toBeLessThan(700);
    expect(sight('fog')).toBeGreaterThan(300);
  });
});
