import { clockTime } from '../race/career';
import { offerOf } from '../garage/catalog';
import type { RaceSpec } from '../race/events';
import type { Race } from '../race/race';
import type { Runner } from '../race/runner';
import { byId } from './dom';

/** Seconds after the start for which the green light stays on. */
const GREEN = 1.3;

/** What a racer needs to see: the lights, the place, the time, and who is just ahead and behind. */
export class RaceHud {
  private readonly panel = byId('race');
  private readonly lights = byId('lights');
  private readonly place = byId('place-number');
  private readonly field = byId('place-field');
  private readonly time = byId('race-time');
  private readonly lap = byId('race-lap');
  private readonly gaps = byId('gaps');
  private readonly notice = byId('notice');
  private readonly offered = byId('offer');
  private readonly results = byId('race-result');
  private rows: { row: HTMLElement; name: HTMLElement; gap: HTMLElement }[] = [];
  private listed = 0;

  constructor(actions: { again(): void; replay(): void; done(): void }) {
    byId('race-again').addEventListener('click', actions.again);
    byId('race-replay').addEventListener('click', actions.replay);
    byId('race-done').addEventListener('click', actions.done);
    this.rows = [0, 1, 2].map(() => {
      const [row, name, gap] = [document.createElement('li'), document.createElement('span'), document.createElement('b')];
      row.append(name, gap);
      this.gaps.append(row);
      return { row, name, gap };
    });
  }

  /** Whether the results are up. */
  get visible(): boolean {
    return !this.results.hidden;
  }

  /** Takes the results down for a while. */
  putAside(): void {
    this.results.hidden = true;
  }

  begin(race: Race): void {
    this.results.hidden = this.offered.hidden = true;
    this.panel.hidden = false;
    set(this.field, `of ${race.runners.length}`);
    this.lap.hidden = !race.route.closed || race.spec.laps < 2;
  }

  end(): void {
    this.panel.hidden = this.lights.hidden = this.results.hidden = this.notice.hidden = true;
  }

  offer(spec: RaceSpec | null): void {
    this.offered.hidden = spec === null;
    if (spec) set(byId('offer-name'), spec.name);
  }

  update(race: Race, trouble: 'astray' | 'wrong' | null): void {
    const me = race.runners[0]!;
    const { time } = race;
    this.lights.hidden = time > GREEN;
    // Red, red and yellow, green.
    const phase = time >= 0 ? 'go' : time > -1.1 ? 'ready' : time > -3 ? 'wait' : 'off';
    if (this.lights.dataset.phase !== phase) this.lights.dataset.phase = phase;

    set(this.place, String(me.place));
    set(this.time, clockTime(me.finished || time));
    set(this.lap, `Lap ${race.lap} of ${race.spec.laps}`);
    this.showGaps(race, me);
    this.notice.hidden = trouble === null;
    if (trouble) set(this.notice, trouble === 'wrong' ? 'Wrong way' : 'Off the route. R puts you back.');
  }

  /** The one ahead, the player and the one behind, as on a sign that tells the distance to the next towns. */
  private showGaps(race: Race, me: Runner): void {
    const { order } = race;
    const from = Math.min(Math.max(me.place - 2, 0), Math.max(order.length - 3, 0));
    this.rows.forEach(({ row, name, gap }, i) => {
      const runner = order[from + i];
      row.hidden = !runner;
      if (!runner) return;
      row.classList.toggle('me', runner === me);
      set(name, `${runner.place}  ${runner.name}`);
      const meters = runner.progress - me.progress;
      // The time the one behind needs to get to where the other one is now.
      const speed = Math.max((meters > 0 ? me : runner).car.state.speed, 12);
      set(gap, runner === me || race.counting ? '' : `${meters > 0 ? '+' : '-'}${Math.abs(meters / speed).toFixed(1)}`);
    });
  }

  /** The player has crossed the line. */
  finish(race: Race, best: boolean, credits: number): void {
    const me = race.runners[0]!;
    set(byId('race-title'), me.place === 1 ? 'You won' : `Finished ${ordinal(me.place)}`);
    set(byId('race-name'), race.spec.name);
    set(byId('race-prize'), `${race.prize(me.place).toLocaleString('en-US')} credits earned. You have ${credits.toLocaleString('en-US')}.`);
    byId('race-best').hidden = !best;
    this.listed = 0;
  }

  showResults(race: Race): void {
    const { results } = this;
    if (results.hidden) {
      results.hidden = false;
      this.panel.hidden = this.notice.hidden = true;
      byId('race-done').focus({ preventScroll: true });
    }
    // Others may still be on their way.
    const home = race.runners.filter((r) => r.finished).length;
    if (home === this.listed) return;
    this.listed = home;
    byId('race-order').replaceChildren(
      ...race.order.map((runner) => {
        const [row, name, time] = [document.createElement('li'), document.createElement('span'), document.createElement('b')];
        name.textContent = runner.name;
        name.append(Object.assign(document.createElement('small'), { textContent: offerOf(runner.car.vehicle.car.id).name }));
        time.textContent = runner.finished ? clockTime(runner.finished, 2) : 'still racing';
        row.classList.toggle('me', runner === race.runners[0]);
        row.append(name, time);
        return row;
      }),
    );
  }
}

function set(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function ordinal(n: number): string {
  return `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
}
