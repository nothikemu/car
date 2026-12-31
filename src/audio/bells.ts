import type { Race } from '../race/race';
import type { Signal } from './signals';

/** Seconds before the start at which a light comes on. */
const LIGHTS = [-3, -2, -1.1];

/** Rings for what happens in a race: the lights, a new lap, the finish. */
export class Bells {
  private race: Race | null = null;
  private time = 0;
  private lap = 1;
  private home = false;

  constructor(private readonly ring: (signal: Signal) => void) {}

  update(race: Race | null): void {
    if (race !== this.race) {
      this.race = race;
      this.time = race?.time ?? 0;
      this.lap = 1;
      this.home = false;
    }
    if (!race) return;
    const { time, lap } = race;
    // Time that runs backward rings nothing.
    if (time > this.time) {
      if (LIGHTS.some((at) => this.time < at && time >= at)) this.ring('light');
      if (this.time < 0 && time >= 0) this.ring('go');
      if (lap > this.lap) this.ring('lap');
    }
    const home = race.runners[0]!.finished > 0;
    if (home && !this.home) this.ring('finish');
    [this.time, this.lap, this.home] = [time, lap, home];
  }
}
