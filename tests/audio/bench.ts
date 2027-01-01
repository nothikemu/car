import { exhaustImpulse } from '../../src/audio/pipe';
import { EngineVoice, silence, type EngineOut } from '../../src/audio/engine-voice';
import { momentOf } from '../../src/audio/moment';
import type { CarSpec } from '../../src/sim/car-spec';
import { createDriverInputs, type DriverInputs } from '../../src/sim/driver-inputs';
import { Vehicle } from '../../src/sim/vehicle';

export const RATE = 48_000;

export const buffers = (samples: number): EngineOut => ({ left: new Float32Array(samples), right: new Float32Array(samples), front: new Float32Array(samples), low: new Float32Array(samples) });

/** Holds an engine at one point of work and returns what its voice makes, without the exhaust. */
export function steady(spec: CarSpec, rpm: number, load: number, seconds: number, over: Partial<ReturnType<typeof silence>> = {}): EngineOut {
  const voice = new EngineVoice(spec.engine.voice, RATE, 3);
  const out = buffers(Math.round(seconds * RATE));
  voice.set({ ...silence(), rpm, load, throttle: load, boost: load * spec.engine.boostTarget, turbo: load * 0.9, running: true, strain: load, ...over }, 0);
  for (let i = 0; i < out.left.length; i += 128) voice.render(out, i, Math.min(i + 128, out.left.length));
  return out;
}

/** Drives a car by a plan and listens to it on the way. */
export function drive(spec: CarSpec, seconds: number, plan: (t: number, car: Vehicle) => Partial<DriverInputs>): { out: EngineOut; car: Vehicle; notes: { t: number; rpm: number; gear: number; mph: number }[] } {
  const car = new Vehicle(spec);
  const voice = new EngineVoice(spec.engine.voice, RATE, 3);
  const out = buffers(Math.round(seconds * RATE));
  const moment = silence();
  const notes = [];
  const [frame, steps] = [800, 1000 / 60];
  let owed = 0;
  for (let i = 0; i + frame <= out.left.length; i += frame) {
    const inputs = { ...createDriverInputs(), ...plan(i / RATE, car) };
    for (owed += steps; owed >= 1; owed--) car.step(0.001, inputs);
    voice.set(momentOf(car.state, spec, moment), 1 / 60);
    for (let j = 0; j < frame; j += 128) voice.render(out, i + j, i + Math.min(j + 128, frame));
    notes.push({ t: i / RATE, rpm: car.state.rpm, gear: car.state.gear, mph: car.state.speed * 2.237 });
  }
  return { out, car, notes };
}

export const impulse = (spec: CarSpec, stretch = 1) => exhaustImpulse(spec.engine.voice.pipe.map((s) => ({ ...s, long: s.long * stretch })), RATE, 0.16, spec.engine.voice.edge).map((v) => v * (spec.engine.voice.loud ?? 1));

/** One channel through a pipe. Slow but simple. */
export function through(signal: Float32Array, pipe: Float32Array): Float32Array {
  const out = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    const v = signal[i]!;
    if (v === 0) continue;
    const n = Math.min(pipe.length, signal.length - i);
    for (let j = 0; j < n; j++) out[i + j]! += v * pipe[j]!;
  }
  return out;
}

/** How strong one pitch is in a signal. */
export function strength(signal: Float32Array, hertz: number): number {
  const w = (2 * Math.PI * hertz) / RATE;
  let [re, im] = [0, 0];
  for (let i = 0; i < signal.length; i++) {
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / signal.length);
    re += signal[i]! * window * Math.cos(w * i);
    im += signal[i]! * window * Math.sin(w * i);
  }
  return (2 * Math.hypot(re, im)) / signal.length;
}

export const loudness = (signal: Float32Array): number => Math.sqrt(signal.reduce((sum, v) => sum + v * v, 0) / signal.length);
