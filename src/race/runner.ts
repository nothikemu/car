import type { RoadCar } from '../core/road-car';
import { createRoadPoint, STEP } from '../world/island/road';
import type { Route } from './route';

/** Looks this many points of the route ahead and back for the one a car is next to. */
const WINDOW = 14;
/** Farther beside the route than this, in meters, a car has left it. */
const ASTRAY = 32;
/** A spot is free with nobody so close before it and behind it, in meters, or arriving there within so many seconds. */
const CLEAR = { ahead: 9, behind: 7, seconds: 1.6 };
/** How far back such a spot is looked for, and in which steps. */
const BACK = { most: 80, step: 10 };

/** A car that takes part in a race, and how far it has come. */
export class Runner {
  /** Meters along the route, and how far that is from the start line with all laps. Negative before the start. */
  s = 0;
  progress = 0;
  /** Meters right of the route's middle. */
  lateral = 0;
  /** How fast that changes, in m/s. */
  drift = 0;
  /** Farther than the route is wide. Its progress waits until it comes back to where it left. */
  astray = false;
  /** Seconds after the start at which it finished, or 0. */
  finished = 0;
  /** Its place in the race, 1 for the first. */
  place = 1;
  private readonly point = createRoadPoint();

  constructor(
    readonly car: RoadCar,
    readonly name: string,
    private readonly route: Route,
  ) {}

  /** Puts the runner's count where the car was just placed. */
  start(s: number, progress: number): void {
    this.s = this.route.path.wrap(s);
    this.progress = progress;
    this.finished = 0;
    this.astray = false;
    this.follow(0);
  }

  /** Meters that another one is ahead. Negative when it is behind. Laps do not count here. */
  gapTo(other: Runner): number {
    const { path, closed } = this.route;
    const d = other.s - this.s;
    return closed ? path.wrap(d + path.length / 2) - path.length / 2 : d;
  }

  /** Whether nobody is, or is about to be, `back` meters behind where this car last was on the route. */
  private isFree(field: readonly Runner[], back: number): boolean {
    return field.every((other) => {
      const gap = this.gapTo(other) + back;
      return other === this || gap > CLEAR.ahead || gap < -CLEAR.behind - Math.max(other.car.vehicle.state.speed, 0) * CLEAR.seconds;
    });
  }

  /**
   * Puts the car back on its wheels and on the route, `lateralAt` meters beside the middle, where it left it or as little
   * behind that as the others allow. Returns whether there was a spot.
   */
  putBack(field: readonly Runner[], lateralAt: (s: number) => number, speed: number): boolean {
    const { path, closed } = this.route;
    for (let back = 0; back <= BACK.most; back += BACK.step) {
      if ((!closed && back > this.s) || !this.isFree(field, back)) continue;
      this.s = path.wrap(this.s - back);
      this.progress -= back;
      const spot = path.offsetAt(this.s, lateralAt(this.s));
      this.car.vehicle.repair();
      this.car.place(spot.x, spot.z, spot.heading, speed);
      this.follow(0);
      return true;
    }
    return false;
  }

  /** Finds the car on the route again, `dt` seconds after the last time. It can only have moved a little since. */
  follow(dt: number): void {
    const { route, point } = this;
    const { path } = route;
    const { x, z } = this.car.vehicle.state.position;
    const middle = Math.round(this.s / STEP);
    let [best, far] = [middle, Infinity];
    for (let k = middle - WINDOW; k <= middle + WINDOW; k++) {
      const i = path.index_(k);
      const d = (path.record.x[i]! - x) ** 2 + (path.record.z[i]! - z) ** 2;
      if (d < far) [far, best] = [d, k];
    }
    let s = best * STEP;
    for (let i = 0; i < 3; i++) {
      path.pointAt(s, point);
      const ahead = -(x - point.x) * Math.sin(point.heading) - (z - point.z) * Math.cos(point.heading);
      const beside = (x - point.x) * Math.cos(point.heading) - (z - point.z) * Math.sin(point.heading);
      s += Math.min(Math.max(ahead / Math.max(1 + point.curvature * beside, 0.3), -STEP), STEP);
    }
    if (!route.closed) s = Math.min(Math.max(s, 0), route.length);
    path.pointAt(s, point);
    const { lateral } = this;
    this.lateral = (x - point.x) * Math.cos(point.heading) - (z - point.z) * Math.sin(point.heading);
    this.drift = dt > 0 ? this.drift + ((this.lateral - lateral) / dt - this.drift) * 0.15 : 0;
    this.astray = Math.sqrt(far) > ASTRAY;
    if (this.astray) return;
    this.progress += s - this.s;
    this.s = path.wrap(s);
  }
}
