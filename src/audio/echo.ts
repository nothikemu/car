import { Random, Smooth } from './dsp';
import { leveled } from './pipe';

/** What a place answers to a clap: single reflections in seconds with their strength, and a tail of many. */
interface Answer {
  early: readonly (readonly [at: number, strength: number])[];
  /** When the tail begins, how long it takes to fall by 60 dB, and its strength. */
  from: number;
  long: number;
  tail: number;
  /** Highest pitch that comes back, in hertz. */
  dull: number;
}

export const ANSWERS = {
  // House fronts on both sides, a few meters away.
  street: { early: [[0.021, 0.9], [0.033, 0.75], [0.049, 0.6], [0.067, 0.5], [0.092, 0.35], [0.121, 0.25]], from: 0.03, long: 0.95, tail: 0.5, dull: 4200 },
  // Trunks scatter sound and leaves swallow it.
  woods: { early: [], from: 0.024, long: 0.6, tail: 1, dull: 1700 },
  // One face of rock close by, others across the valley.
  rock: { early: [[0.038, 1], [0.071, 0.45], [0.31, 0.3], [0.52, 0.2]], from: 0.09, long: 1.7, tail: 0.35, dull: 2600 },
} as const satisfies Record<string, Answer>;

/** One ear's version of an answer. Different seeds give the two ears different ones, which is what makes a space wide. */
export function echoImpulse({ early, from, long, tail, dull }: Answer, sampleRate: number, seed: number): Float32Array<ArrayBuffer> {
  const random = new Random(seed);
  const out = new Float32Array(Math.round((from + long) * sampleRate));
  const soft = new Smooth(sampleRate, dull);
  const softer = new Smooth(sampleRate, dull);
  for (let i = Math.round(from * sampleRate); i < out.length; i++) {
    const t = i / sampleRate - from;
    out[i] = random.noise() * tail * 0.05 * 10 ** ((-3 * t) / long) * Math.min(t / 0.02, 1);
  }
  for (const [at, strength] of early) out[Math.round(at * random.between(0.94, 1.06) * sampleRate)]! += strength * random.between(0.7, 1);
  for (let i = 0; i < out.length; i++) out[i] = softer.step(soft.step(out[i]!));
  return leveled(out);
}
