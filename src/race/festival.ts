import type { Drive } from '../core/drive';
import { rivalsFor } from '../garage/rivals';
import { headingOf, wrapAngle } from '../core/math';
import { archLegs, createArch, crossingAt, drawBanner, RaceView } from '../render/race-view';
import type { Stranger } from '../render/fleet-view';
import type { GameScene } from '../render/scene';
import type { RaceHud } from '../ui/race-hud';
import type { Sky } from '../world/weather';
import type { Career } from './career';
import { RACES, type RaceSpec } from './events';
import { dress } from './liveries';
import { Race, startLine, type Level } from './race';
import { Route } from './route';

/** Slow and close enough to an arch to be asked whether to race, in meters and m/s. */
const NEAR = 26;
const SLOW = 16;
/** Seconds between the finish and the results. */
const SAVOR = 2.2;
/** Seconds against the traffic before anyone says so. */
const WRONG = 1.4;

/** A place in the world where a race begins. */
export interface Venue {
  spec: RaceSpec;
  x: number;
  z: number;
  heading: number;
  /** From the middle of the road to the ends of its flat strip. */
  left: number;
  right: number;
  /** Meters from the start to the finish of one round. */
  length: number;
  /** The way of the race on the map. */
  path: Path2D;
}

/** Everything about races: the arches where they begin, the one that is on, and what comes of it. */
export class Festival {
  readonly venues: Venue[];
  race: Race | null = null;
  /** The race that begins right here, for a player who stops at its arch. */
  offer: RaceSpec | null = null;
  /** The others in the race that is on, as the picture needs them. */
  rivals: readonly Stranger[] = [];
  private view: RaceView | null = null;
  private sinceFinish = 0;
  private wrongWay = 0;
  private booked = false;
  private readonly solid: (x: number, z: number, radius: number, out: Parameters<Drive['land']['obstacles']>[3]) => void;

  constructor(
    private readonly drive: Drive,
    private readonly scene: GameScene,
    private readonly hud: RaceHud,
    private readonly career: Career,
    private readonly choices: () => { level: Level; line: boolean },
  ) {
    const { land } = drive;
    const legs = [] as ReturnType<typeof archLegs>;
    this.venues = RACES.map((spec) => {
      const route = new Route(land, spec.route);
      const at = startLine(route, spec);
      const crossing = crossingAt(route, at);
      scene.addToWorld(...createArch(land, crossing, drawBanner(spec.name), scene.night));
      legs.push(...archLegs(crossing));
      const path = new Path2D();
      for (let s = at; s <= route.length; s += 12) {
        const p = route.path.pointAt(s);
        path.lineTo(p.x, p.z);
      }
      if (route.closed) path.closePath();
      return { spec, ...crossing, length: route.length - at, path };
    });
    this.solid = (x, z, radius, out) => {
      for (const leg of [...legs, ...(this.view?.solid ?? [])]) if (leg.kind === 'post' && Math.hypot(leg.x - x, leg.z - z) < radius + leg.radius) out.push(leg);
    };
    land.solid.push(this.solid);
  }

  /** Whether a race is on and the player still drives in it. */
  get racing(): boolean {
    return this.race !== null && !this.race.runners[0]!.finished;
  }

  /** The time of day and the weather the race wants, or null when it does not mind. */
  get hour(): number | null {
    return this.race?.spec.hour ?? null;
  }

  get sky(): Sky | null {
    return this.race?.spec.sky ?? null;
  }

  /** The way of the race on the map, while one is on. */
  get path(): Path2D | null {
    return this.race ? (this.venues.find((v) => v.spec === this.race!.spec)?.path ?? null) : null;
  }

  start(id: string): void {
    this.leave();
    const { drive, scene } = this;
    const { level } = this.choices();
    const spec = RACES.find((r) => r.id === id)!;
    const field = rivalsFor(drive.vehicle.car, spec.gravel);
    const race = new Race(drive, spec, field.map((rival) => rival.spec), level);
    this.race = race;
    this.view = new RaceView(drive.land, scene.night, race.route, race.line, race.startAt, race.distance);
    scene.addToWorld(this.view.group);
    this.rivals = drive.cars.slice(1).map((car, i) => dress(car, i, field[i % field.length]!.id));
    this.sinceFinish = this.wrongWay = 0;
    this.booked = false;
    this.offer = null;
    this.hud.begin(race);
  }

  /** Ends the race, if one is on, and leaves the player where they are. */
  leave(): void {
    if (!this.race) return;
    this.race.end();
    this.view?.dispose();
    this.rivals = [];
    this.race = this.view = null;
    this.hud.end();
  }

  /** Puts the player back on the route where they left it. */
  rescue(): void {
    this.race?.rescuePlayer();
  }

  /** Call once a frame, after the cars have moved. */
  update(dt: number): void {
    const { race, view, hud, drive } = this;
    if (!race || !view) {
      this.look();
      hud.offer(this.offer);
      return;
    }
    const [me] = race.runners as [Race['runners'][number]];
    const { line } = this.choices();
    view.showLine = line && !me.finished;
    view.update(me.s, me.progress, Math.max(drive.state.speed, 0), 1 - drive.land.moisture.wet * (1 - drive.vehicle.car.tires.wet));

    const turned = Math.abs(wrapAngle(headingOf(drive.state.orientation) - race.route.path.pointAt(me.s).heading));
    this.wrongWay = turned > 1.9 && drive.state.speed > 4 ? this.wrongWay + dt : 0;
    hud.update(race, me.finished ? null : me.astray ? 'astray' : this.wrongWay > WRONG ? 'wrong' : null);

    if (!me.finished) return;
    if (!this.booked) {
      this.booked = true;
      const { best } = this.career.finishRace(race.spec.id, me.place, me.finished, race.prize(me.place));
      hud.finish(race, best, this.career.progress.credits);
    }
    this.sinceFinish += dt;
    if (this.sinceFinish > SAVOR) hud.showResults(race);
  }

  /** Finds out whether the player waits at an arch. */
  private look(): void {
    const { position: p, speed } = this.drive.state;
    const here = Math.abs(speed) < SLOW ? this.venues.find((v) => Math.hypot(v.x - p.x, v.z - p.z) < NEAR) : undefined;
    this.offer = here?.spec ?? null;
  }
}
