import type { VoiceSpec } from '../sim/car-spec';
import { Orchestra, type Score } from './orchestra';

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new (options: { processorOptions: { voice: VoiceSpec } }) => AudioWorkletProcessor): void;

/** What the game tells the sound thread: a moment to play, now or at a time, or another car to sound like. */
export type Message = { voice: VoiceSpec } | { score: Score; at?: number };

/** Runs the orchestra on the thread that the browser keeps for sound. */
class Player extends AudioWorkletProcessor {
  private readonly orchestra: Orchestra;
  private readonly later: { score: Score; at: number }[] = [];

  constructor({ processorOptions: { voice } }: { processorOptions: { voice: VoiceSpec } }) {
    super();
    this.orchestra = new Orchestra(voice, sampleRate);
    this.port.onmessage = ({ data }: MessageEvent<Message>) => {
      if ('voice' in data) this.orchestra.change(data.voice);
      else if (data.at === undefined) this.orchestra.set(data.score);
      else this.later.push({ score: data.score, at: data.at });
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    while (this.later.length > 0 && this.later[0]!.at <= currentTime) this.orchestra.set(this.later.shift()!.score);
    const channels = outputs.flat();
    this.orchestra.render(channels, channels[0]!.length);
    return true;
  }
}

registerProcessor('orchestra', Player);
