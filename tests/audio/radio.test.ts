import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { seenFrom, stageFrom } from '../../src/audio/gathering';
import { Music } from '../../src/audio/music';
import { after, onAir, STATIONS, type Station } from '../../src/audio/radio';

const folder = resolve(import.meta.dirname, '../../public');
const songs = STATIONS.flatMap((station) => station.songs);

/** Seconds of an MP3, from the number of frames that the encoder wrote into its first one. */
function lengthOf(file: string): number {
  const bytes = readFileSync(file);
  const at = Math.max(bytes.indexOf('Xing'), bytes.indexOf('Info'));
  expect(at).toBeGreaterThan(0);
  return (bytes.readUInt32BE(at + 8) * 1152) / 44_100;
}

describe('the stations', () => {
  test.each(songs)('$name is there, and as long as the stations think', ({ id, long }) => {
    const real = lengthOf(`${folder}/music/${id}.mp3`);
    expect(long).toBeLessThanOrEqual(real);
    expect(long).toBeGreaterThan(real - 0.4);
  });

  test('the crowd has its sounds, and talks longer than its loop', () => {
    for (const name of ['cheer', 'firework']) expect(existsSync(`${folder}/sounds/${name}.mp3`)).toBe(true);
    expect(lengthOf(`${folder}/sounds/crowd.mp3`)).toBeGreaterThan(24.5);
  });

  test('one song follows another, around and around', () => {
    const station = STATIONS[0]!;
    const [first, second] = station.songs as [Station['songs'][0], Station['songs'][0]];
    expect(onAir(station, 0)).toMatchObject({ song: first, at: 0, next: second });
    expect(onAir(station, first.long + 5)).toMatchObject({ song: second, next: first });
    expect(onAir(station, first.long + 5).at).toBeCloseTo(5);
    expect(onAir(station, first.long + second.long + 7).song).toBe(first);
    expect(onAir(station, first.long + second.long + 7).at).toBeCloseTo(7);
  });

  test('the dial goes through all stations and off, in both directions', () => {
    const seen = ['vesper'];
    for (let i = 0; i < STATIONS.length + 1; i++) seen.push(after(seen.at(-1)!));
    expect(seen).toEqual(['vesper', 'undertow', 'night', 'coast', 'off', 'vesper']);
    expect(after('vesper', -1)).toBe('off');
  });
});

/** As much of an AudioContext as the radio needs. */
class Context {
  currentTime = 0;
  started: { song: string; at: number; when: number; stopped: boolean }[] = [];
  createGain = () => ({ connect: (to: unknown) => to, gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} } });
  createBufferSource = () => {
    const one = { song: '', at: 0, when: 0, stopped: false };
    return {
      buffer: null as { name: string } | null,
      connect: (to: unknown) => to,
      start(this: { buffer: { name: string } }, when: number, at: number) {
        Object.assign(one, { song: this.buffer.name, at, when });
        context.started.push(one);
      },
      stop: () => void (one.stopped = true),
    };
  };
}
let context: Context;
let asked: string[];
let music: Music;
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  context = new Context();
  asked = [];
  const load = async (name: string) => {
    asked.push(name);
    if (name === 'mile-marker') throw new Error('gone');
    return { name, duration: songs.find(({ id }) => id === name)!.long + 0.1 } as unknown as AudioBuffer;
  };
  music = new Music(context as unknown as BaseAudioContext, {} as AudioNode, {} as AudioNode, load);
});

describe('Music', () => {
  const [vesper, undertow, night] = STATIONS as [Station, Station, Station];

  test('a song that arrives late joins where the station is by now', async () => {
    music.update(vesper, null);
    expect(context.started).toEqual([]);
    await settle();
    context.currentTime = 3;
    music.update(vesper, null);
    expect(context.started).toEqual([{ song: 'salt-and-gold', at: 3, when: 3, stopped: false }]);
    music.update(vesper, null);
    expect(context.started).toHaveLength(1);
  });

  test('the next song is fetched early and starts on time', async () => {
    music.update(vesper, null);
    await settle();
    music.update(vesper, null);
    context.currentTime = vesper.songs[0]!.long - 10;
    music.update(vesper, null);
    await settle();
    expect(asked).toEqual(['salt-and-gold', 'open-water']);
    context.currentTime = vesper.songs[0]!.long + 0.01;
    music.update(vesper, null);
    expect(context.started[0]!.stopped).toBe(true);
    expect(context.started[1]!.song).toBe('open-water');
    expect(context.started[1]!.at).toBeLessThan(0.02);
  });

  test('the radio and the stage play the same song at the same moment', async () => {
    music.update(vesper, null);
    await settle();
    context.currentTime = 2;
    music.update(vesper, null);
    context.currentTime = 40;
    music.update(vesper, vesper);
    expect(asked).toEqual(['salt-and-gold']);
    expect(context.started.map(({ at, when }) => at - when)).toEqual([0, 0]);
  });

  test('turning the dial stops one station, and turning it off all of them', async () => {
    music.update(undertow, null);
    await settle();
    music.update(undertow, null);
    music.update(vesper, null);
    expect(context.started[0]!.stopped).toBe(true);
    await settle();
    music.update(vesper, null);
    music.update(null, null);
    expect(context.started.map(({ stopped }) => stopped)).toEqual([true, true]);
  });

  test('a song that cannot be had leaves silence, and is not asked for again and again', async () => {
    for (let i = 0; i < 5; i++) {
      music.update(night, null);
      await settle();
    }
    expect(asked).toEqual(['mile-marker']);
    expect(context.started).toEqual([]);
  });
});

describe('the stage from afar', () => {
  // It stands at the origin and points along -z.
  const stage = { x: 0, z: 0, heading: 0 };
  const from = (x: number, z: number) => stageFrom(stage, { x, z, heading: 0 });

  test('gets quieter and duller with every step away from it, and ends', () => {
    const steps = [20, 60, 150, 400, 900].map((d) => from(0, -d));
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]!.loud).toBeLessThan(steps[i - 1]!.loud);
      expect(steps[i]!.hertz).toBeLessThan(steps[i - 1]!.hertz);
    }
    expect(steps[0]!.loud).toBeGreaterThan(0.5);
    expect(from(0, -1200).loud).toBe(0);
  });

  test('is louder before it than behind it', () => {
    expect(from(0, 50).loud).toBeLessThan(from(0, -50).loud * 0.5);
  });

  test('is on the left when it is on the left', () => {
    // A car at heading 0 looks along -z, so its left is -x.
    expect(seenFrom({ x: 40, z: 0, heading: 0 }, 0, 0).pan).toBeLessThan(-0.5);
    expect(seenFrom({ x: 40, z: 0, heading: Math.PI }, 0, 0).pan).toBeGreaterThan(0.5);
    expect(Math.abs(seenFrom({ x: 0, z: 40, heading: 0 }, 0, 0).pan)).toBeLessThan(0.01);
  });
});
