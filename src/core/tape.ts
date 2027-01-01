/**
 * Things that never change while driving, that work themselves out anew, or that belong to someone else on the tape. It
 * leaves them alone.
 */
const SKIPPED = new Set(['car', 'ground', 'spec', 'springs', 'surface', 'land', 'near', 'curve', 'shape', 'network', 'route', 'line', 'point', 'me', 'field', 'temper', 'able', 'pilot', 'runners', 'racers', 'standIn', 'drive']);

/** Something that knows by itself how to remember a moment. */
export interface Track {
  save(): unknown;
  load(saved: unknown): void;
}

/** Every number, switch and word that an object keeps, however deep inside. Found once, then read and written quickly. */
class Slots implements Track {
  private readonly owners: Record<string, unknown>[] = [];
  private readonly keys: string[] = [];

  constructor(root: object) {
    const seen = new Set<object>();
    const walk = (thing: Record<string, unknown>) => {
      if (seen.has(thing)) return;
      seen.add(thing);
      if (ArrayBuffer.isView(thing)) return;
      for (const key of Object.keys(thing)) {
        if (SKIPPED.has(key)) continue;
        const value = thing[key];
        if (value === null || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
          const own = Object.getOwnPropertyDescriptor(thing, key)!;
          if (!own.writable) continue;
          this.owners.push(thing);
          this.keys.push(key);
        } else if (typeof value === 'object') walk(value as Record<string, unknown>);
      }
    };
    walk(root as Record<string, unknown>);
  }

  save(): unknown[] {
    return this.owners.map((owner, i) => owner[this.keys[i]!]);
  }

  load(values: unknown): void {
    (values as readonly unknown[]).forEach((value, i) => void (this.owners[i]![this.keys[i]!] = value));
  }
}

/**
 * Remembers the last seconds of some objects, and puts them back exactly as they were. It finds what there is to remember
 * by looking at the objects themselves, so nothing can be forgotten when they change.
 */
export class Tape {
  private readonly tracks: Track[];
  private readonly frames: { time: number; values: unknown[] }[] = [];
  private time = 0;
  private since = Infinity;

  constructor(
    roots: readonly (object | Track)[],
    /** Seconds between two memories, and how many seconds back they reach. */
    private readonly every = 0.1,
    private readonly reach = 20,
  ) {
    this.tracks = roots.map((root) => ('save' in root && 'load' in root ? root : new Slots(root)));
  }

  /** How far back one can go, in seconds. */
  get length(): number {
    return this.frames.length ? this.time - this.frames[0]!.time : 0;
  }

  /** Call as time goes by. */
  record(dt: number): void {
    this.time += dt;
    this.since += dt;
    if (this.since < this.every) return;
    this.since = 0;
    this.frames.push({ time: this.time, values: this.tracks.map((track) => track.save()) });
    while (this.frames.length > 2 && this.time - this.frames[0]!.time > this.reach) this.frames.shift();
  }

  /** Goes back by some seconds and forgets what came after. Returns whether there was anything left to go back to. */
  rewind(seconds: number): boolean {
    // Sums of many small times are never quite round.
    const target = this.time - seconds + 1e-6;
    while (this.frames.length > 1 && this.frames.at(-1)!.time > target) this.frames.pop();
    const frame = this.frames.at(-1);
    if (!frame) return false;
    this.time = frame.time;
    this.since = 0;
    this.tracks.forEach((track, i) => track.load(frame.values[i]));
    return this.frames.length > 1;
  }

  clear(): void {
    this.frames.length = 0;
    this.time = 0;
    this.since = Infinity;
  }
}
