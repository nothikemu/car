import { onAir, type OnAir, type Station } from './radio';

/** The next song is fetched this long before it starts, in seconds. */
const EARLY = 25;
/** Seconds in which one song gives way to another. */
const FADE = 0.12;
/** A song with less than this left is not worth starting. */
const SHORT = 1;

type Load = (song: string) => Promise<AudioBuffer>;

/** Keeps the songs that are needed now or soon, and lets go of all others: each one takes 60 MB once it is unpacked. */
class Shelf {
  private readonly songs = new Map<string, AudioBuffer | 'coming' | 'missing'>();

  constructor(private readonly load: Load) {}

  need(ids: ReadonlySet<string>): void {
    for (const id of this.songs.keys()) if (!ids.has(id)) this.songs.delete(id);
    for (const id of ids) {
      if (this.songs.has(id)) continue;
      this.songs.set(id, 'coming');
      this.load(id).then(
        (buffer) => this.songs.has(id) && this.songs.set(id, buffer),
        // No music, then. The game goes on without it.
        () => this.songs.has(id) && this.songs.set(id, 'missing'),
      );
    }
  }

  get(id: string): AudioBuffer | null {
    const song = this.songs.get(id);
    return typeof song === 'object' ? song : null;
  }
}

/** One loudspeaker: the car's radio, or the stage. */
class Speaker {
  private source: AudioBufferSourceNode | null = null;
  private level: GainNode | null = null;
  song = '';

  constructor(
    private readonly context: BaseAudioContext,
    private readonly out: AudioNode,
  ) {}

  play(song: string, buffer: AudioBuffer, at: number): void {
    this.stop();
    const { context } = this;
    const now = context.currentTime;
    this.song = song;
    this.level = context.createGain();
    this.level.gain.setValueAtTime(0, now);
    this.level.gain.linearRampToValueAtTime(1, now + FADE);
    this.level.connect(this.out);
    this.source = context.createBufferSource();
    this.source.buffer = buffer;
    this.source.connect(this.level);
    this.source.start(now, at);
  }

  stop(): void {
    const { source, level } = this;
    if (!source || !level) return;
    const now = this.context.currentTime;
    level.gain.cancelScheduledValues(now);
    level.gain.setTargetAtTime(0, now, FADE / 3);
    source.stop(now + FADE * 2);
    this.source = this.level = null;
    this.song = '';
  }
}

/** The radio in the car and the music on the stage. Both follow one clock, so that a station sounds the same everywhere. */
export class Music {
  private readonly shelf: Shelf;
  private readonly car: Speaker;
  private readonly stage: Speaker;
  /** What is on, and whether it can be heard already. */
  radio: OnAir | null = null;
  live: OnAir | null = null;

  constructor(
    private readonly context: BaseAudioContext,
    car: AudioNode,
    stage: AudioNode,
    load: Load,
  ) {
    this.shelf = new Shelf(load);
    this.car = new Speaker(context, car);
    this.stage = new Speaker(context, stage);
  }

  /** `station` is what the radio is tuned to, and `stage` what plays there if somebody is near enough to hear it. */
  update(station: Station | null, stage: Station | null): void {
    const time = this.context.currentTime;
    const wanted = new Set<string>();
    const look = (one: Station | null): OnAir | null => {
      if (!one) return null;
      const now = onAir(one, time);
      wanted.add(now.song.id);
      if (now.song.long - now.at < EARLY) wanted.add(now.next.id);
      return now;
    };
    [this.radio, this.live] = [look(station), look(stage)];
    this.shelf.need(wanted);
    for (const [speaker, now] of [[this.car, this.radio], [this.stage, this.live]] as const) {
      if (!now) speaker.stop();
      else if (speaker.song !== now.song.id) {
        const buffer = this.shelf.get(now.song.id);
        if (buffer && buffer.duration - now.at > SHORT) speaker.play(now.song.id, buffer, now.at);
        else if (speaker.song) speaker.stop();
      }
    }
  }
}
