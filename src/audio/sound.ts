import { headingOf } from '../core/math';
import { Horn } from './horn';
import { Gathering, REACH, seenFrom, type Murmur, type StageSpot } from './gathering';
import { Music } from './music';
import { STAGE, stationOf, type OnAir } from './radio';
import type { CarSpec, VoiceSpec } from '../sim/car-spec';
import type { VehicleState } from '../sim/vehicle-state';
import type { Land } from '../world/island/land';
import type { Knock } from '../world/breakables';
import type { Bolt } from '../world/weather';
import { silence } from './engine-voice';
import { Mixer, type Volumes } from './mixer';
import { momentOf, roadOf } from './moment';
import { Neighbors, type Ear, type Source } from './neighbors';
import { CHANNELS, LAYOUT, Orchestra, PARTS, type Part, type Score } from './orchestra';
import { nowhere } from './place-voice';
import { standing } from './road-voice';
import { playSignal, type Signal } from './signals';
import { Surroundings, type Echoes } from './surroundings';
import type { Message } from './worklet';
import workletUrl from './worklet.ts?worker&url';

/** What the player's ears need to know about one frame. */
export interface Hearing {
  state: VehicleState;
  spec: CarSpec;
  /** The ground under each wheel. */
  under: readonly string[];
  inside: boolean;
  /** From 0 to 1. */
  night: number;
  rain: number;
  wet: number;
  /** In m/s. */
  wind: number;
  /** The last lightning, and how fast the wipers run, from -1 to 1. */
  bolt?: Readonly<Bolt>;
  wipers?: number;
  others: readonly { key: object; source: Source }[];
  /** Whoever listens from beside the road. Then the player's car is one of the others. */
  from?: Ear;
  /** How fast time goes by: in slow motion everything sounds lower. */
  pace?: number;
  /** The festival's stage, and the people around. */
  stage?: StageSpot;
  murmur?: Murmur;
  /** Whether the player is on the horn. */
  horn?: boolean;
  /** How present the world is: 1 while driving, less while time runs backward, 0 behind a menu. */
  present: number;
}

/** How fast sound travels, in m/s. */
const SOUND = 343;
/** Behind the car, where the outside view is taken from, in meters. */
const BEHIND = 5.5;
/** A new knock is louder than what is left of the last one by this much. */
const NEW_HIT = 0.05;
/** Samples per block where the browser has no thread for sound. */
const PLAIN_BLOCK = 2048;

/** Where the parts of the orchestra come out, whether it plays on its own thread or not. */
async function orchestraFor(context: BaseAudioContext, voice: VoiceSpec): Promise<{ tap: (part: Part) => AudioNode; tell: (message: Message) => void }> {
  try {
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, 'orchestra', { numberOfInputs: 0, numberOfOutputs: PARTS.length, outputChannelCount: PARTS.map((part) => CHANNELS[part]), processorOptions: { voice } });
    const tap = (part: Part) => {
      const out = context.createGain();
      node.connect(out, PARTS.indexOf(part));
      return out;
    };
    return { tap, tell: (message) => node.port.postMessage(message) };
  } catch (error) {
    // Some browsers and pages do not allow it. The same code then runs between the frames.
    console.warn('Sound runs on the main thread:', error);
    const orchestra = new Orchestra(voice, context.sampleRate);
    const node = context.createScriptProcessor(PLAIN_BLOCK, 0, LAYOUT.length);
    node.onaudioprocess = ({ outputBuffer }) => {
      const channels = LAYOUT.map((_, i) => outputBuffer.getChannelData(i));
      for (const channel of channels) channel.fill(0);
      orchestra.render(channels, PLAIN_BLOCK);
    };
    const split = context.createChannelSplitter(LAYOUT.length);
    node.connect(split);
    const tap = (part: Part) => {
      const first = LAYOUT.indexOf(part);
      const merge = context.createChannelMerger(2);
      split.connect(merge, first, 0);
      split.connect(merge, first + CHANNELS[part] - 1, 1);
      return merge;
    };
    return { tap, tell: (message) => ('voice' in message ? orchestra.change(message.voice) : orchestra.set(message.score)) };
  }
}

/** Turns what happens in the game into what is played. Works the same for the speakers and for a recording. */
export class Listener {
  private readonly surroundings: Surroundings;
  private readonly neighbors = new Neighbors();
  private readonly engine = silence();
  private readonly road = standing();
  private readonly place = nowhere();
  readonly echoes: Echoes = { street: 0, woods: 0, rock: 0 };
  private hit = 0;
  /** Lightning that was seen, but not heard yet. */
  private readonly coming: { left: number; away: number }[] = [];
  private seen = 0;

  constructor(land: Land) {
    this.surroundings = new Surroundings(land);
  }

  /** Meters to the bolt whose thunder gets here now, or 0. */
  private thunder(dt: number, bolt: Readonly<Bolt> | undefined): number {
    const { coming } = this;
    if (bolt && bolt.seed !== this.seen && bolt.age < 1) {
      this.seen = bolt.seed;
      coming.push({ left: bolt.away / SOUND - bolt.age, away: bolt.away });
    }
    for (const one of coming) one.left -= dt;
    const here = coming.findIndex(({ left }) => left <= 0);
    return here < 0 ? 0 : coming.splice(here, 1)[0]!.away;
  }

  hear(dt: number, { state, spec, under, inside, night, rain, wet, wind, bolt, wipers = 0, others, from, pace = 1 }: Hearing): Score {
    const position = from?.position ?? state.position;
    const heading = from?.heading ?? headingOf(state.orientation);
    const { place, echoes } = this;
    this.surroundings.at(position.x, position.y, position.z, heading, place, echoes);
    place.night = night;
    place.rain = rain;
    place.wind = Math.min(0.12 + wind / 22, 1);
    place.roof = inside ? 1 : 0;

    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const behind = inside ? 0 : BEHIND;
    const ear: Ear = from ?? {
      position: { x: position.x + sin * behind, y: position.y + 1.2, z: position.z + cos * behind },
      heading,
      vx: -sin * state.speed + cos * state.sideways,
      vz: -cos * state.speed - sin * state.sideways,
    };
    const struck = state.hit > this.hit + NEW_HIT ? state.hit : 0;
    this.hit = state.hit;
    const rest = (spec.massKg * 9.81) / 4;
    const engine = from ? Object.assign(this.engine, silence()) : momentOf(state, spec, this.engine);
    const road = from ? Object.assign(this.road, standing(), { wind }) : roadOf(state, under, rest, wet, wind, this.road);
    const neighbors = this.neighbors.listen(ear, others, dt);
    for (const one of [engine, ...neighbors.map((other) => other.engine)]) [one.rpm, one.axle] = [one.rpm * pace, one.axle * pace];
    return {
      seconds: Math.min(Math.max(dt, 0.008), 0.12),
      engine,
      road,
      place,
      hit: from ? struck * 0.3 : struck,
      scrape: from ? 0 : state.rub,
      thunder: this.thunder(dt, bolt),
      // From outside nobody hears them.
      wipers: inside ? wipers : 0,
      others: neighbors,
    };
  }
}

/** The game's sound. Silent until `wake` is called from something the player did, as browsers want it. */
export class Sound {
  private context: AudioContext | null = null;
  private mixer: Mixer | null = null;
  private tell: ((message: Message) => void) | null = null;
  private readonly listener: Listener;
  private volumes: Volumes = { all: 1, engine: 1, around: 1, music: 1 };
  private music: Music | null = null;
  private gathering: Gathering | null = null;
  private station = 'off';
  private horn: Horn | null = null;
  private failed = false;

  constructor(
    land: Land,
    private voice: VoiceSpec,
  ) {
    this.listener = new Listener(land);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.context?.suspend();
      else void this.context?.resume();
    });
  }

  /** Whether anything can be heard. */
  get playing(): boolean {
    return this.mixer !== null && this.context?.state === 'running';
  }

  wake(): void {
    if (this.context) {
      if (this.context.state === 'suspended' && !document.hidden) void this.context.resume();
      return;
    }
    if (this.failed || !('AudioContext' in window)) return;
    try {
      this.context = new AudioContext({ latencyHint: 'interactive' });
      void this.build(this.context);
    } catch (error) {
      this.failed = true;
      console.warn('No sound:', error);
    }
  }

  private async build(context: AudioContext): Promise<void> {
    const { tap, tell } = await orchestraFor(context, this.voice);
    const mixer = new Mixer(context, tap, this.voice);
    mixer.set(this.volumes);
    const fetched = (folder: string) => async (name: string) => {
      const answer = await fetch(`${import.meta.env.BASE_URL}${folder}/${name}.mp3`);
      if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
      return context.decodeAudioData(await answer.arrayBuffer());
    };
    this.gathering = new Gathering(context, mixer.around, fetched('sounds'));
    this.horn = new Horn(context, mixer.around);
    this.music = new Music(context, mixer.radio, this.gathering.stage, fetched('music'));
    [this.mixer, this.tell] = [mixer, tell];
  }

  /** The player sits in another car. */
  change(voice: VoiceSpec): void {
    this.voice = voice;
    this.tell?.({ voice });
    this.mixer?.fit(voice);
  }

  set(volumes: Volumes): void {
    this.volumes = { ...volumes };
    this.mixer?.set(volumes);
  }

  /** Turns the radio to a station, or off. */
  tune(station: string): void {
    this.station = station;
  }

  /** What the radio plays. */
  get radio(): OnAir | null {
    return this.music?.radio ?? null;
  }

  /** Beats since the song on the stage began, as they arrive at the ears, or null if nothing plays there. */
  get beat(): number | null {
    const live = this.music?.live;
    return live && this.playing ? ((live.at - ((this.context as { outputLatency?: number }).outputLatency ?? 0)) * live.song.bpm) / 60 : null;
  }

  /** The people around have seen something worth a shout. */
  cheer(): void {
    this.gathering?.cheer();
  }

  /** Something was knocked over. */
  knock({ x, z, stuff, hard }: Knock): void {
    if (this.playing) this.gathering?.knock(x, z, stuff, hard);
  }

  bang(x: number, y: number, z: number): void {
    if (this.playing) this.gathering?.bang(x, y, z);
  }

  update(dt: number, hearing: Hearing): void {
    const { mixer, tell, music, gathering } = this;
    if (!mixer || !tell || dt <= 0) return;
    mixer.attend(hearing.present);
    this.horn?.press((hearing.horn ?? false) && hearing.present === 1, hearing.spec.massKg, hearing.inside);
    const { state, from, stage, murmur = { loud: 0, x: 0, z: 0 } } = hearing;
    const at = from?.position ?? state.position;
    const here = { x: at.x, z: at.z, heading: from?.heading ?? headingOf(state.orientation) };
    music?.update(stationOf(this.station), stage && seenFrom(here, stage.x, stage.z).away < REACH ? STAGE : null);
    if (hearing.present === 0) return;
    gathering?.update(dt, here, hearing.inside, Math.abs(state.speed), stage ?? null, murmur);
    mixer.drown(gathering?.drowns ?? 0);
    const score = this.listener.hear(dt, hearing);
    mixer.sit(hearing.inside);
    mixer.surround(this.listener.echoes);
    tell({ score });
  }

  signal(name: Signal): void {
    if (this.mixer) playSignal(this.mixer.context, this.mixer.signals, name);
  }
}

/** Plays a list of moments into memory, faster than life, to measure it. */
export async function record(voice: VoiceSpec, scores: readonly { at: number; score: Score }[], seconds: number, inside: boolean, echoes: Echoes, volumes: Volumes): Promise<AudioBuffer> {
  const context = new OfflineAudioContext(2, Math.ceil(seconds * 48_000), 48_000);
  const { tap, tell } = await orchestraFor(context, voice);
  const mixer = new Mixer(context, tap, voice);
  mixer.set(volumes);
  mixer.attend(1);
  mixer.sit(inside);
  mixer.surround(echoes);
  for (const { at, score } of scores) tell({ score, at });
  // The thread for sound has to get all of that before it starts.
  await new Promise((resolve) => setTimeout(resolve, 300));
  return context.startRendering();
}
