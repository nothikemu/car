import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { build } from '../../src/garage/build';
import { CATALOG, offerOf } from '../../src/garage/catalog';
import { stock } from '../../src/garage/parts';
import { EngineVoice, silence } from '../../src/audio/engine-voice';
import { exhaustImpulse, fourier } from '../../src/audio/pipe';
import type { CarSpec, VoiceSpec } from '../../src/sim/car-spec';
import { buffers, drive, impulse, loudness, RATE, steady, strength, through } from './bench';

const withVoice = (voice: Partial<VoiceSpec>): CarSpec => ({ ...coupe, engine: { ...coupe.engine, voice: { ...coupe.engine.voice, ...voice } } });
const half = (signal: Float32Array, rpm: number, order: number) => strength(signal, (order * rpm) / 60);
const decibels = (a: number, b: number) => 20 * Math.log10(a / b);

describe('an engine', () => {
  test.each([900, 2500, 4200, 6800])('sounds at its own pitch at %i rpm, and at nothing in between', (rpm) => {
    const { left, right } = steady(coupe, rpm, 0.8, 1.5);
    const both = left.map((v, i) => v + right[i]!);
    // Eight cylinders fire four times a turn.
    expect(decibels(half(both, rpm, 4), half(both, rpm, 4.25))).toBeGreaterThan(18);
    expect(decibels(half(both, rpm, 8), half(both, rpm, 8.3))).toBeGreaterThan(12);
  });

  test('of the cross-plane kind rumbles between its beats, and an even one does not', () => {
    const rumble = (spec: CarSpec) => {
      const { left } = steady(spec, 3000, 0.8, 1.5);
      return decibels(half(left, 3000, 2.5), half(left, 3000, 4));
    };
    const even = withVoice({ fires: [[0, 180, 360, 540], [90, 270, 450, 630]], uneven: 0 });
    expect(rumble(coupe)).toBeGreaterThan(-16);
    expect(rumble(even)).toBeLessThan(rumble(coupe) - 10);
  });

  test('is louder and sharper under load, and louder with more revs', () => {
    const at = (rpm: number, load: number) => loudness(steady(coupe, rpm, load, 0.6).left);
    expect(decibels(at(4500, 1), at(4500, 0.1))).toBeGreaterThan(6);
    expect(at(6500, 1)).toBeGreaterThan(at(2000, 1));
    // Even at idle it can be heard.
    expect(decibels(at(6500, 1), at(850, 0.05))).toBeLessThan(40);
  });

  test('that stands still is silent', () => {
    const { left, front, low } = steady(coupe, 0, 0, 0.3, { running: false, strain: 0, turbo: 0, throttle: 0 });
    for (const part of [left, front, low]) expect(loudness(part)).toBe(0);
  });

  test('pops after the driver lifts, if it is that kind of engine', () => {
    const lift = (spec: CarSpec) => {
      const { out } = drive(spec, 9, (t) => ({ throttle: t < 7 ? 1 : 0 }));
      const after = out.left.subarray(Math.round(7.25 * RATE), Math.round(8.4 * RATE));
      return Math.max(...after.map(Math.abs)) / loudness(after);
    };
    expect(lift(coupe)).toBeGreaterThan(9);
    expect(lift(withVoice({ pops: 0 }))).toBeLessThan(7);
  });

  test('stutters at the rev limit', () => {
    const { left } = steady(coupe, 7500, 1, 1, { limited: true });
    const slices = Array.from({ length: 100 }, (_, i) => loudness(left.subarray((i * RATE) / 100, ((i + 1) * RATE) / 100)));
    slices.sort((a, b) => a - b);
    expect(slices[80]! / slices[20]!).toBeGreaterThan(3);
  });

  test('never makes a sample that a speaker could not play, whatever happens to it', () => {
    const voice = new EngineVoice(coupe.engine.voice, RATE);
    const out = buffers(RATE);
    for (let i = 0; i + 128 <= RATE; i += 128) {
      const wild = (n: number) => Math.abs(Math.sin(i * n * 12.9898) * 43758.5453) % 1;
      voice.set({ ...silence(), rpm: wild(1) * 9000, load: wild(2), throttle: wild(3), boost: wild(4) * 2 - 0.7, turbo: wild(5), blowOff: wild(6), axle: wild(7) * 60 - 10, strain: wild(8) * 2 - 1, running: wild(9) > 0.3, cranking: wild(10) > 0.8, limited: wild(11) > 0.7, lifted: wild(12) > 0.6, shifting: wild(13) > 0.8, clunk: wild(14) }, 0.01);
      voice.render(out, i, i + 128);
    }
    for (const part of [out.left, out.right, out.front, out.low]) expect(Math.max(...part.map(Math.abs))).toBeLessThan(12);
    expect(loudness(out.left)).toBeGreaterThan(0.01);
  });
});

describe('an exhaust', () => {
  test('passes on what goes in, with its own color', () => {
    const pipe = impulse(coupe);
    expect(pipe.reduce((sum, v) => sum + v * v, 0)).toBeCloseTo(1, 1);
    expect(Math.abs(pipe.at(-1)!)).toBeLessThan(1e-4);
    const { left } = steady(coupe, 3000, 1, 0.4);
    const out = through(left, pipe);
    expect(loudness(out)).toBeGreaterThan(loudness(left) * 0.2);
    expect(loudness(out)).toBeLessThan(loudness(left) * 4);
  });

  test('echoes later the longer it is', () => {
    /** Milliseconds after which the pipe answers itself. */
    const echo = (long: number) => {
      const pipe = exhaustImpulse([{ long, wide: 0.06 }], RATE, 0.1);
      let [best, at] = [0, 0];
      for (let lag = 50; lag < 480; lag++) {
        let sum = 0;
        for (let i = lag; i < pipe.length; i++) sum += pipe[i]! * pipe[i - lag]!;
        if (Math.abs(sum) > best) [best, at] = [Math.abs(sum), lag];
      }
      return (at / RATE) * 1000;
    };
    // There and back at 540 m/s.
    expect(echo(0.6)).toBeCloseTo((2 * 0.6 * 1000) / 540, 0);
    expect(echo(1.5)).toBeCloseTo((2 * 1.5 * 1000) / 540, 0);
  });

  test('is taken apart into pitches and put back together without loss', () => {
    const [re, im] = [Float64Array.from({ length: 256 }, (_, i) => Math.sin(i * 0.3) + (i % 7)), new Float64Array(256)];
    const before = re.slice();
    fourier(re, im, false);
    fourier(re, im, true);
    before.forEach((v, i) => expect(re[i]).toBeCloseTo(v, 9));
  });
});

describe('every car', () => {
  const heard = (spec: CarSpec, rpm: number, load: number) => through(steady(spec, rpm, load, 0.4).left, impulse(spec)).subarray(RATE / 5);
  /** The middle of the sound, in hertz: low for a rumble, high for a scream. */
  const pitch = (signal: Float32Array) => {
    const size = 8192;
    const [re, im] = [new Float64Array(size), new Float64Array(size)];
    for (let i = 0; i < size; i++) re[i] = signal[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    fourier(re, im, false);
    let [sum, all] = [0, 0];
    for (let k = Math.ceil((40 * size) / RATE); k < (8000 * size) / RATE; k++) {
      const power = re[k]! ** 2 + im[k]! ** 2;
      sum += power * k;
      all += power;
    }
    return ((sum / all) * RATE) / size;
  };
  const flat = (spec: CarSpec) => heard(spec, spec.engine.redlineRpm * 0.97, 1);

  test('is about as loud as the first one', () => {
    for (const { id, spec } of CATALOG) {
      expect(Math.abs(decibels(loudness(flat(spec)), loudness(flat(coupe)))), id).toBeLessThan(5);
      expect(Math.abs(decibels(loudness(heard(spec, spec.engine.idleRpm, 0.1)), loudness(heard(coupe, 850, 0.1)))), id).toBeLessThan(7);
    }
  }, 40_000);

  test('has a voice of its own: the ten screams, the big eights do not', () => {
    const at = (id: string) => pitch(flat(offerOf(id).spec));
    for (const other of ['finch', 'kite', 'condor', 'osprey', 'coupe']) expect(at('gheppio')).toBeGreaterThan(at(other) * 1.25);
    expect(pitch(heard(offerOf('osprey').spec, 720, 0.1))).toBeLessThan(260);
  }, 40_000);

  test('gets louder with every exhaust one can buy', () => {
    for (const { id, spec } of CATALOG) {
      // At several speeds of the engine: at any one of them a pipe may happen to ring.
      const steps = [0, 1, 2, 3].map((exhaust) => {
        const car = build(spec, { ...stock(), exhaust });
        return Math.hypot(...[0.5, 0.68, 0.83, 0.97].map((share) => loudness(heard(car, car.engine.redlineRpm * share, 1))));
      });
      for (let i = 1; i < 4; i++) expect(decibels(steps[i]!, steps[i - 1]!), `${id} ${i}`).toBeGreaterThan(0.2);
      expect(decibels(steps[3]!, steps[0]!), id).toBeLessThan(8);
    }
  }, 40_000);
});
