import { blendQuat, lerp } from '../core/math';
import type { Breakables, Place, Prop } from './breakables';

/** Where one thing was from when on. Null while it stood where it belongs. */
interface Track {
  times: number[];
  places: (Place | null)[];
}

/** Two looks at something that moves are never farther apart than this, in seconds. */
const MOVING = 0.15;

/** Films what becomes of chairs, signs and lamp posts, so that a replay shows them standing until the car arrives. */
export class PropFilm {
  private readonly tracks = new Map<Prop, Track>();
  /** When it last looked. */
  private last: number | null = null;

  constructor(private readonly things: Breakables) {}

  /** Forgets everything. */
  start(): void {
    this.tracks.clear();
    this.last = null;
  }

  /** Looks at everything once. `time` only ever grows, unless it is rewound. */
  record(time: number): void {
    const { tracks, things, last } = this;
    for (const prop of things.loose) {
      const { position: p, orientation: q } = prop.body!;
      let track = tracks.get(prop);
      if (!track) {
        // It stood until now, unless it lay there when the film began.
        tracks.set(prop, (track = last === null ? { times: [], places: [] } : { times: [last], places: [null] }));
      }
      const before = track.places.at(-1)?.position;
      if (before && before.x === p.x && before.y === p.y && before.z === p.z) continue;
      track.times.push(time);
      track.places.push({ position: { ...p }, orientation: { ...q } });
    }
    for (const [prop, { times, places }] of tracks) {
      if (prop.body || places.at(-1) === null) continue;
      times.push(time);
      places.push(null);
    }
    this.last = time;
  }

  /** What happened after this moment never did. */
  rewind(time: number): void {
    for (const [prop, { times, places }] of this.tracks) {
      while (times.length > 0 && times.at(-1)! > time) {
        times.pop();
        places.pop();
      }
      if (times.length === 0) this.tracks.delete(prop);
    }
    if (this.last !== null) this.last = Math.min(this.last, time);
  }

  /** The film begins at this moment now. */
  trim(time: number): void {
    for (const [prop, { times, places }] of this.tracks) {
      while (times.length > 1 && times[1]! <= time) {
        times.shift();
        places.shift();
      }
      if (times.length === 1 && places[0] === null) this.tracks.delete(prop);
    }
  }

  /** Where everything was that ever moved in this film. */
  at(time: number): Map<Prop, Place | null> {
    const out = new Map<Prop, Place | null>();
    for (const [prop, { times, places }] of this.tracks) {
      let i = times.length - 1;
      while (i > 0 && times[i]! > time) i--;
      const [a, b] = [places[i]!, places[i + 1]];
      const gap = (times[i + 1] ?? Infinity) - times[i]!;
      if (!a || !b || gap > MOVING) {
        out.set(prop, a);
        continue;
      }
      const t = Math.min(Math.max((time - times[i]!) / gap, 0), 1);
      const [p, q] = [a.position, b.position];
      out.set(prop, { position: { x: lerp(p.x, q.x, t), y: lerp(p.y, q.y, t), z: lerp(p.z, q.z, t) }, orientation: blendQuat({ x: 0, y: 0, z: 0, w: 1 }, a.orientation, b.orientation, t) });
    }
    return out;
  }
}
