import type { VoiceSpec } from '../sim/car-spec';
import { ANSWERS, echoImpulse } from './echo';
import { PARTS, type Part } from './orchestra';
import { exhaustImpulse } from './pipe';
import type { Echoes } from './surroundings';

/** How loud a part is, and the highest pitch that gets through to the listener. */
type Setting = readonly [gain: number, hertz: number];

const OPEN = 18_000;
/** From behind the car, and with the doors closed. */
const MIX: Record<'outside' | 'inside', Record<Part, Setting>> = {
  outside: {
    pipes: [0.6, OPEN], front: [0.32, 12_000], low: [0, 400], road: [0.55, OPEN], wind: [0.16, 6000], place: [0.6, OPEN], hits: [0.7, OPEN], otherPipes: [1.7, OPEN], otherRest: [1.4, OPEN],
  },
  inside: {
    pipes: [0.6, 520], front: [0.42, 3400], low: [0.85, 260], road: [0.5, 800], wind: [0.2, 1500], place: [0.14, 1500], hits: [0.6, 2600], otherPipes: [0.95, 700], otherRest: [0.6, 1100],
  },
};
/** Parts of the player's own engine. */
const OWN: readonly Part[] = ['pipes', 'front', 'low'];
/** What walls and trees throw back. */
const ECHOING: readonly Part[] = ['pipes', 'hits', 'otherPipes'];
/** Seconds in which one balance turns into another. */
const TURNS = 0.07;
/** The exhaust of all other cars. */
const PLAIN_PIPE = [{ long: 1.6, wide: 0.05 }, { long: 0.35, wide: 0.12, soft: 0.3 }, { long: 0.9, wide: 0.05 }];

export interface Volumes {
  /** From 0 to 1. */
  all: number;
  engine: number;
  around: number;
  music: number;
}

/** Brings the parts of the orchestra together the way the listener hears them. */
export class Mixer {
  private readonly parts = {} as Record<Part, { level: GainNode; filter: BiquadFilterNode }>;
  private readonly pipes: ConvolverNode;
  private readonly echoes: Record<keyof Echoes, GainNode>;
  private readonly engine: GainNode;
  private readonly echoed: Record<'engine' | 'around', GainNode>;
  /** Everything in the world but the player's engine goes in here. */
  readonly around: GainNode;
  private readonly world: GainNode;
  private readonly veil: BiquadFilterNode;
  private readonly all: GainNode;
  /** For sounds that do not belong to the world. */
  readonly signals: GainNode;
  /** The radio goes in here. It belongs to the player, not to the world. */
  readonly radio: GainNode;
  private readonly music: GainNode;
  private readonly blanket: BiquadFilterNode;
  private present = 1;
  private drowned = 0;
  private inside: boolean | null = null;

  /** `tap` gives the node that carries a part. */
  constructor(
    readonly context: BaseAudioContext,
    tap: (part: Part) => AudioNode,
    voice: VoiceSpec,
  ) {
    const gain = (value: number, to: AudioNode) => {
      const node = context.createGain();
      node.gain.value = value;
      node.connect(to);
      return node;
    };
    // Quiet things come up and loud ones down, as ears do it, and nothing ever overloads the speakers.
    const limiter = context.createDynamicsCompressor();
    Object.entries({ threshold: -2.5, knee: 1, ratio: 20, attack: 0.001, release: 0.09 }).forEach(([name, value]) => (limiter[name as 'ratio'].value = value));
    limiter.connect(context.destination);
    this.all = gain(1, limiter);
    const ears = context.createDynamicsCompressor();
    Object.entries({ threshold: -22, knee: 14, ratio: 1.9, attack: 0.006, release: 0.35 }).forEach(([name, value]) => (ears[name as 'ratio'].value = value));
    ears.connect(this.all);
    this.signals = gain(0.5, this.all);
    this.music = gain(0, this.all);
    this.blanket = context.createBiquadFilter();
    this.blanket.type = 'lowpass';
    this.blanket.frequency.value = OPEN;
    this.blanket.connect(this.music);
    this.radio = gain(1, this.blanket);
    this.veil = context.createBiquadFilter();
    this.veil.type = 'lowpass';
    this.veil.frequency.value = OPEN;
    this.veil.connect(ears);
    this.world = gain(0, this.veil);
    this.engine = gain(1, this.world);
    this.around = gain(1, this.world);

    this.pipes = context.createConvolver();
    this.pipes.normalize = false;
    const plain = context.createConvolver();
    plain.normalize = false;
    plain.buffer = this.buffer([exhaustImpulse(PLAIN_PIPE, context.sampleRate, 0.12, 0.4)]);
    this.fit(voice);

    const send = context.createGain();
    // An echo is as loud as the player wants what it echoes.
    this.echoed = { engine: gain(1, send), around: gain(1, send) };
    for (const part of PARTS) {
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.5;
      const whose = OWN.includes(part) ? 'engine' : 'around';
      const level = gain(0, this[whose]);
      filter.connect(level);
      const source = tap(part);
      if (part === 'pipes') source.connect(this.pipes).connect(filter);
      else if (part === 'otherPipes') source.connect(plain).connect(filter);
      else source.connect(filter);
      if (ECHOING.includes(part)) level.connect(this.echoed[whose]);
      this.parts[part] = { level, filter };
    }
    this.echoes = Object.fromEntries(
      (Object.keys(ANSWERS) as (keyof Echoes)[]).map((name, i) => {
        const room = context.createConvolver();
        room.normalize = false;
        room.buffer = this.buffer([echoImpulse(ANSWERS[name], context.sampleRate, i * 2 + 1), echoImpulse(ANSWERS[name], context.sampleRate, i * 2 + 2)]);
        const level = gain(0, this.world);
        send.connect(room).connect(level);
        return [name, level];
      }),
    ) as Record<keyof Echoes, GainNode>;
    this.sit(false);
  }

  private buffer(channels: Float32Array<ArrayBuffer>[]): AudioBuffer {
    const out = this.context.createBuffer(channels.length, channels[0]!.length, this.context.sampleRate);
    channels.forEach((data, i) => out.copyToChannel(data, i));
    return out;
  }

  /** Puts the exhaust of another car on. */
  fit({ pipe, edge, loud = 1 }: VoiceSpec): void {
    // One side is a little longer than the other, as in any real car.
    this.pipes.buffer = this.buffer([1, 1.022].map((stretch) => exhaustImpulse(pipe.map((section) => ({ ...section, long: section.long * stretch })), this.context.sampleRate, 0.16, edge).map((v) => v * loud)));
  }

  private turn(param: AudioParam, value: number, seconds = TURNS): void {
    param.setTargetAtTime(value, this.context.currentTime, seconds);
  }

  /** Moves the listener into the car or out of it. */
  sit(inside: boolean): void {
    if (inside === this.inside) return;
    this.inside = inside;
    for (const part of PARTS) {
      const [level, hertz] = MIX[inside ? 'inside' : 'outside'][part];
      this.turn(this.parts[part].level.gain, level);
      this.turn(this.parts[part].filter.frequency, hertz);
    }
  }

  surround({ street, woods, rock }: Echoes): void {
    const share = this.inside ? 0.25 : 1;
    this.turn(this.echoes.street.gain, street * 0.34 * share, 0.3);
    this.turn(this.echoes.woods.gain, woods * 0.2 * share, 0.3);
    this.turn(this.echoes.rock.gain, rock * 0.3 * share, 0.3);
  }

  /** How present the world is: 1 as it is, 0 not at all, and in between as if through a wall. */
  attend(share: number): void {
    this.present = share;
    this.balance();
    this.turn(this.world.gain, share, 0.05);
    this.turn(this.veil.frequency, share < 0.9 ? 900 : OPEN, 0.05);
  }

  /** How much of the radio a loud stage nearby drowns out, 0 to 1. */
  drown(share: number): void {
    this.drowned = share;
    this.balance();
  }

  /** Behind a menu the radio plays on in the next room. */
  private balance(): void {
    this.turn(this.radio.gain, (this.present === 0 ? 0.45 : 1) * (1 - 0.85 * this.drowned), 0.25);
    this.turn(this.blanket.frequency, this.present === 0 ? 1100 : OPEN, 0.12);
  }

  set({ all, engine, around, music }: Volumes): void {
    this.turn(this.music.gain, music ** 2 * 0.62);
    this.turn(this.all.gain, all ** 2 * 2.4);
    for (const one of [this.engine, this.echoed.engine]) this.turn(one.gain, engine ** 2);
    for (const one of [this.around, this.echoed.around]) this.turn(one.gain, around ** 2);
  }
}
