import { beforeAll, describe, expect, test } from 'vitest';
import { everydayVoice } from '../../cars/everyday';
import { coupe } from '../../cars/coupe';
import { silence } from '../../src/audio/engine-voice';
import { Neighbors, type Ear, type Source } from '../../src/audio/neighbors';
import { LAYOUT, Orchestra, type OtherMoment, type Score } from '../../src/audio/orchestra';
import { nowhere, PlaceVoice, type PlaceMoment } from '../../src/audio/place-voice';
import { HitVoice, RoadVoice, standing, type RoadMoment } from '../../src/audio/road-voice';
import { Listener } from '../../src/audio/sound';
import { ThunderVoice, WiperVoice } from '../../src/audio/storm-voice';
import { Surroundings } from '../../src/audio/surroundings';
import { createVehicleState } from '../../src/sim/vehicle-state';
import type { Land } from '../../src/world/island/land';
import { loadLand } from '../race/island';
import { loudness, RATE, strength } from './bench';

const channel = (seconds: number) => new Float32Array(Math.round(seconds * RATE));
const blocks = (length: number, each: (from: number, to: number) => void) => {
  for (let i = 0; i < length; i += 128) each(i, Math.min(i + 128, length));
};

/** Loudness between two pitches. */
function band(signal: Float32Array, low: number, high: number): number {
  let sum = 0;
  for (let hertz = low; hertz < high; hertz += (high - low) / 40) sum += strength(signal, hertz) ** 2;
  return Math.sqrt(sum);
}

describe('tires and wind', () => {
  const road = (moment: Partial<RoadMoment>) => {
    const voice = new RoadVoice(RATE);
    const [l, r, wl, wr] = [channel(1), channel(1), channel(1), channel(1)];
    voice.set({ ...standing(), ...moment }, 0);
    blocks(l.length, (from, to) => voice.render(l, r, wl, wr, from, to));
    return { tires: l, wind: wl };
  };

  test('are silent on a parked car, and grow with speed', () => {
    const [still, slow, fast] = [road({}), road({ speed: 15, wind: 15 }), road({ speed: 50, wind: 50 })];
    expect(loudness(still.tires)).toBe(0);
    expect(loudness(still.wind)).toBeLessThan(1e-4);
    expect(loudness(fast.tires)).toBeGreaterThan(loudness(slow.tires) * 1.8);
    expect(loudness(fast.wind)).toBeGreaterThan(loudness(slow.wind) * 6);
  });

  test('squeal when they slide on dry pavement, and nowhere else', () => {
    const squeal = (moment: Partial<RoadMoment>) => band(road({ speed: 18, slipRear: 1.6, ...moment }).tires, 500, 900) / band(road({ speed: 18, ...moment }).tires, 500, 900);
    expect(squeal({})).toBeGreaterThan(6);
    expect(squeal({ wet: 1 })).toBeLessThan(3.2);
    expect(squeal({ paved: 0, grass: 1 })).toBeLessThan(2);
    // In the air there is no weight on them.
    expect(squeal({ weightRear: 0 })).toBeLessThan(1.5);
  });

  test('throw stones on gravel, more of them in a slide', () => {
    const stones = (moment: Partial<RoadMoment>) => band(road({ speed: 20, paved: 0, loose: 1, ...moment }).tires, 2000, 5000);
    expect(stones({})).toBeGreaterThan(band(road({ speed: 20 }).tires, 2000, 5000) * 1.5);
    expect(stones({ slipRear: 1.6 })).toBeGreaterThan(stones({}) * 1.5);
  });
});

describe('a crash', () => {
  test('is louder the harder it is, and over in a few seconds', () => {
    const crash = (strong: number) => {
      const voice = new HitVoice(RATE);
      const [l, r] = [channel(4), channel(4)];
      voice.hit(strong);
      blocks(l.length, (from, to) => voice.render(l, r, from, to));
      return l;
    };
    expect(loudness(crash(1).subarray(0, 9600))).toBeGreaterThan(loudness(crash(0.2).subarray(0, 9600)) * 3);
    expect(loudness(crash(1).subarray(3 * RATE))).toBeLessThan(1e-3);
  });
});

describe('a storm', () => {
  const thunder = (away: number, seconds = 12) => {
    const voice = new ThunderVoice(RATE);
    const [l, r] = [channel(seconds), channel(seconds)];
    voice.strike(away);
    blocks(l.length, (from, to) => voice.render(l, r, from, to));
    return l;
  };

  test('cracks when it is near and grumbles when it is far', () => {
    const [near, far] = [thunder(400), thunder(6000)];
    const start = (signal: Float32Array) => signal.subarray(0, RATE);
    expect(loudness(start(near))).toBeGreaterThan(loudness(start(far)) * 3);
    expect(band(start(near), 1000, 3000) / band(start(near), 40, 150)).toBeGreaterThan((band(start(far), 1000, 3000) / band(start(far), 40, 150)) * 5);
    expect(loudness(near)).toBeLessThan(1);
  });

  test('rolls on for seconds and then is over', () => {
    const signal = thunder(3000, 30);
    expect(loudness(signal.subarray(2 * RATE, 4 * RATE))).toBeGreaterThan(0.01);
    expect(loudness(signal.subarray(28 * RATE))).toBeLessThan(1e-4);
    for (let second = 0; second < 8; second++) expect(loudness(thunder(400).subarray(second * RATE, (second + 1) * RATE))).toBeLessThan(0.7);
  });

  test('has wipers that swish back and forth, and rest in silence', () => {
    const voice = new WiperVoice(RATE);
    const [l, r] = [channel(2), channel(2)];
    blocks(l.length, (from, to) => {
      const t = from / RATE;
      voice.set(t < 1.3 ? Math.sin((2 * Math.PI * t) / 1.3) : 0, 128 / RATE);
      voice.render(l, r, from, to);
    });
    expect(loudness(l.subarray(0.25 * RATE, 0.4 * RATE))).toBeGreaterThan(0.003);
    expect(loudness(l.subarray(1.8 * RATE))).toBeLessThan(1e-4);
  });

  test('is heard after it is seen', async () => {
    const land = await loadLand();
    const listener = new Listener(land);
    const state = createVehicleState();
    const bolt = { age: 0, bearing: 0, away: 1029, seed: 5 };
    let heard = NaN;
    for (let t = 0; t < 6; t += 0.02) {
      const { thunder: meters } = listener.hear(0.02, { state, spec: coupe, under: ['asphalt'], inside: true, night: 0, rain: 1, wet: 1, wind: 9, bolt, others: [], present: 1 });
      if (meters > 0) {
        expect(Number.isNaN(heard)).toBe(true);
        expect(meters).toBe(1029);
        heard = t;
      }
      bolt.age += 0.02;
    }
    expect(heard).toBeGreaterThan(2.9);
    expect(heard).toBeLessThan(3.1);
  });
});

describe('the island', () => {
  const place = (moment: Partial<PlaceMoment>) => {
    const voice = new PlaceVoice(RATE);
    const [l, r] = [channel(6), channel(6)];
    voice.set({ ...nowhere(), ...moment }, 0);
    blocks(l.length, (from, to) => voice.render(l, r, from, to));
    return l.map((v, i) => v + r[i]!);
  };

  test('has surf at the shore, crickets at night and cicadas by day', () => {
    expect(band(place({ sea: 1 }), 60, 400)).toBeGreaterThan(band(place({ woods: 1 }), 60, 400) * 10);
    expect(band(place({ woods: 1, night: 1 }), 4100, 4900)).toBeGreaterThan(band(place({ town: 1, night: 0 }), 4100, 4900) * 4);
    expect(band(place({ open: 1 }), 4500, 5800)).toBeGreaterThan(band(place({ open: 1, night: 1 }), 5000, 5800) * 1.5);
  }, 40_000);

  test('goes quiet in the rain but for the rain itself', () => {
    expect(loudness(place({ woods: 1, rain: 1 }))).toBeGreaterThan(loudness(place({ woods: 1 })) * 2);
  });

  describe('knows where one is', () => {
    let land: Land;
    let around: Surroundings;
    beforeAll(async () => {
      land = await loadLand();
      around = new Surroundings(land);
    });
    const at = (road: string, share: number) => {
      const r = land.road(road);
      const p = r.pointAt(share * r.length);
      const moment = nowhere();
      const echoes = { street: 0, woods: 0, rock: 0 };
      around.at(p.x, p.y, p.z, p.heading, moment, echoes);
      return { ...moment, ...echoes };
    };

    test('by the sea, in town, on the mountain', () => {
      expect(at('Ring Road', 0.3).sea).toBeGreaterThan(0.4);
      expect(at('Crater Road', 0.95).sea).toBeLessThan(0.05);
      expect(at('Main Street East', 0.5).town).toBeGreaterThan(0.6);
      expect(at('Main Street East', 0.5).street).toBeGreaterThan(at('Vesper Pass', 0.5).street);
      expect(at('Crater Road', 0.95).town).toBe(0);
    });
  });
});

describe('other cars', () => {
  const ear: Ear = { position: { x: 0, y: 1, z: 0 }, heading: 0, vx: 0, vz: 0 };
  const car = (over: Partial<Source>): Source => ({ position: { x: 0, y: 1, z: -40 }, vx: 0, vz: 0, voice: everydayVoice('sedan'), ...over });
  const hear = (source: Source, listener = ear) => new Neighbors().listen(listener, [{ key: source, source }], 0.02)[0]!;

  test('sound higher when they come and lower when they go', () => {
    const [comes, goes] = [hear(car({ vz: 30 })), hear(car({ vz: -30 }))];
    expect(comes.engine.rpm / goes.engine.rpm).toBeCloseTo((340 / 310) / (340 / 370), 1);
  });

  test('are heard on the side they are on, louder when near', () => {
    const right = hear(car({ position: { x: 20, y: 1, z: 0 } }));
    expect(right.right).toBeGreaterThan(right.left * 2);
    expect(hear(car({ position: { x: 0, y: 1, z: -8 } })).left).toBeGreaterThan(hear(car({ position: { x: 0, y: 1, z: -80 } })).left * 6);
    expect(new Neighbors().listen(ear, [{ key: {}, source: car({ position: { x: 0, y: 1, z: -900 } }) }], 0.02)).toHaveLength(0);
  });

  test('honk at somebody who makes them stop hard, once', () => {
    const neighbors = new Neighbors();
    const source = car({ position: { x: 0, y: 1, z: -10 }, brake: 1 });
    const cars = [{ key: source, source }];
    const honks = Array.from({ length: 200 }, () => neighbors.listen(ear, cars, 0.02)[0]!.horn);
    expect(honks[0]).toBe(true);
    expect(honks.at(-1)).toBe(false);
  });
});

describe('Orchestra', () => {
  const score = (others: OtherMoment[], over: Partial<Score> = {}): Score => ({ seconds: 0.02, engine: { ...silence(), rpm: 4000, load: 0.7, running: true, strain: 0.7 }, road: { ...standing(), speed: 30, wind: 30 }, place: { ...nowhere(), sea: 0.5 }, hit: 0, scrape: 0, thunder: 0, wipers: 0, others, ...over });
  const other = (id: number): OtherMoment => ({ id, voice: everydayVoice('hatch'), engine: { ...silence(), rpm: 2500, load: 0.4, running: true, strain: 0.3 }, left: 0.3, right: 0.3, dull: 0.1, roll: 20, horn: false });

  test('plays every part, and lets other cars fade when they are gone', () => {
    const orchestra = new Orchestra(coupe.engine.voice, RATE);
    const out = LAYOUT.map(() => channel(0.5));
    orchestra.set(score([other(1), other(2)], { hit: 0.6 }));
    orchestra.render(out, out[0]!.length);
    out.forEach((part, i) => expect(loudness(part), LAYOUT[i]).toBeGreaterThan(1e-4));
    orchestra.set(score([]));
    orchestra.render(out, out[0]!.length);
    const later = LAYOUT.map(() => channel(0.5));
    orchestra.render(later, later[0]!.length);
    expect(loudness(later[LAYOUT.indexOf('otherPipes')]!)).toBe(0);
  });

  test('keeps up with seven other cars many times over', () => {
    const orchestra = new Orchestra(coupe.engine.voice, RATE);
    const out = LAYOUT.map(() => channel(2));
    orchestra.set(score([1, 2, 3, 4, 5, 6, 7].map(other)));
    const start = performance.now();
    orchestra.render(out, out[0]!.length);
    // Two seconds of sound. It has to share the machine with a game.
    expect(performance.now() - start).toBeLessThan(700);
  });
});
