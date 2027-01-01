import type { CarSpec } from '../sim/car-spec';
import type { Drive } from '../core/drive';
import { clamp } from '../core/math';
import { abilityOf } from './ability';
import type { RaceSpec } from './events';
import { Racer } from './racer';
import { RacingLine } from './racing-line';
import { Route } from './route';
import { Runner } from './runner';

/** Seconds from the grid to the start. */
export const COUNTDOWN = 3.6;
/** Rows of the grid, and the two lines the cars stand on, in meters. */
const ROW = 8.5;
const COLUMN = 1.9;
/** From the finish to the end of a route that is not a loop there is room to stop from full speed, braking this hard, and then for everyone to stand. */
const STOPPING = 7.5;
const PARKING = 70;
/** Share of the first prize for each place. */
const SHARES = [1, 0.7, 0.5, 0.35, 0.25, 0.2, 0.15, 0.1];

/** Drivers look at the others this often, in physics steps, like the pilots do. */
const LOOK_EVERY = 10;

export type Level = 'easy' | 'medium' | 'hard';
/** Share of the best possible speed the middle of the field manages. A careful driver with a keyboard gets to about 0.7. */
const PACE: Record<Level, number> = { easy: 0.62, medium: 0.76, hard: 0.92 };

/** A rival in a slower car tries harder, and one in a faster car less, so that the car alone does not decide. At most this much, as shares. */
const EVENS_OUT = { least: 0.86, most: 1.16 };
/** Nobody drives better than this, whatever the car. */
const BEST_PACE = 0.97;

/** The others in the field. All made up. */
const NAMES = ['Ilse', 'Mateo', 'Yuna', 'Bram', 'Sade', 'Oskar', 'Priya', 'Levi', 'Noor', 'Hanae'];

/** Where on its route a race starts: behind the line there is room for the grid. A loop has that anyway. */
export function startLine(route: Route, { field }: RaceSpec): number {
  return route.closed ? 0 : 8 + Math.ceil(field / 2) * ROW;
}

/** One race from the grid to the last car home. Time runs with the physics, so nothing here depends on the frame rate. */
export class Race {
  readonly route: Route;
  /** The best way around for the player's car. */
  readonly line: RacingLine;
  /** Everyone who takes part, the player first. */
  readonly runners: Runner[] = [];
  readonly racers: Racer[] = [];
  /** Seconds since the start, negative during the countdown. */
  time = -COUNTDOWN;
  /** Meters from the start line to the finish, with all laps. */
  readonly distance: number;
  /** Where the start line lies on the route. */
  readonly startAt: number;
  /** The player's, once the race is over for them. It drives the car while they read the results. */
  private readonly standIn: Racer;
  /** The way around for each kind of car in the field. */
  private readonly lines = new Map<CarSpec, RacingLine>();
  private count = 0;

  constructor(
    private readonly drive: Drive,
    readonly spec: RaceSpec,
    /** What the others drive, starting with the best one. Starts over when there are more drivers than cars. */
    rivals: readonly CarSpec[],
    level: Level,
    /** Someone else can drive the player's car, for tests. */
    everyoneRaces = false,
  ) {
    this.route = new Route(drive.land, spec.route);
    const mine = drive.vehicle.car;
    this.line = new RacingLine(this.route, abilityOf(mine));
    const { lines } = this;
    lines.set(mine, this.line);
    const lineFor = (car: CarSpec) => {
      const known = lines.get(car) ?? new RacingLine(this.route, abilityOf(car), this.line);
      lines.set(car, known);
      return known;
    };
    this.startAt = startLine(this.route, spec);
    this.distance = this.route.closed ? this.route.length * spec.laps : this.findFinish() - this.startAt;

    drive.clear();
    this.runners.push(new Runner(drive.me, 'You', this.route));
    for (let i = 1; i < spec.field; i++) this.runners.push(new Runner(drive.add(rivals[(i - 1) % rivals.length]!), NAMES[(i + spec.id.length) % NAMES.length]!, this.route));
    const pace = PACE[level];
    this.runners.forEach((runner, i) => {
      // From the best at the front to the slowest at the back. The player starts in the last row and has to pass them all.
      const rank = (spec.field - 1 - i) / Math.max(spec.field - 2, 1);
      const line = lineFor(runner.car.vehicle.car);
      const even = clamp(line.time / this.line.time, EVENS_OUT.least, EVENS_OUT.most);
      const racer = new Racer(runner, this.runners, line, { pace: Math.min(pace * (1 + 0.035 * (rank * 2 - 1)) * even, BEST_PACE), reaction: 0.12 + 0.22 * ((i * 7) % 5) / 5, nerve: ((i * 3) % 7) / 6 });
      this.racers.push(racer);
      if (i > 0 || everyoneRaces) runner.car.pilot = racer;
    });
    this.standIn = this.racers[0]!;
    this.lineUp();
    drive.onStep = (dt) => this.step(dt);
    drive.watch(this, ...this.runners, ...this.racers);
  }

  /** The last spot of an open route from which a car at full speed can still stop before its end. */
  private findFinish(): number {
    const { length } = this.route;
    let s = length - PARKING;
    while (s + this.line.speedAt(s) ** 2 / (2 * STOPPING) + PARKING > length) s -= 4;
    return s;
  }

  private lineUp(): void {
    const { path } = this.route;
    const { runners } = this;
    runners.forEach((runner, i) => {
      const slot = runners.length - 1 - i;
      const back = ROW * (slot / 2) + 4.5;
      const s = this.startAt - back;
      const spot = path.offsetAt(s, slot % 2 ? COLUMN : -COLUMN);
      runner.car.vehicle.repair();
      runner.car.vehicle.setMode(i === 0 ? runner.car.vehicle.gearbox.mode : 'automatic');
      runner.car.place(spot.x, spot.z, spot.heading);
      runner.car.vehicle.held = true;
      runner.start(s, -back);
      runner.place = slot + 1;
      this.racers[i]!.lineUp();
    });
  }

  get counting(): boolean {
    return this.time < 0;
  }

  /** Laps the player has begun. */
  get lap(): number {
    return this.route.closed ? Math.min(Math.max(Math.floor(this.runners[0]!.progress / this.route.length), 0) + 1, this.spec.laps) : 1;
  }

  /** Everyone, first to last. */
  get order(): Runner[] {
    return [...this.runners].sort((a, b) => a.place - b.place);
  }

  /** What a place is worth. */
  prize(place: number): number {
    return Math.round((this.spec.prize * (SHARES[place - 1] ?? 0)) / 50) * 50;
  }

  /** Puts the player's car back where it left the route, standing. If somebody is in the way everywhere, on top of them. */
  rescuePlayer(): void {
    const me = this.runners[0]!;
    const beside = (s: number) => this.line.lateralAt(s);
    if (!me.putBack(this.runners, beside, 0)) me.putBack([], beside, 0);
  }

  /** Leaves the others on the road and lets go of the clock. */
  end(): void {
    this.drive.onStep = null;
    this.drive.me.pilot = null;
    this.drive.vehicle.held = false;
    this.drive.clear();
    this.drive.watch();
  }

  private step(dt: number): void {
    const { runners, racers, time } = this;
    this.time += dt;
    if (time < 0 && this.time >= 0) {
      for (const racer of racers) racer.waiting = false;
      for (const { car } of runners) car.vehicle.held = false;
    }
    if (this.count++ % LOOK_EVERY) return;
    const { wet } = this.drive.land.moisture;
    for (const line of this.lines.values()) line.wet = wet;

    for (const runner of runners) {
      const before = runner.progress;
      runner.follow(dt * LOOK_EVERY);
      if (!runner.finished && runner.progress >= this.distance) {
        // To the thousandth: where between the last two looks it crossed the line.
        runner.finished = Math.max(this.time - (dt * LOOK_EVERY * (runner.progress - this.distance)) / Math.max(runner.progress - before, 1e-6), 0.001);
      }
    }
    this.rank();
    this.keepTogether();
  }

  private rank(): void {
    const sorted = [...this.runners].sort((a, b) => (a.finished || Infinity) - (b.finished || Infinity) || b.progress - a.progress);
    sorted.forEach((runner, i) => void (runner.place = i + 1));
  }

  /** The leaders ease off a little when the player is far behind, and the last ones try harder when they are ahead. */
  private keepTogether(): void {
    const me = this.runners[0]!;
    for (let i = 0; i < this.racers.length; i++) {
      const [racer, runner] = [this.racers[i]!, this.runners[i]!];
      const ahead = runner.progress - me.progress;
      racer.push = 1 - Math.min(Math.max(ahead / 400, -1), 1) * 0.03;
      if (!runner.finished) continue;
      // Rolls out, and comes to a stop before the road ends.
      const left = this.route.closed ? Infinity : this.route.length - runner.s - 14 - i * 6;
      racer.limit = Math.min(22, Math.sqrt(Math.max(left, 0) * 2 * 3));
    }
    if (me.finished && !me.car.pilot) {
      this.standIn.waiting = false;
      me.car.pilot = this.standIn;
    }
  }
}
