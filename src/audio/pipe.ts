import type { PipeSection } from '../sim/car-spec';

/** Speed of sound in hot exhaust gas, in m/s. */
const HOT = 540;
/** What comes back from the engine's end, and from the open end, where the wave turns over. */
const ENGINE_END = 0.62;
const OPEN_END = -0.86;
/** How loud each octave of an exhaust is on average, in decibels: hertz and level. A sharper engine keeps more of the top. */
const BALANCE = [[25, -26], [45, -11], [80, -2], [125, 1], [250, 1], [500, 1], [1000, -1.5], [2000, -5], [4000, -10], [8000, -17], [16_000, -30]] as const;
const SHARPER = 14;
/** How much of the way a pipe is pulled there, and how far a hole or a peak may stick out of what is around it. */
const PULL = 0.8;
const HOLE = 0.5;
const PEAK = 2.1;
/** Share of a wave that one meter of plain pipe takes. */
const LOSS = 0.055;

/**
 * What an exhaust makes of one sharp puff at its engine end: how it comes out at the other, and what rings after it.
 * Waves run up and down the pipe and split wherever it gets wider or narrower. That is what a muffler is.
 */
export function exhaustImpulse(sections: readonly PipeSection[], sampleRate: number, seconds: number, edge = 0.6): Float32Array<ArrayBuffer> {
  const cell = HOT / sampleRate;
  const area: number[] = [];
  const soft: number[] = [];
  for (const { long, wide, soft: takes = 0 } of sections) {
    for (let i = 0; i < Math.max(Math.round(long / cell), 1); i++) {
      area.push(wide * wide);
      soft.push(takes);
    }
  }
  const n = area.length;
  const [down, up, nextDown, nextUp] = [0, 0, 0, 0].map(() => new Float32Array(n)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  const back = Float32Array.from({ length: n }, (_, i) => (i + 1 < n ? (area[i]! - area[i + 1]!) / (area[i]! + area[i + 1]!) : 0));
  const keep = Math.exp(-LOSS * cell);

  const out = new Float32Array(Math.round(seconds * sampleRate));
  let [mouth, before] = [0, 0];
  for (let t = 0; t < out.length; t++) {
    const arriving = down[n - 1]!;
    // Long waves turn back at the open end, short ones leave.
    mouth += (arriving - mouth) * 0.6;
    nextUp[n - 1] = mouth * OPEN_END;
    const leaving = arriving - mouth * OPEN_END;
    // What the ear hears is how fast the flow changes.
    out[t] = leaving - before;
    before = leaving;

    nextDown[0] = (t === 0 ? 1 : 0) + up[0]! * ENGINE_END;
    for (let i = 0; i < n - 1; i++) {
      const r = back[i]!;
      const [a, b] = [down[i]!, up[i + 1]!];
      const s = soft[i]!;
      const forward = ((1 + r) * a - r * b) * keep;
      const backward = (r * a + (1 - r) * b) * keep;
      // Soft walls smear short waves away.
      nextDown[i + 1] = s > 0 ? forward * (1 - s) + nextDown[i + 1]! * s : forward;
      nextUp[i] = s > 0 ? backward * (1 - s) + nextUp[i]! * s : backward;
    }
    down.set(nextDown);
    up.set(nextUp);
  }
  // Rings out gently instead of being cut off.
  const fade = Math.round(out.length * 0.3);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i]! *= i / fade;
  return leveled(balanced(out, sampleRate, edge));
}

/** Keeps the character of a pipe, but not its excesses: pulls its overall balance toward what real ones have, and fills holes. */
function balanced(impulse: Float32Array<ArrayBuffer>, sampleRate: number, edge: number): Float32Array<ArrayBuffer> {
  const n = 2 ** Math.ceil(Math.log2(impulse.length * 2));
  const [re, im] = [new Float64Array(n), new Float64Array(n)];
  re.set(impulse);
  fourier(re, im, false);
  const power = Float64Array.from({ length: n / 2 + 1 }, (_, k) => re[k]! ** 2 + im[k]! ** 2);
  const sums = new Float64Array(n / 2 + 2);
  power.forEach((p, k) => void (sums[k + 1] = sums[k]! + p));
  for (let k = 0; k <= n / 2; k++) {
    const hertz = (k * sampleRate) / n;
    // Half an octave to both sides.
    const [low, high] = [Math.floor(k / 1.41), Math.min(Math.ceil(k * 1.41) + 1, n / 2 + 1)];
    const around = Math.sqrt((sums[high]! - sums[low]!) / Math.max(high - low, 1)) + 1e-9;
    const own = Math.sqrt(power[k]!) + 1e-12;
    const filled = Math.min(Math.max(own, around * HOLE), around * PEAK) / own;
    const wanted = 10 ** ((levelAt(hertz) + (edge - 0.6) * SHARPER * Math.max(Math.log2(Math.max(hertz, 1) / 700), 0) * 0.4) / 20);
    const gain = filled * (wanted / around) ** PULL;
    for (const i of k === 0 || k === n / 2 ? [k] : [k, n - k]) [re[i], im[i]] = [re[i]! * gain, im[i]! * gain];
  }
  fourier(re, im, true);
  return impulse.map((_, i) => re[i]!);
}

function levelAt(hertz: number): number {
  let [f0, l0] = BALANCE[0] as readonly [number, number];
  if (hertz <= f0) return l0 - 12 * Math.log2(f0 / Math.max(hertz, 1));
  for (const [f, l] of BALANCE) {
    if (hertz <= f) return l0 + ((l - l0) * Math.log(hertz / f0)) / (Math.log(f / f0) || 1);
    [f0, l0] = [f, l];
  }
  return l0;
}

/** Splits a signal into its pitches, or puts it back together. Its length must be a power of two. */
export function fourier(re: Float64Array, im: Float64Array, back: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const step = ((back ? 2 : -2) * Math.PI) / size;
    for (let k = 0; k < half; k++) {
      const [c, s] = [Math.cos(step * k), Math.sin(step * k)];
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const [x, y] = [re[b]! * c - im[b]! * s, re[b]! * s + im[b]! * c];
        [re[b], im[b]] = [re[a]! - x, im[a]! - y];
        [re[a], im[a]] = [re[a]! + x, im[a]! + y];
      }
    }
  }
  if (back) for (let i = 0; i < n; i++) [re[i], im[i]] = [re[i]! / n, im[i]! / n];
}

/** The same shape with the strength of one: a signal sent through it comes out about as loud as it went in. */
export function leveled(impulse: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  let sum = 0;
  for (const v of impulse) sum += v * v;
  const k = 1 / Math.sqrt(Math.max(sum, 1e-12));
  return impulse.map((v) => v * k);
}
