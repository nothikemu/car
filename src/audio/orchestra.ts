import type { VoiceSpec } from '../sim/car-spec';
import { Glide, Random, Ring, Smooth } from './dsp';
import { EngineVoice, type EngineMoment, type EngineOut } from './engine-voice';
import { PlaceVoice, type PlaceMoment } from './place-voice';
import { HitVoice, RoadVoice, type RoadMoment } from './road-voice';
import { ThunderVoice, WiperVoice } from './storm-voice';

/** Another car that can be heard. */
export interface OtherMoment {
  /** Tells the cars apart, so that each keeps its voice. */
  id: number;
  voice: VoiceSpec;
  engine: EngineMoment;
  /** Loudness at each ear, and how much the way there or a wall in between swallows of the high notes, 0 to 1. */
  left: number;
  right: number;
  dull: number;
  /** Speed of its tires in m/s. */
  roll: number;
  /** The driver leans on the horn. */
  horn: boolean;
}

/** Everything that sounds at one moment. */
export interface Score {
  /** The time until the next one is expected. */
  seconds: number;
  engine: EngineMoment;
  road: RoadMoment;
  place: PlaceMoment;
  /** Strength of a new hit, 0 for none, and how hard the body scrapes along something. */
  hit: number;
  scrape: number;
  /** Meters to a bolt whose thunder arrives now, 0 for none, and how fast the wipers run, from -1 to 1. */
  thunder: number;
  wipers: number;
  others: OtherMoment[];
}

/** What comes out, by where it has to go. Each has two channels but the third and fourth, which have one. */
export const PARTS = ['pipes', 'front', 'low', 'road', 'wind', 'place', 'hits', 'otherPipes', 'otherRest'] as const;
export type Part = (typeof PARTS)[number];
export const CHANNELS: Record<Part, 1 | 2> = { pipes: 2, front: 1, low: 1, road: 2, wind: 2, place: 2, hits: 2, otherPipes: 2, otherRest: 2 };
/** Channels of all parts, one after another. */
export const LAYOUT = PARTS.flatMap((part) => Array.from({ length: CHANNELS[part] }, () => part));

const BLOCK = 128;
const scratch = (): EngineOut => ({ left: new Float32Array(BLOCK), right: new Float32Array(BLOCK), front: new Float32Array(BLOCK), low: new Float32Array(BLOCK) });

/** One of the other cars: its engine, its tires and, now and then, its horn. */
class OtherVoice {
  readonly engine: EngineVoice;
  private readonly left = new Glide(0);
  private readonly right = new Glide(0);
  private readonly roll = new Glide(0);
  private readonly mouth: [Smooth, Smooth];
  private readonly tread: Ring;
  private readonly random: Random;
  private horn = 0;
  private blows = false;
  private tone = 0;
  /** Still wanted by the last score. */
  wanted = true;

  constructor(
    readonly voice: VoiceSpec,
    private readonly sampleRate: number,
    id: number,
  ) {
    this.engine = new EngineVoice(voice, sampleRate, id + 40);
    this.random = new Random(id + 90);
    this.mouth = [new Smooth(sampleRate, 9000), new Smooth(sampleRate, 9000)];
    this.tread = new Ring(sampleRate, 950, 0.65);
  }

  set({ engine, left, right, dull, roll, horn }: OtherMoment, seconds: number): void {
    const n = seconds * this.sampleRate;
    this.engine.set(engine, seconds);
    this.left.to(left, n);
    this.right.to(right, n);
    this.roll.to(roll, n);
    this.blows = horn;
    for (const filter of this.mouth) filter.tune(9000 * (1 - dull) ** 2 + 350);
    this.wanted = true;
  }

  fade(seconds: number): void {
    this.left.to(0, seconds * this.sampleRate);
    this.right.to(0, seconds * this.sampleRate);
    this.wanted = false;
  }

  get silent(): boolean {
    return !this.wanted && this.left.value < 1e-5 && this.right.value < 1e-5;
  }

  render(work: EngineOut, pipes: Float32Array[], rest: Float32Array[], from: number, to: number): void {
    const n = to - from;
    for (const part of [work.left, work.right, work.front, work.low]) part.fill(0);
    this.engine.render(work, 0, n);
    const roll = this.roll.skip(n);
    const tires = 0.16 * Math.min(roll / 30, 2) ** 1.6;
    for (let i = 0; i < n; i++) {
      const [l, r] = [this.left.step(), this.right.step()];
      const pipe = this.mouth[0].step(work.left[i]! + work.right[i]!);
      this.horn += ((this.blows ? 1 : 0) - this.horn) * 0.0009;
      let other = work.front[i]! * 0.6 + this.tread.step(this.random.noise()) * tires;
      if (this.horn > 0.002) {
        this.tone += 1 / this.sampleRate;
        const w = 2 * Math.PI * this.tone;
        other += this.horn * 0.16 * (Math.tanh(2.4 * Math.sin(w * 421)) + Math.tanh(2.4 * Math.sin(w * 512)));
      }
      const near = this.mouth[1].step(other);
      pipes[0]![from + i]! += pipe * l;
      pipes[1]![from + i]! += pipe * r;
      rest[0]![from + i]! += near * l;
      rest[1]![from + i]! += near * r;
    }
    if (this.tone > 1000) this.tone = 0;
  }
}

/** Plays every voice of the game, part by part. Knows nothing about speakers or browsers. */
export class Orchestra {
  private engine: EngineVoice;
  private readonly road: RoadVoice;
  private readonly place: PlaceVoice;
  private readonly hits: HitVoice;
  private readonly thunder: ThunderVoice;
  private readonly wipers: WiperVoice;
  private readonly others = new Map<number, OtherVoice>();
  private readonly work = scratch();

  constructor(
    voice: VoiceSpec,
    private readonly sampleRate: number,
  ) {
    this.engine = new EngineVoice(voice, sampleRate);
    this.road = new RoadVoice(sampleRate);
    this.place = new PlaceVoice(sampleRate);
    this.hits = new HitVoice(sampleRate);
    this.thunder = new ThunderVoice(sampleRate);
    this.wipers = new WiperVoice(sampleRate);
  }

  /** The player sits in another car now. */
  change(voice: VoiceSpec): void {
    this.engine = new EngineVoice(voice, this.sampleRate);
  }

  set({ seconds, engine, road, place, hit, scrape, thunder, wipers, others }: Score): void {
    this.engine.set(engine, seconds);
    this.road.set(road, seconds);
    this.place.set(place, Math.max(seconds, 0.3));
    if (hit > 0) this.hits.hit(hit);
    this.hits.slide(scrape, seconds);
    if (thunder > 0) this.thunder.strike(thunder);
    this.wipers.set(wipers, seconds);
    const here = new Set(others.map(({ id }) => id));
    for (const [id, voice] of this.others) if (!here.has(id) && voice.wanted) voice.fade(0.15);
    for (const other of others) {
      let voice = this.others.get(other.id);
      if (!voice || JSON.stringify(voice.voice) !== JSON.stringify(other.voice)) this.others.set(other.id, (voice = new OtherVoice(other.voice, this.sampleRate, other.id)));
      voice.set(other, seconds);
    }
  }

  /** Adds `length` samples to the channels in `out`, which are in the order of `LAYOUT`. */
  render(out: readonly Float32Array[], length: number): void {
    const [pipeL, pipeR, front, low, roadL, roadR, windL, windR, placeL, placeR, hitL, hitR, otherL, otherR, restL, restR] = out as Float32Array[];
    const mine: EngineOut = { left: pipeL!, right: pipeR!, front: front!, low: low! };
    for (let from = 0; from < length; from += BLOCK) {
      const to = Math.min(from + BLOCK, length);
      this.engine.render(mine, from, to);
      this.road.render(roadL!, roadR!, windL!, windR!, from, to);
      this.place.render(placeL!, placeR!, from, to);
      this.hits.render(hitL!, hitR!, from, to);
      this.thunder.render(hitL!, hitR!, from, to);
      this.wipers.render(hitL!, hitR!, from, to);
      for (const [id, voice] of this.others) {
        if (voice.silent) this.others.delete(id);
        else voice.render(this.work, [otherL!, otherR!], [restL!, restR!], from, to);
      }
    }
  }
}
