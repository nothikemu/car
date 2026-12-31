/** Building blocks for sound. Everything here works sample by sample and makes no garbage. */

/** Random numbers that come out the same every time. */
export class Random {
  private state: number;

  constructor(seed: number) {
    this.state = (seed * 2654435761 + 1013904223) | 0 || 1;
  }

  /** From 0 up to 1. */
  next(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x;
    return (x >>> 0) / 4294967296;
  }

  /** From -1 to 1. */
  noise(): number {
    return this.next() * 2 - 1;
  }

  /** Around 0, mostly within 1. */
  around(): number {
    return (this.next() + this.next() + this.next() - 1.5) * 1.15;
  }

  between(low: number, high: number): number {
    return low + (high - low) * this.next();
  }
}

/** Lets slow changes pass. `hertz` is where it begins to hold back. */
export class Smooth {
  value = 0;
  private k = 1;

  constructor(
    private readonly sampleRate: number,
    hertz: number,
  ) {
    this.tune(hertz);
  }

  tune(hertz: number): void {
    this.k = 1 - Math.exp((-2 * Math.PI * hertz) / this.sampleRate);
  }

  step(x: number): number {
    return (this.value += (x - this.value) * this.k);
  }
}

/** A filter that rings at one pitch. `low`, `band` and `high` are what it lets through below, at and above it. */
export class Ring {
  low = 0;
  band = 0;
  high = 0;
  private f = 0;
  private q = 1;
  private d = 1;

  constructor(
    private readonly sampleRate: number,
    hertz: number,
    /** How long it rings: 0.7 not at all, 20 like a bell. */
    sharp: number,
  ) {
    this.tune(hertz, sharp);
  }

  tune(hertz: number, sharp: number): void {
    this.f = Math.tan(Math.PI * Math.min(hertz / this.sampleRate, 0.46));
    this.q = 1 / sharp;
    this.d = 1 / (1 + this.q * this.f + this.f * this.f);
  }

  /** The part around its pitch, with the strength of the input there. */
  step(x: number): number {
    this.high = (x - (this.q + this.f) * this.s1 - this.s2) * this.d;
    const a = this.f * this.high;
    this.band = a + this.s1;
    this.s1 = a + this.band;
    const b = this.f * this.band;
    this.low = b + this.s2;
    this.s2 = b + this.low;
    return this.band * this.q;
  }

  private s1 = 0;
  private s2 = 0;
}

/** A value that walks to its target in a straight line, so that steps from the game never click. */
export class Glide {
  private by = 0;
  private left = 0;
  private target: number;

  constructor(public value: number) {
    this.target = value;
  }

  to(target: number, samples: number): void {
    this.target = target;
    this.left = Math.max(Math.round(samples), 1);
    this.by = (target - this.value) / this.left;
  }

  step(): number {
    if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.by;
    return this.value;
  }

  /** Skips ahead by a block, for values that are only read once per block. */
  skip(samples: number): number {
    const n = Math.min(samples, this.left);
    this.left -= n;
    this.value = this.left === 0 ? this.target : this.value + this.by * n;
    return this.value;
  }
}

/** Noise whose loudness falls with pitch, like wind, water and everything far away. */
export class Murmur {
  private a = 0;
  private b = 0;
  private c = 0;

  constructor(private readonly random: Random) {}

  step(): number {
    const white = this.random.noise();
    this.a = 0.99765 * this.a + white * 0.099046;
    this.b = 0.963 * this.b + white * 0.2965164;
    this.c = 0.57 * this.c + white * 1.0526913;
    return (this.a + this.b + this.c + white * 0.1848) * 0.24;
  }
}
