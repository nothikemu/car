import { Glide, Murmur, Random, Ring, Smooth } from './dsp';

/** Thunder rolls because its parts come from all along the bolt, the last ones from miles farther away. */
interface Peal {
  /** Seconds until it arrives, how long it swells and fades, and how loud it is. */
  wait: number;
  swell: number;
  fade: number;
  loud: number;
  age: number;
}

/** Air swallows high notes on the way: this pitch still gets through from up close, and falls by e every so many meters. */
const AIR = { near: 3200, away: 1700, least: 70 };

/** Thunder, from a crack right overhead to a grumble on the horizon. */
export class ThunderVoice {
  private readonly random: Random;
  private readonly murmur: [Murmur, Murmur];
  private readonly air: [Smooth, Smooth];
  private readonly crack: Ring;
  private peals: Peal[] = [];
  private snap = 0;

  constructor(
    private readonly sampleRate: number,
    seed = 21,
  ) {
    this.random = new Random(seed);
    this.murmur = [new Murmur(new Random(seed + 1)), new Murmur(new Random(seed + 2))];
    this.air = [new Smooth(sampleRate, 200), new Smooth(sampleRate, 200)];
    this.crack = new Ring(sampleRate, 1900, 0.6);
  }

  /** The sound of a bolt arrives from that many meters away. */
  strike(away: number): void {
    const { random } = this;
    const hertz = AIR.near * Math.exp(-away / AIR.away) + AIR.least;
    for (const filter of this.air) filter.tune(hertz);
    const near = Math.exp(-away / 1100);
    this.snap = near ** 1.5;
    const loud = 0.62 / (1 + (away / 1500) ** 1.5);
    const count = Math.round(random.between(5, 9));
    this.peals = Array.from({ length: count }, (_, i) => {
      const wait = i === 0 ? 0 : random.between(0.1, 1) * (1.2 + away / 2600) + i * 0.28;
      return { wait, swell: i === 0 ? 0.012 + away / 30000 : random.between(0.05, 0.35), fade: random.between(0.35, 1.3) * (1 + away / 6000), loud: loud * (i === 0 ? 1 : random.between(0.15, 0.6)), age: 0 };
    });
  }

  render(left: Float32Array, right: Float32Array, from: number, to: number): void {
    if (this.peals.length === 0) return;
    const { sampleRate } = this;
    const dt = (to - from) / sampleRate;
    let [now, next] = [0, 0];
    for (const peal of this.peals) {
      now += loudnessOf(peal);
      peal.age += dt;
      next += loudnessOf(peal);
    }
    this.peals = this.peals.filter(({ wait, fade, age }) => age < wait + fade * 7);
    const snapFade = Math.exp(-1 / (0.045 * sampleRate));
    for (let i = from; i < to; i++) {
      const level = now + ((next - now) * (i - from)) / (to - from);
      this.snap *= snapFade;
      const white = this.random.noise();
      const tear = this.snap > 1e-4 ? this.crack.step(this.random.next() < 0.2 ? white * 5 : white) * this.snap * 1.4 : 0;
      left[i]! += this.air[0].step(this.murmur[0].step()) * level * 1.9 + tear;
      right[i]! += this.air[1].step(this.murmur[1].step()) * level * 1.9 + tear * 0.85;
    }
  }
}

function loudnessOf({ wait, swell, fade, loud, age }: Peal): number {
  const t = age - wait;
  if (t <= 0) return 0;
  return loud * Math.min(t / swell, 1) * Math.exp(-Math.max(t - swell, 0) / fade);
}

/** Wipers: rubber that swishes over wet glass, and a soft knock each time it turns around. */
export class WiperVoice {
  private readonly random: Random;
  private readonly pace = new Glide(0);
  private readonly swish: Ring;
  private readonly knock: Ring;
  private way = 0;
  private bump = 0;

  constructor(
    private readonly sampleRate: number,
    seed = 31,
  ) {
    this.random = new Random(seed);
    this.swish = new Ring(sampleRate, 1250, 0.9);
    this.knock = new Ring(sampleRate, 105, 2.2);
  }

  /** `pace` is how fast they run, from -1 on the way back to 1 on the way out, and 0 at rest. */
  set(pace: number, seconds: number): void {
    const way = Math.abs(pace) < 0.02 ? 0 : Math.sign(pace);
    if (way !== this.way && this.way !== 0) this.bump = 1;
    this.way = way;
    this.pace.to(pace, seconds * this.sampleRate);
  }

  render(left: Float32Array, right: Float32Array, from: number, to: number): void {
    const pace = Math.abs(this.pace.skip(to - from));
    if (pace < 1e-3 && this.bump < 1e-3) return;
    const fade = Math.exp(-1 / (0.022 * this.sampleRate));
    this.swish.tune(950 + 700 * pace, 0.9);
    for (let i = from; i < to; i++) {
      this.bump *= fade;
      const white = this.random.noise();
      const v = this.swish.step(white) * pace * pace * 0.05 + this.knock.step(this.bump * (0.25 + 0.5 * white)) * 0.5;
      left[i]! += v;
      right[i]! += v * 0.8;
    }
  }
}
