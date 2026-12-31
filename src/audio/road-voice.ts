import { Glide, Murmur, Random, Ring, Smooth } from './dsp';

/** What the tires and the wind do at one moment, as far as it can be heard. */
export interface RoadMoment {
  /** In m/s. */
  speed: number;
  /** How far the tires of an axle are into their grip, 1 being all of it, and how much weight is on them, 1 being what they carry at rest. */
  slipFront: number;
  slipRear: number;
  weightFront: number;
  weightRear: number;
  /** Shares of the tires on pavement, on gravel, dirt or sand, on grass, and in water. */
  paved: number;
  loose: number;
  grass: number;
  water: number;
  /** How wet the road is, 0 to 1. */
  wet: number;
  /** Speed of the air around the car, in m/s. */
  wind: number;
}

export const standing = (): RoadMoment => ({ speed: 0, slipFront: 0, slipRear: 0, weightFront: 1, weightRear: 1, paved: 1, loose: 0, grass: 0, water: 0, wet: 0, wind: 0 });

const NAMES = ['speed', 'slipFront', 'slipRear', 'weightFront', 'weightRear', 'paved', 'loose', 'grass', 'water', 'wet', 'wind'] as const;

const ramp = (from: number, to: number, x: number) => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** The tires of one axle, sliding: rubber that sticks and lets go hundreds of times a second. */
class Squeal {
  private phase = 0;
  private twin = 0;
  private readonly drift: Smooth;
  private readonly shiver: Smooth;
  private readonly jitter: Smooth;
  private readonly chatter: Smooth;
  private readonly nose: Ring;
  private readonly throat: Ring;
  private readonly scrub: Ring;

  constructor(
    private readonly sampleRate: number,
    private readonly random: Random,
    private readonly pitch: number,
  ) {
    this.drift = new Smooth(sampleRate, 1.6);
    this.shiver = new Smooth(sampleRate, 9);
    this.jitter = new Smooth(sampleRate, 45);
    this.chatter = new Smooth(sampleRate, 70);
    this.nose = new Ring(sampleRate, pitch * 2.3, 1.1);
    this.throat = new Ring(sampleRate, pitch * 1.05, 0.9);
    this.scrub = new Ring(sampleRate, 1250, 0.8);
  }

  step(slip: number, loud: number): number {
    if (loud < 0.001) return 0;
    const white = this.random.noise();
    const wander = this.drift.step(white) * 5.2 + this.shiver.step(white) * 1.7 + this.jitter.step(white) * 0.6;
    const f = (this.pitch * (1 + 0.32 * Math.min(Math.max(slip - 1, 0), 1.2)) * (1 + Math.min(Math.max(wander, -0.2), 0.2))) / this.sampleRate;
    this.phase += f;
    this.twin += f * 1.07;
    if (this.phase > 1e4) this.phase = this.twin = 0;
    // Tilted waves have every overtone, like rubber.
    const tone = Math.tanh(4.5 * Math.sin(2 * Math.PI * this.phase) + 2.2) + 0.8 * Math.tanh(4.5 * Math.sin(2 * Math.PI * this.twin) + 2.2) - 0.6;
    const rough = 0.75 + Math.min(Math.max(this.chatter.step(white) * 6, -0.6), 0.7);
    return loud * rough * (this.nose.step(tone) * 0.5 + this.throat.step(tone) * 0.36 + this.scrub.step(white) * 0.4);
  }
}

/** Tires on whatever they roll over, and the air that rushes past. */
export class RoadVoice {
  private readonly random: Random;
  private readonly glides = Object.fromEntries(NAMES.map((name) => [name, new Glide(standing()[name])])) as Record<(typeof NAMES)[number], Glide>;
  private readonly front: Squeal;
  private readonly rear: Squeal;
  private readonly tread: [Ring, Ring];
  private readonly rumble: [Smooth, Smooth];
  private readonly grit: [Ring, Ring];
  private readonly blades: Ring;
  private readonly spray: Ring;
  private readonly air: [Ring, Ring];
  private readonly breath: [Murmur, Murmur];
  private readonly gust: Smooth;
  private swing = 0;

  constructor(
    private readonly sampleRate: number,
    seed = 7,
  ) {
    const random = (this.random = new Random(seed));
    this.front = new Squeal(sampleRate, random, 690);
    this.rear = new Squeal(sampleRate, random, 560);
    this.tread = [new Ring(sampleRate, 880, 0.75), new Ring(sampleRate, 960, 0.75)];
    this.rumble = [new Smooth(sampleRate, 95), new Smooth(sampleRate, 105)];
    this.grit = [new Ring(sampleRate, 2700, 1.1), new Ring(sampleRate, 3300, 1.1)];
    this.blades = new Ring(sampleRate, 620, 0.6);
    this.spray = new Ring(sampleRate, 4200, 0.5);
    this.air = [new Ring(sampleRate, 300, 0.5), new Ring(sampleRate, 330, 0.5)];
    this.breath = [new Murmur(random), new Murmur(random)];
    this.gust = new Smooth(sampleRate, 0.7);
  }

  set(moment: RoadMoment, seconds: number): void {
    for (const name of NAMES) this.glides[name].to(moment[name], seconds * this.sampleRate);
  }

  /** Adds tires to the first pair of channels and wind to the second. */
  render(left: Float32Array, right: Float32Array, windLeft: Float32Array, windRight: Float32Array, from: number, to: number): void {
    const { random, glides, sampleRate } = this;
    const at = {} as Record<(typeof NAMES)[number], number>;
    for (const name of NAMES) at[name] = glides[name].skip(to - from);
    const v = Math.abs(at.speed);
    const rolling = Math.min(v / 3, 1);
    const pace = v / 30;

    // Rubber sings on dry pavement. When it is wet it only hisses.
    const dry = at.paved * (1 - 0.85 * at.wet);
    const slides = (slip: number, weight: number) => ramp(0.82, 1.5, slip) * Math.min(v / 7, 1) * Math.min(Math.sqrt(Math.max(weight, 0)), 1.4) * dry;
    const front = slides(at.slipFront, at.weightFront) * 0.3;
    const rear = slides(at.slipRear, at.weightRear) * 0.34;
    const slip = Math.min(Math.max(at.slipFront, at.slipRear), 2);

    const tread = rolling * at.paved * 0.1 * pace ** 1.5;
    const deep = rolling * (at.paved * 1.1 + at.loose * 3.2 + at.grass * 2) * Math.min(pace, 2.4) ** 0.9;
    // Stones that hit each other and the car.
    const stones = Math.min((at.loose * v * (26 + 60 * ramp(0.5, 1.6, slip))) / sampleRate, 0.16);
    const thrown = 0.7 + 1.1 * ramp(0.5, 1.6, slip);
    const grass = at.grass * rolling * 0.2 * Math.min(pace, 1.6) ** 0.8 * (1 + 0.8 * ramp(0.7, 1.6, slip));
    const splash = (at.water * 1.1 + at.wet * at.paved * 0.32) * rolling * Math.min(pace, 2) ** 1.4 * 0.3;
    const blow = 0.2 * (at.wind / 50) ** 2.1;
    for (const [i, ring] of this.air.entries()) ring.tune(210 + 8.5 * at.wind + i * 25, 0.5);

    for (let i = from; i < to; i++) {
      const [a, b] = [random.noise(), random.noise()];
      const squeal = this.front.step(at.slipFront, front) + this.rear.step(at.slipRear, rear);
      let l = squeal + this.tread[0].step(a) * tread + this.rumble[0].step(a) * deep;
      let r = squeal + this.tread[1].step(b) * tread + this.rumble[1].step(b) * deep;
      if (stones > 0) {
        const hit = random.next() < stones ? random.noise() * thrown * 2.2 : 0;
        const other = random.next() < stones ? random.noise() * thrown * 2.2 : 0;
        l += this.grit[0].step(hit) + a * stones * 0.12;
        r += this.grit[1].step(other) + b * stones * 0.12;
      }
      if (grass > 0) {
        this.swing += (3 + v * 0.4) / sampleRate;
        const swish = this.blades.step(a + b) * grass * (0.75 + 0.25 * Math.sin(2 * Math.PI * this.swing));
        l += swish;
        r += swish;
      }
      if (splash > 0) {
        const wet = this.spray.step(a) * splash;
        l += wet + b * splash * 0.12;
        r += wet - a * splash * 0.12;
      }
      left[i]! += l;
      right[i]! += r;

      const gust = 1 + this.gust.step(a) * 26;
      const [x, y] = [this.breath[0].step(), this.breath[1].step()];
      this.air[0].step(x);
      this.air[1].step(y);
      windLeft[i]! += (this.air[0].low * 0.9 + this.air[0].band * 0.8 + x * 0.12) * blow * gust * 4;
      windRight[i]! += (this.air[1].low * 0.9 + this.air[1].band * 0.8 + y * 0.12) * blow * gust * 4;
    }
    if (this.swing > 1e4) this.swing = 0;
  }
}

/** Everything that breaks, bends and scrapes. */
export class HitVoice {
  private readonly random: Random;
  private readonly sheets: Ring[];
  private readonly thud: Ring;
  private readonly crunch: Ring;
  private readonly rasp: Ring;
  private readonly glass: Ring;
  private bang = 0;
  private crush = 0;
  private shards = 0;
  private scrape = new Glide(0);

  constructor(
    private readonly sampleRate: number,
    seed = 11,
  ) {
    const random = (this.random = new Random(seed));
    // A car body is made of sheets that all ring at their own pitch.
    this.sheets = [176, 263, 391, 612, 847, 1310, 1960, 2870].map((hertz) => new Ring(sampleRate, hertz * random.between(0.94, 1.06), random.between(9, 22)));
    this.thud = new Ring(sampleRate, 62, 1.6);
    this.crunch = new Ring(sampleRate, 950, 0.6);
    this.rasp = new Ring(sampleRate, 2300, 1.4);
    this.glass = new Ring(sampleRate, 6100, 7);
  }

  /** A hit of a strength from 0 to 1. */
  hit(strength: number): void {
    this.bang = Math.max(this.bang, strength);
    this.crush = Math.max(this.crush, strength);
    if (strength > 0.5) this.shards = Math.max(this.shards, strength);
  }

  /** How hard the body slides along something, 0 to 1. */
  slide(strength: number, seconds: number): void {
    this.scrape.to(strength, seconds * this.sampleRate);
  }

  render(left: Float32Array, right: Float32Array, from: number, to: number): void {
    const scrape = this.scrape.skip(to - from);
    if (this.bang < 1e-4 && this.crush < 1e-4 && this.shards < 1e-4 && scrape < 1e-4) return;
    const { random, sampleRate } = this;
    const bangFade = Math.exp(-1 / (0.012 * sampleRate));
    const crushFade = Math.exp(-1 / (0.13 * sampleRate));
    const shardFade = Math.exp(-1 / (0.32 * sampleRate));
    for (let i = from; i < to; i++) {
      const white = random.noise();
      this.bang *= bangFade;
      this.crush *= crushFade;
      this.shards *= shardFade;
      // Metal does not bend smoothly. It gives way in jerks.
      const jerk = random.next() < 0.02 ? white * 6 : 0;
      const strike = white * this.bang * 1.6 + jerk * this.crush + white * scrape * 0.16;
      let ring = 0;
      for (const sheet of this.sheets) ring += sheet.step(strike);
      const low = this.thud.step(this.bang * this.bang * 2.4 + white * this.crush * 0.3) * 2.6;
      const mid = this.crunch.step(white * this.crush * 1.3 + jerk * this.crush * 0.5);
      const rasp = this.rasp.step(white) * scrape * 0.5;
      const ping = this.shards > 1e-3 ? this.glass.step(random.next() < 0.006 ? random.noise() * 16 * this.shards : 0) : 0;
      const middle = low + ring * 0.8 + mid + rasp;
      left[i]! += middle + ping * 0.7;
      right[i]! += middle + ping * 1.1;
    }
  }
}
