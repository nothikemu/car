import type { VoiceSpec } from '../sim/car-spec';
import { Glide, Random, Ring, Smooth } from './dsp';

/** What an engine is doing at one moment, as far as it can be heard. */
export interface EngineMoment {
  rpm: number;
  /** How hard the cylinders burn, 0 to 1. */
  load: number;
  /** How far the throttle is open, 0 to 1. */
  throttle: number;
  /** In bar above the air outside. */
  boost: number;
  /** Speed of the turbo, 0 to 1, and how hard it lets go of air. */
  turbo: number;
  blowOff: number;
  /** Turns per second of the axle, and the torque through the gears, -1 to 1. */
  axle: number;
  strain: number;
  running: boolean;
  cranking: boolean;
  /** Fuel is cut at the rev limit, or because the driver lifted. */
  limited: boolean;
  lifted: boolean;
  /** Between two gears. */
  shifting: boolean;
  reverse: boolean;
  /** Strength of a knock in the driveline, 0 to 1. */
  clunk: number;
}

export const silence = (): EngineMoment => ({ rpm: 0, load: 0, throttle: 0, boost: 0, turbo: 0, blowOff: 0, axle: 0, strain: 0, running: false, cranking: false, limited: false, lifted: false, shifting: false, reverse: false, clunk: 0 });

/** Where the parts of an engine's sound go. All of them are added to what is there. */
export interface EngineOut {
  /** What the exhausts send into their pipes, for the left and the right ear. */
  left: Float32Array;
  right: Float32Array;
  /** Intake, valves, turbo and gears. */
  front: Float32Array;
  /** What shakes the body: only heard inside. */
  low: Float32Array;
}

const TABLE = 512;
/** Teeth of the final drive and of the gear on the engine's shaft. What they sing depends on it. */
const RING_TEETH = 37;
const SHAFT_TEETH = 29;
/** Seconds between two knocks of the driveline. */
const REST = 0.6;
/** The rev limiter cuts in and out this often, in 1/s. */
const LIMITER = 17;
/** So many samples of full flow make one puff. */
const PUFF = 70;
/** Most puffs on their way through the manifold of one side. */
const WAITING = 256;

/** For every point of the cycle, how much gas all cylinders of a side push at once. */
function lobes(fires: readonly number[], from: number, long: number): Float32Array {
  const out = new Float32Array(TABLE + 1);
  for (let i = 0; i <= TABLE; i++) {
    for (const at of fires) {
      const past = (((i / TABLE) * 720 - at - from) % 720 + 1440) % 720;
      if (past < long) out[i]! += Math.sin((Math.PI * past) / long) ** 2;
    }
  }
  const mean = out.reduce((a, b) => a + b, 0) / out.length;
  return out.map((v) => v - mean);
}

const read = (table: Float32Array, turn: number) => {
  const at = turn * TABLE;
  const i = Math.floor(at);
  return table[i]! + (table[Math.min(i + 1, TABLE)]! - table[i]!) * (at - i);
};

/** One exhaust with the cylinders on it. */
class Side {
  /** Points of the cycle, 0 to 1, at which a cylinder of this side opens, and what is special about each. */
  readonly at: Float64Array;
  readonly delay: Float32Array;
  readonly strength: Float32Array;
  readonly push: Float32Array;
  readonly waiting = new Float32Array(WAITING);
  next = 0;
  blow1 = 0;
  blow2 = 0;
  bang = 0;
  spark = 0;
  readonly hiss: Ring;

  constructor(fires: readonly number[], uneven: number, sampleRate: number, random: Random) {
    const sorted = [...fires].sort((a, b) => a - b);
    this.at = Float64Array.from(sorted, (a) => a / 720);
    // The farther a cylinder sits from where the pipes meet, the later its puff gets there.
    this.delay = Float32Array.from(sorted, (_, i) => ((uneven * i) / Math.max(sorted.length - 1, 1) / 560) * sampleRate);
    this.strength = Float32Array.from(sorted, () => 1 + random.around() * 0.08);
    this.push = lobes(sorted, 40, 215);
    this.hiss = new Ring(sampleRate, 1900, 0.55);
  }
}

/**
 * An engine, one cylinder at a time. Each opens its exhaust valve once in two turns and lets go a puff: sharp and strong
 * under load, hardly any when it only coasts. What this gives still has to go through the exhaust, see `exhaustImpulse`.
 */
export class EngineVoice {
  private readonly random: Random;
  private readonly sides: Side[];
  private readonly intake: Float32Array;
  private readonly rpm = new Glide(0);
  private readonly load = new Glide(0);
  private readonly throttle = new Glide(0);
  private readonly boost = new Glide(0);
  private readonly turbo = new Glide(0);
  private readonly blowOff = new Glide(0);
  private readonly axle = new Glide(0);
  private readonly strain = new Glide(0);
  private now: EngineMoment = silence();

  /** Where in the two turns of its cycle the engine is, 0 to 1. */
  private turn = 0;
  private limiter = 0;
  /** Fuel left in the exhaust after lifting, and where the next sample of the manifold is. */
  private left = 0;
  private slot = 0;
  private tick = 0;
  private knock = 0;
  private quiet = 0;
  private strained = 0;
  private readonly phase = { ring: 0, shaft: 0, whistle: 0, twin: 0, starter: 0, clunk: 0 };
  private readonly boxLow: Ring;
  private readonly boxHigh: Ring;
  private readonly draft: Ring;
  private readonly valves: Ring;
  private readonly rush: Ring;
  private readonly vent: Ring;
  private readonly metal: Ring;
  private readonly body: Ring;
  private readonly wobble: Smooth;

  constructor(
    private readonly spec: VoiceSpec,
    private readonly sampleRate: number,
    seed = 1,
  ) {
    this.random = new Random(seed);
    this.sides = spec.fires.map((fires) => new Side(fires, spec.uneven, sampleRate, this.random));
    this.intake = lobes(spec.fires.flat(), 380, 230);
    this.turn = this.random.next();
    for (const side of this.sides) side.next = Math.max(side.at.findIndex((a) => a > this.turn), 0);
    this.boxLow = new Ring(sampleRate, 165, 2.2);
    this.boxHigh = new Ring(sampleRate, 430, 2.6);
    this.draft = new Ring(sampleRate, 1500, 0.6);
    this.valves = new Ring(sampleRate, 3600, 1.1);
    this.rush = new Ring(sampleRate, 5200, 1.6);
    this.vent = new Ring(sampleRate, 2400, 0.9);
    this.metal = new Ring(sampleRate, 820, 9);
    this.body = new Ring(sampleRate, 88, 0.9);
    this.wobble = new Smooth(sampleRate, 7);
  }

  /** What the engine does from now on. It gets there within `seconds`. */
  set(moment: EngineMoment, seconds: number): void {
    const n = seconds * this.sampleRate;
    const { spec, now } = this;
    for (const name of ['rpm', 'load', 'throttle', 'boost', 'turbo', 'blowOff', 'axle', 'strain'] as const) this[name].to(moment[name], n);
    // Fuel that nobody asked for anymore burns in the exhaust.
    if (moment.lifted && !now.lifted && moment.rpm > 2600) this.left = Math.max(this.left, spec.pops * Math.min(now.load * 1.4, 1) * Math.min((moment.rpm - 2200) / 2600, 1));
    if (moment.shifting && !now.shifting && now.load > 0.55) this.left = Math.max(this.left, spec.pops * 0.9 * now.load);
    // Heard when the load on the gears turns around, not each time they rattle.
    this.quiet -= seconds;
    if (moment.clunk > 0.3 && this.quiet <= 0 && (Math.abs(moment.strain - this.strained) > 0.2 || now.shifting)) [this.knock, this.quiet, this.strained] = [moment.clunk, REST, moment.strain];
    this.now = { ...moment };
  }

  /** Adds the next samples, from `from` up to `to`, to every part of `out`. */
  render(out: EngineOut, from: number, to: number): void {
    const { spec, sides, random, sampleRate, now, phase } = this;
    const { running, cranking } = now;
    const block = to - from;
    // These change slowly enough to be looked at once per block.
    const throttle = this.throttle.skip(block);
    const boost = this.boost.skip(block);
    const turbo = this.turbo.skip(block);
    const blowOff = this.blowOff.skip(block);
    const strain = Math.abs(this.strain.skip(block));
    if (!running && !cranking && this.rpm.value < 1 && now.rpm < 1) {
      this.rpm.skip(block);
      this.load.skip(block);
      this.axle.skip(block);
      this.left = 0;
      return this.gearsOnly(out, from, to, strain);
    }

    const rpmNow = Math.max(this.rpm.value, 40);
    const speed = rpmNow / 7000;
    // A puff takes a moment for the gas to rush out, and the valve needs some of the turn to open.
    const rise = (0.46 - 0.18 * spec.edge * (0.4 + 0.6 * this.load.value)) / 1000 + (5.5 - 2 * spec.edge) / (6 * rpmNow);
    const k = 1 - Math.exp(-1 / (rise * sampleRate));
    const kBang = 1 - Math.exp(-1 / (0.00016 * sampleRate));
    const bangFade = Math.exp(-1 / (0.0045 * sampleRate));
    const tickFade = Math.exp(-1 / (0.0009 * sampleRate));
    const leftFade = Math.exp(-block / (0.75 * sampleRate));
    const cycle = 1 / (120 * sampleRate);
    const air = throttle ** 0.7 * Math.min(speed, 1.3) * (1 + 0.5 * Math.max(boost, 0));
    const whistle = spec.whistle * turbo ** 2.4 * (0.35 + 0.65 * Math.min(Math.max(boost, 0), 1.2)) * 0.05;
    const whistleAt = (520 + 2350 * turbo) / sampleRate;
    this.rush.tune(3000 + 4200 * turbo, 1.6);
    this.vent.tune(900 + 2700 * blowOff, 0.9);
    const gears = spec.gears * (now.reverse ? 3.2 : 1) * (0.25 + 0.75 * strain);
    const idleRough = Math.max(1 - (rpmNow - 700) / 1600, 0);

    for (let i = from; i < to; i++) {
      const rpm = this.rpm.step();
      const load = this.load.step();
      this.turn += rpm * cycle;
      this.limiter += LIMITER / sampleRate;
      if (this.limiter >= 1) this.limiter -= 1;
      const fired = running && !now.lifted && !now.shifting && !(now.limited && this.limiter < 0.5);
      const burn = fired ? 0.2 + 0.8 * load : 0.06;

      let thump = 0;
      for (let p = 0; p < sides.length; p++) {
        const side = sides[p]!;
        while (side.next < side.at.length && side.at[side.next]! <= this.turn) {
          const c = side.next++;
          const rough = 0.045 + 0.13 * idleRough;
          const strong = burn * side.strength[c]! * (1 + random.around() * rough);
          const late = side.delay[c]! + (1.5 + idleRough * random.around() * 1.2) * 0.4;
          const at = Math.floor(late);
          const share = late - at;
          side.waiting[(this.slot + at) & (WAITING - 1)]! += strong * (1 - share);
          side.waiting[(this.slot + at + 1) & (WAITING - 1)]! += strong * share;
          thump += strong;
          this.tick = 1;
          if (!fired && this.left > 0.02 && random.next() < this.left * 0.34) {
            const loud = this.left * (0.35 + 1.5 * random.next() ** 2);
            side.spark += loud;
            side.bang = Math.max(side.bang, loud);
          }
        }
        const puff = side.waiting[this.slot]!;
        side.waiting[this.slot] = 0;
        side.blow1 += (puff * PUFF - side.blow1) * k;
        side.blow2 += (side.blow1 - side.blow2) * k;
        const flow = side.blow2;
        const push = read(side.push, this.turn >= 1 ? this.turn - 1 : this.turn) * (0.05 + 0.2 * load) * (0.25 + speed);
        side.bang *= bangFade;
        const spark = side.spark * kBang;
        side.spark -= spark;
        const white = random.noise();
        const hiss = side.hiss.step(white * (flow * 0.3 + 0.03 * load) * Math.min(speed + 0.15, 1.2));
        const sample = flow * 0.5 + push + hiss + spark * 9 + white * side.bang * 0.9;
        // Each ear hears both ends of the exhaust, the nearer one better.
        const near = sides.length === 1 ? 0.5 : p === 0 ? 0.74 : 0.26;
        out.left[i]! += sample * near;
        out.right[i]! += sample * (1 - near);
      }
      this.slot = (this.slot + 1) & (WAITING - 1);
      if (this.turn >= 1) {
        this.turn -= 1;
        for (const side of sides) side.next = 0;
      }

      const white = random.noise();
      const draw = read(this.intake, this.turn) * air;
      const gulp = draw + white * air * 0.3 * (1 + draw);
      let front = spec.intake * (this.boxLow.step(gulp) * 1.3 + this.boxHigh.step(gulp) * 0.7 + this.draft.step(white * air) * 0.22);

      this.tick *= tickFade;
      front += spec.valves * this.valves.step(white * this.tick) * (0.035 + 0.075 * speed);

      const axle = this.axle.step();
      front += this.sing(axle, rpm, gears);

      if (spec.whistle > 0) {
        const shake = 1 + this.wobble.step(white) * 0.16;
        phase.whistle += whistleAt * shake;
        phase.twin += whistleAt * 1.017 * shake;
        front += (Math.sin(2 * Math.PI * phase.whistle) + 0.8 * Math.sin(2 * Math.PI * phase.twin)) * whistle + this.rush.step(white) * whistle * 2.2;
      }
      if (blowOff > 0.004) front += this.vent.step(random.noise()) * spec.vent * blowOff ** 0.7 * 0.85;
      if (cranking) {
        phase.starter += (rpm * 3.1) / sampleRate;
        const squeeze = 0.55 + 0.45 * Math.cos(2 * Math.PI * this.turn * sides.length * sides[0]!.at.length);
        const s = phase.starter % 1;
        front += (s * 2 - 1 + Math.sin(2 * Math.PI * phase.starter * 2.01)) * 0.11 * squeeze;
      }
      front += this.clunks(white);
      out.front[i]! += front;

      this.body.step(thump * 14 + white * 0.02 * load);
      out.low[i]! += this.body.low;
    }
    this.left *= leftFade;
    if (phase.whistle > 1e4) phase.whistle = phase.twin = phase.starter = 0;
  }

  /** Teeth that meet: the axle's and the gearbox's. */
  private sing(axle: number, rpm: number, loud: number): number {
    const { phase, sampleRate } = this;
    const [ring, shaft] = [Math.abs(axle) * RING_TEETH, this.now.strain === 0 ? 0 : (rpm / 60) * SHAFT_TEETH];
    phase.ring += ring / sampleRate;
    phase.shaft += shaft / sampleRate;
    if (phase.ring > 1e4) phase.ring -= 1e4;
    if (phase.shaft > 1e4) phase.shaft -= 1e4;
    const w = 2 * Math.PI;
    return loud * (Math.sin(w * phase.ring) * Math.min(ring / 900, 1) * 0.02 + Math.sin(w * phase.shaft) * Math.min(shaft / 2500, 1) * 0.011);
  }

  /** A knock in the driveline: a dull thump with some metal in it. */
  private clunks(white: number): number {
    if (this.knock < 0.004) return 0;
    this.knock *= Math.exp(-1 / (0.03 * this.sampleRate));
    this.phase.clunk += 96 / this.sampleRate;
    return this.knock * (Math.sin(2 * Math.PI * this.phase.clunk) * 0.2 + this.metal.step(white) * 0.3);
  }

  /** An engine that is off still has wheels turning its gears. */
  private gearsOnly(out: EngineOut, from: number, to: number, strain: number): void {
    const loud = this.spec.gears * (0.25 + 0.75 * strain);
    for (let i = from; i < to; i++) out.front[i]! += this.sing(this.axle.value, 0, loud) + this.clunks(this.random.noise());
  }
}
