import { clamp } from '../core/math';
import type { Stuff } from '../world/breakables';

/** Somebody who listens: where, and which way they look. */
export interface Here {
  x: number;
  z: number;
  /** As of a car: 0 looks along -z, and it grows to the left. */
  heading: number;
}

/** A crowd as one ear hears it: how many people count, and the middle of them. */
export interface Murmur {
  loud: number;
  x: number;
  z: number;
}

/** A stage and the way its loudspeakers point, as a heading. */
export interface StageSpot {
  x: number;
  z: number;
  heading: number;
}

/** How far the stage reaches, in meters. Beyond that nobody has to play its music. */
export const REACH = 1100;
const SOUND = 343;
/** What things made of something sound like when they are hit. */
const SOUNDS_OF: Record<Stuff, string> = { wood: 'clatter', steel: 'clang', cloth: 'flop' };
/** People shout when a car comes by this fast, in m/s, and this close, and then not again for so many seconds. */
const EXCITING = 17;
const CLOSE = 0.16;
const BREATH = 11;

/** Where something is between the ears, -1 to 1, and how far away. */
export function seenFrom(here: Here, x: number, z: number): { away: number; pan: number } {
  const [dx, dz] = [x - here.x, z - here.z];
  const away = Math.hypot(dx, dz);
  const right = dx * Math.cos(here.heading) - dz * Math.sin(here.heading);
  return { away, pan: clamp(right / Math.max(away, 12), -1, 1) * 0.85 };
}

/** How loud a stage is from somewhere, 0 to 1, and the highest pitch that gets there. */
export function stageFrom(stage: StageSpot, here: Here): { loud: number; hertz: number; pan: number } {
  const { away, pan } = seenFrom(here, stage.x, stage.z);
  // Loudspeakers point at the crowd. Behind the stage only the basses are left.
  const before = away < 1 ? 1 : ((here.x - stage.x) * -Math.sin(stage.heading) + (here.z - stage.z) * -Math.cos(stage.heading)) / away;
  const facing = 0.5 + 0.5 * before;
  const loud = (0.3 + 0.7 * facing) / (1 + (away / 30) ** 1.35);
  return { loud: loud * clamp((REACH - away) / 200, 0, 1), hertz: (1500 + 14_500 * facing) / (1 + (away / 130) ** 1.2), pan };
}

/** What is heard of the festival and of the people beside the road. */
export class Gathering {
  /** The stage's music goes in here. */
  readonly stage: GainNode;
  private readonly stageTone: BiquadFilterNode;
  private readonly stagePan: StereoPannerNode;
  private readonly crowd: GainNode;
  private readonly crowdTone: BiquadFilterNode;
  private readonly crowdPan: StereoPannerNode;
  private readonly sounds = new Map<string, AudioBuffer>();
  private wait = 0;
  private murmur: Murmur = { loud: 0, x: 0, z: 0 };
  private here: Here = { x: 0, z: 0, heading: 0 };
  private inside = false;
  /** How much the stage drowns everything out, 0 to 1. */
  drowns = 0;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly out: AudioNode,
    load: (name: string) => Promise<AudioBuffer>,
  ) {
    const chain = (): [GainNode, BiquadFilterNode, StereoPannerNode] => {
      const [level, tone, pan] = [context.createGain(), context.createBiquadFilter(), context.createStereoPanner()];
      level.gain.value = 0;
      tone.type = 'lowpass';
      tone.Q.value = 0.5;
      level.connect(tone).connect(pan).connect(out);
      return [level, tone, pan];
    };
    [this.stage, this.stageTone, this.stagePan] = chain();
    [this.crowd, this.crowdTone, this.crowdPan] = chain();
    for (const name of ['crowd', 'cheer', 'firework', ...Object.values(SOUNDS_OF)]) {
      load(name).then(
        (buffer) => {
          this.sounds.set(name, buffer);
          if (name === 'crowd') this.talk(buffer);
        },
        () => {},
      );
    }
  }

  /** People talk without end. The file is a second longer than its loop. */
  private talk(buffer: AudioBuffer): void {
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0.4;
    source.loopEnd = 0.4 + 24;
    source.connect(this.crowd);
    source.start();
  }

  private turn(param: AudioParam, value: number, seconds = 0.12): void {
    param.setTargetAtTime(value, this.context.currentTime, seconds);
  }

  /** `speed` is the player's, in m/s, and `inside` whether they hear all this through closed windows. */
  update(dt: number, here: Here, inside: boolean, speed: number, stage: StageSpot | null, murmur: Murmur): void {
    Object.assign(this, { here, inside, murmur });
    const through = inside ? 0.5 : 1;
    const music = stage ? stageFrom(stage, here) : { loud: 0, hertz: 1000, pan: 0 };
    this.turn(this.stage.gain, music.loud * through * 1.15);
    this.turn(this.stageTone.frequency, Math.min(music.hertz, inside ? 850 : 20_000));
    this.turn(this.stagePan.pan, music.pan);
    this.drowns = clamp(music.loud * 3.2 - 0.12, 0, 1);

    const people = seenFrom(here, murmur.x, murmur.z);
    this.turn(this.crowd.gain, Math.min(murmur.loud, 1) * through * 0.75);
    this.turn(this.crowdTone.frequency, Math.min(14_000 / (1 + people.away / 60), inside ? 900 : 20_000));
    this.turn(this.crowdPan.pan, people.pan);
    this.wait -= dt;
    if (speed > EXCITING && murmur.loud > CLOSE && this.wait < 0) this.cheer(0.45 + Math.min((speed - EXCITING) / 60, 0.4));
  }

  /** Everybody near shouts and claps. */
  cheer(loud = 0.8): void {
    const { murmur, here } = this;
    if (murmur.loud < 0.02) return;
    this.wait = BREATH;
    const { pan } = seenFrom(here, murmur.x, murmur.z);
    this.once('cheer', Math.min(murmur.loud * 1.6, 1) * loud, pan, 12_000, 0, 0.94 + Math.random() * 0.12);
  }

  /** A shell of the fireworks bursts somewhere. The bang takes its time. */
  bang(x: number, y: number, z: number): void {
    const { away, pan } = seenFrom(this.here, x, z);
    const far = Math.hypot(away, y);
    this.once('firework', Math.min(70 / far, 1) * 0.8, pan, 16_000 / (1 + far / 250), far / SOUND, 0.9 + Math.random() * 0.25);
  }

  /** Something falls over, or hits the ground again. */
  knock(x: number, z: number, stuff: Stuff, hard: number): void {
    const { away, pan } = seenFrom(this.here, x, z);
    // A dozen chairs at once are not a dozen times as loud.
    const now = this.context.currentTime;
    const crowded = Math.exp(-(now - this.knocked) / 0.05);
    this.knocked = now;
    this.once(SOUNDS_OF[stuff], hard ** 1.3 * Math.min(9 / (9 + away), 1) * 0.8 * (1 - 0.7 * crowded), pan, 16_000 / (1 + away / 60), away / SOUND, 0.82 + Math.random() * 0.4);
  }
  private knocked = -1;

  private once(name: string, loud: number, pan: number, hertz: number, wait: number, pace: number): void {
    const buffer = this.sounds.get(name);
    if (!buffer || loud < 0.004) return;
    const { context } = this;
    const [source, level, tone, place] = [context.createBufferSource(), context.createGain(), context.createBiquadFilter(), context.createStereoPanner()];
    source.buffer = buffer;
    source.playbackRate.value = pace;
    level.gain.value = loud * (this.inside ? 0.5 : 1);
    tone.type = 'lowpass';
    tone.frequency.value = Math.min(hertz, this.inside ? 1000 : 20_000);
    place.pan.value = pan;
    source.connect(level).connect(tone).connect(place).connect(this.out);
    source.start(context.currentTime + wait);
  }
}
