import { clamp, wrapAngle, type Vec3 } from '../core/math';
import type { CarSpec, VoiceSpec } from '../sim/car-spec';
import type { VehicleState } from '../sim/vehicle-state';
import { silence, type EngineMoment } from './engine-voice';
import { momentOf } from './moment';
import type { OtherMoment } from './orchestra';

const SOUND = 340;
/** So many others can be heard at once, and none from farther away than this, in meters. */
const VOICES = 7;
const EARSHOT = 260;
/** Someone who has to brake like this for a car this close leans on the horn, for so many seconds, and not again for a while. */
const ANGRY = 0.75;
const CLOSE = 22;
const HONKS = 0.9;
const CALM_AGAIN = 7;
/** Speeds in m/s at which an everyday car takes the next gear. */
const GEARS = [0, 5.5, 11, 17, 24, 33, 60];

/** The one who listens. */
export interface Ear {
  position: Vec3;
  /** Which way it faces, and how fast it moves. */
  heading: number;
  vx: number;
  vz: number;
}

/** A car that may be heard. Race cars have a state, everyday cars only a speed. */
export interface Source {
  readonly position: Vec3;
  vx: number;
  vz: number;
  voice: VoiceSpec;
  state?: VehicleState;
  spec?: CarSpec;
  /** How hard it speeds up, in m/s², and brakes, 0 to 1. */
  accel?: number;
  brake?: number;
}

/** Works out what the cars around the player sound like from where the listener is. */
export class Neighbors {
  private readonly ids = new WeakMap<object, number>();
  private readonly moods = new WeakMap<object, { horn: number; calm: number }>();
  private readonly engines = new Map<number, EngineMoment>();
  private count = 0;

  /** `cars` pairs each source with the object that stands for the car, which must stay the same from one time to the next. */
  listen(ear: Ear, cars: readonly { key: object; source: Source }[], dt: number): OtherMoment[] {
    const near = cars
      .map(({ key, source }) => ({ key, source, far: Math.hypot(source.position.x - ear.position.x, source.position.y - ear.position.y, source.position.z - ear.position.z) }))
      .filter(({ far }) => far < EARSHOT)
      .sort((a, b) => a.far - b.far)
      .slice(0, VOICES);
    return near.map(({ key, source, far }) => {
      let id = this.ids.get(key);
      if (id === undefined) this.ids.set(key, (id = ++this.count));
      let engine = this.engines.get(id);
      if (!engine) this.engines.set(id, (engine = silence()));
      if (source.state && source.spec) momentOf(source.state, source.spec, engine);
      else everyday(Math.hypot(source.vx, source.vz), source.accel ?? 0, engine);

      const [dx, dz] = [source.position.x - ear.position.x, source.position.z - ear.position.z];
      // Pitch rises while the distance shrinks, and falls once it grows.
      const apart = ((source.vx - ear.vx) * dx + (source.vz - ear.vz) * dz) / Math.max(far, 1);
      const doppler = clamp(SOUND / (SOUND + apart), 0.65, 1.6);
      engine.rpm *= doppler;
      engine.axle *= doppler;

      const angle = wrapAngle(ear.heading - Math.atan2(-dx, -dz));
      const side = Math.sin(angle) * clamp(far / 3, 0, 1) * 0.85;
      const loud = 1 / (1 + (far / 6) ** 1.5) * (1 - clamp((far - EARSHOT * 0.7) / (EARSHOT * 0.3), 0, 1));
      return {
        id, voice: source.voice, engine,
        left: loud * Math.sqrt((1 - side) / 2), right: loud * Math.sqrt((1 + side) / 2),
        dull: clamp(far / 220, 0, 0.8) + (Math.cos(angle) < 0 ? 0.1 : 0),
        roll: Math.hypot(source.vx, source.vz) * doppler,
        horn: this.honks(key, source, far, dt),
      };
    });
  }

  private honks(key: object, { brake = 0, state }: Source, far: number, dt: number): boolean {
    if (state) return false;
    let mood = this.moods.get(key);
    if (!mood) this.moods.set(key, (mood = { horn: 0, calm: 0 }));
    mood.horn -= dt;
    mood.calm -= dt;
    if (brake > ANGRY && far < CLOSE && mood.calm <= 0) [mood.horn, mood.calm] = [HONKS, CALM_AGAIN];
    return mood.horn > 0;
  }
}

/** An engine for a car that has none, guessed from how it moves. */
function everyday(speed: number, accel: number, out: EngineMoment): void {
  let gear = 0;
  while (gear < GEARS.length - 2 && speed > GEARS[gear + 1]!) gear++;
  const [from, to] = [GEARS[gear]!, GEARS[gear + 1]!];
  out.running = true;
  out.rpm = gear === 0 ? 850 + (speed / to) * 1500 : 1450 + ((speed - from) / (to - from)) * 1100;
  out.load = clamp(0.12 + speed / 120 + accel * 0.28, 0.05, 1);
  out.throttle = out.load * 0.6;
  out.axle = speed / 2;
  out.strain = clamp(accel / 3, -0.5, 1) || 0.1;
}
