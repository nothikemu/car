import { Glide, Murmur, Random, Ring, Smooth } from './dsp';

/** What there is to hear around the car when its own noise is gone. Everything from 0 to 1. */
export interface PlaceMoment {
  /** Closeness of the shore. */
  sea: number;
  woods: number;
  town: number;
  /** Dry open country, where the cicadas are. */
  open: number;
  night: number;
  /** How hard the wind blows, and the rain falls. */
  wind: number;
  rain: number;
  /** The rain falls on a roof above the listener. */
  roof: number;
}

export const nowhere = (): PlaceMoment => ({ sea: 0, woods: 0, town: 0, open: 0, night: 0, wind: 0.15, rain: 0, roof: 0 });
const NAMES = ['sea', 'woods', 'town', 'open', 'night', 'wind', 'rain', 'roof'] as const;

/** One wave that comes in, breaks and runs out. */
class Wave {
  private t = 0;
  private long: number;
  private strong = 1;
  private readonly wash: Ring;

  constructor(
    private readonly sampleRate: number,
    private readonly random: Random,
    readonly pan: number,
  ) {
    this.long = random.between(6, 11);
    this.t = random.between(0, this.long);
    this.wash = new Ring(sampleRate, 900, 0.5);
  }

  /** Moves on by a block and says how loud and how bright the wave is now. */
  move(samples: number): number {
    this.t += samples / this.sampleRate;
    if (this.t > this.long) {
      this.t = 0;
      this.long = this.random.between(6, 11);
      this.strong = this.random.between(0.55, 1.1);
    }
    const breaks = this.long * 0.35;
    const past = this.t - breaks;
    const loud = past < 0 ? (Math.max(this.t, 0) / breaks) ** 3 : Math.exp(-past / 1.7);
    this.wash.tune(420 + 2300 * loud * this.strong, 0.5);
    return loud * this.strong;
  }

  step(white: number): number {
    this.wash.step(white);
    return this.wash.low + this.wash.band * 0.4;
  }
}

/** A bird that repeats its song, or a gull that calls. */
class Bird {
  private wait: number;
  private note = 0;
  private t = 0;
  private phase = 0;
  private song: { from: number; to: number; long: number; trill: number }[] = [];
  private pause = 0;
  readonly pan: number;
  private readonly far: number;

  constructor(
    private readonly sampleRate: number,
    private readonly random: Random,
    private readonly gull: boolean,
  ) {
    this.wait = random.between(0.5, 7);
    this.pan = random.between(-0.9, 0.9);
    this.far = random.between(0.35, 1);
    this.compose();
  }

  private compose(): void {
    const { random } = this;
    if (this.gull) {
      const high = random.between(1500, 2100);
      this.song = Array.from({ length: 2 + Math.floor(random.next() * 4) }, () => ({ from: high * random.between(0.94, 1.04), to: high * 0.62, long: random.between(0.24, 0.4), trill: 26 }));
      this.pause = 0.09;
    } else {
      const base = random.between(2600, 4600);
      this.song = Array.from({ length: 3 + Math.floor(random.next() * 6) }, () => ({ from: base * random.between(0.8, 1.3), to: base * random.between(0.75, 1.35), long: random.between(0.05, 0.16), trill: random.next() < 0.35 ? random.between(35, 70) : 0 }));
      this.pause = random.between(0.03, 0.09);
    }
  }

  step(): number {
    const dt = 1 / this.sampleRate;
    if (this.wait > 0) {
      this.wait -= dt;
      return 0;
    }
    const note = this.song[this.note]!;
    this.t += dt;
    if (this.t > note.long + this.pause) {
      this.t = 0;
      if (++this.note === this.song.length) {
        this.note = 0;
        this.wait = this.random.between(this.gull ? 4 : 1.6, this.gull ? 16 : 7);
        if (this.random.next() < 0.3) this.compose();
      }
      return 0;
    }
    if (this.t > note.long) return 0;
    const x = this.t / note.long;
    const hertz = note.from + (note.to - note.from) * x + (note.trill ? Math.sin(2 * Math.PI * note.trill * this.t) * note.from * (this.gull ? 0.03 : 0.12) : 0);
    this.phase += hertz * dt;
    if (this.phase > 1e4) this.phase -= 1e4;
    const w = 2 * Math.PI * this.phase;
    const voice = this.gull ? Math.sin(w) + 0.6 * Math.sin(2 * w) + 0.45 * Math.sin(3 * w) + 0.25 * Math.sin(4 * w) : Math.sin(w) + 0.12 * Math.sin(2 * w);
    return voice * Math.sin(Math.PI * x) ** 0.8 * this.far * (this.gull ? 0.5 : 0.75);
  }
}

/** A cricket at night: three quick strokes of its wings, a rest, again. */
class Cricket {
  private t: number;
  private phase = 0;
  readonly pan: number;

  constructor(
    private readonly sampleRate: number,
    random: Random,
    private readonly hertz = random.between(4100, 4900),
    private readonly pace = random.between(2.1, 3),
    private readonly far = random.between(0.3, 1),
  ) {
    this.t = random.next();
    this.pan = random.between(-1, 1);
  }

  step(): number {
    this.t += this.pace / this.sampleRate;
    if (this.t >= 1) this.t -= 1;
    const x = this.t * 6;
    if (x > 3) return 0;
    this.phase += this.hertz / this.sampleRate;
    if (this.phase > 1e4) this.phase -= 1e4;
    return Math.sin(2 * Math.PI * this.phase) * Math.sin(Math.PI * (x % 1)) ** 2 * this.far;
  }
}

/** The island around the car. */
export class PlaceVoice {
  private readonly random: Random;
  private readonly glides = Object.fromEntries(NAMES.map((name) => [name, new Glide(nowhere()[name])])) as Record<(typeof NAMES)[number], Glide>;
  private readonly waves: Wave[];
  private readonly swell: [Murmur, Murmur];
  private readonly surf: [Smooth, Smooth];
  private readonly leaves: [Ring, Ring];
  private readonly sway: Smooth;
  private readonly gulls: Bird[];
  private readonly birds: Bird[];
  private readonly crickets: Cricket[];
  private readonly cicada: [Ring, Ring];
  private buzz = 0;
  private readonly hum: Smooth;
  private readonly fall: Ring;
  private readonly drum: Ring;

  constructor(
    private readonly sampleRate: number,
    seed = 23,
  ) {
    const random = (this.random = new Random(seed));
    this.waves = [-0.7, 0.1, 0.8].map((pan) => new Wave(sampleRate, random, pan));
    this.swell = [new Murmur(random), new Murmur(random)];
    this.surf = [new Smooth(sampleRate, 240), new Smooth(sampleRate, 260)];
    this.leaves = [new Ring(sampleRate, 1700, 0.5), new Ring(sampleRate, 2100, 0.5)];
    this.sway = new Smooth(sampleRate, 0.35);
    this.gulls = [0, 1].map(() => new Bird(sampleRate, random, true));
    this.birds = [0, 1, 2, 3].map(() => new Bird(sampleRate, random, false));
    this.crickets = Array.from({ length: 6 }, () => new Cricket(sampleRate, random));
    this.cicada = [new Ring(sampleRate, 4900, 6), new Ring(sampleRate, 5400, 6)];
    this.hum = new Smooth(sampleRate, 160);
    this.fall = new Ring(sampleRate, 5200, 0.5);
    this.drum = new Ring(sampleRate, 340, 1.8);
  }

  set(moment: PlaceMoment, seconds: number): void {
    for (const name of NAMES) this.glides[name].to(moment[name], seconds * this.sampleRate);
  }

  render(left: Float32Array, right: Float32Array, from: number, to: number): void {
    const { random, sampleRate } = this;
    const at = {} as Record<(typeof NAMES)[number], number>;
    for (const name of NAMES) at[name] = this.glides[name].skip(to - from);
    const day = 1 - at.night;
    const calm = (1 - at.rain) ** 2;
    const loud = this.waves.map((wave) => wave.move(to - from));
    const shore = at.sea ** 1.5;
    const leaves = (0.12 + at.wind) * (at.woods * 0.9 + 0.25) * 0.05;
    const songs = at.woods * day * calm * 0.085;
    const calls = at.sea * day * calm * 0.045;
    const chirps = Math.min(at.woods + at.open * 0.7 + 0.15, 1) * at.night * calm * (1 - at.town * 0.8) * 0.03;
    const summer = Math.min(at.open + at.woods * 0.6, 1) * day * calm * (1 - at.sea * 0.7) * 0.1;
    const rain = at.rain * (1 - 0.72 * at.roof) * 0.16;
    const drops = (at.rain * at.roof * 900) / sampleRate;

    for (let i = from; i < to; i++) {
      const [a, b] = [random.noise(), random.noise()];
      let [l, r] = [0, 0];
      if (shore > 0.001) {
        for (let w = 0; w < 3; w++) {
          const wave = this.waves[w]!;
          const v = wave.step(w === 1 ? b : a) * loud[w]! * shore * 0.2;
          l += v * (1 - wave.pan) * 0.5;
          r += v * (1 + wave.pan) * 0.5;
        }
        l += this.surf[0].step(this.swell[0].step()) * shore * 0.28;
        r += this.surf[1].step(this.swell[1].step()) * shore * 0.28;
      }
      const sway = 1 + Math.min(Math.max(this.sway.step(a) * 40, -0.8), 1.4);
      l += this.leaves[0].step(a) * leaves * sway;
      r += this.leaves[1].step(b) * leaves * sway;
      if (songs > 0.001) {
        for (const bird of this.birds) {
          const v = bird.step() * songs;
          l += v * (1 - bird.pan) * 0.5;
          r += v * (1 + bird.pan) * 0.5;
        }
      }
      if (calls > 0.001) {
        for (const gull of this.gulls) {
          const v = gull.step() * calls;
          l += v * (1 - gull.pan) * 0.5;
          r += v * (1 + gull.pan) * 0.5;
        }
      }
      if (chirps > 0.0005) {
        for (const cricket of this.crickets) {
          const v = cricket.step() * chirps;
          l += v * (1 - cricket.pan) * 0.5;
          r += v * (1 + cricket.pan) * 0.5;
        }
      }
      if (summer > 0.001) {
        // Five scrapes a second, each a burst of clicks.
        this.buzz += 1 / sampleRate;
        if (this.buzz > 1000) this.buzz = 0;
        const scrape = Math.max(Math.sin(2 * Math.PI * 5.1 * this.buzz) + 0.35, 0) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 137 * this.buzz));
        l += this.cicada[0].step(a) * summer * scrape;
        r += this.cicada[1].step(b) * summer * (0.5 + 0.5 * scrape) * 0.7;
      }
      if (at.town > 0.01) {
        const hum = this.hum.step(a + b) * at.town * 0.06;
        l += hum;
        r += hum;
      }
      if (at.rain > 0.001) {
        const hiss = this.fall.step(a) * rain + b * rain * 0.1;
        const drop = random.next() < drops ? random.noise() * 3.2 : 0;
        const roof = this.drum.step(drop + a * drops * 0.5) * 0.9;
        l += hiss + roof;
        r += hiss * 0.8 + a * rain * 0.12 + roof;
      }
      left[i]! += l;
      right[i]! += r;
    }
  }
}
