import { headingOf, MPH } from '../core/math';
import type { CarSpec } from '../sim/car-spec';
import type { VehicleState } from '../sim/vehicle-state';
import type { Land } from '../world/island/land';
import { byId } from './dom';
import { drawCar } from './map-screen';
import type { PaperMap } from './paper-map';

/** Seconds that a road's name stays up, and for how long the car has to be on a road first. */
const NAME_STAYS = 3.6;
const SETTLED = 0.9;
/** Pictures of the small map per second. */
const MAP_RATE = 24;

/** What the player sees of the car's instruments from outside, where the real ones are out of sight: speed, gear, revs and a small map. */
export class Hud {
  private readonly cluster = byId('hud');
  private readonly speed = byId('speed');
  private readonly gear = byId('gear');
  private readonly revs = byId('revs');
  private readonly mini = byId<HTMLCanvasElement>('mini');
  private readonly street = byId('street');
  private sinceMap = 1;
  private road = '';
  private coming = '';
  private onIt = 0;
  private shownFor = Infinity;

  constructor(
    private readonly map: PaperMap,
    private readonly land: Land,
    /** Can be replaced when the player changes cars. */
    public car: CarSpec,
  ) {}

  /** The way of the race that is on, and where the others are. */
  race: { path: Path2D; others: readonly { state: VehicleState }[] } | null = null;

  /** After a jump the name of the road before means nothing. */
  moved(): void {
    this.shownFor = Infinity;
    this.road = this.coming = '';
  }

  /** `outside` is false in the driver's seat, where the car has gauges and a map of its own. */
  update(dt: number, state: VehicleState, { outside, quiet }: { outside: boolean; quiet: boolean }): void {
    this.cluster.hidden = !outside || quiet;
    this.nameRoad(dt, state, quiet);
    if (this.cluster.hidden) return;

    const speed = String(Math.round(Math.abs(state.speed) / MPH));
    if (this.speed.textContent !== speed) this.speed.textContent = speed;
    const shown = state.shift.active ? state.shift.to : state.gear;
    const gear = shown < 0 ? 'R' : shown === 0 ? 'N' : String(shown);
    if (this.gear.textContent !== gear) this.gear.textContent = gear;
    const share = Math.min(state.rpm / this.car.engine.redlineRpm, 1);
    this.revs.style.setProperty('--share', share.toFixed(3));
    this.revs.classList.toggle('red', share > 0.93);

    this.sinceMap += dt;
    if (this.sinceMap < 1 / MAP_RATE) return;
    this.sinceMap = 0;
    const { mini } = this;
    const ratio = Math.min(window.devicePixelRatio, 2);
    const size = Math.round(mini.clientWidth * ratio);
    if (mini.width !== size) mini.width = mini.height = size;
    const pen = mini.getContext('2d')!;
    const heading = headingOf(state.orientation);
    // Turned so that ahead is up, with more of what lies ahead than of what is behind.
    const scale = (size / 760) * 1;
    const ahead = 150;
    const view = { x: state.position.x - Math.sin(heading) * ahead, z: state.position.z - Math.cos(heading) * ahead, scale, turn: heading };
    this.map.draw(pen, view, 0.62);
    if (this.race) {
      this.map.way(pen, view, this.race.path, ratio);
      const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
      for (const { state: other } of this.race.others) {
        const [dx, dz] = [other.position.x - view.x, other.position.z - view.z];
        pen.beginPath();
        pen.arc(size / 2 + (dx * cos - dz * sin) * scale, size / 2 + (dx * sin + dz * cos) * scale, 4.6 * ratio, 0, Math.PI * 2);
        pen.fillStyle = '#ffffff';
        pen.fill();
        pen.lineWidth = 2.4 * ratio;
        pen.strokeStyle = '#111111';
        pen.stroke();
      }
    }
    drawCar(pen, size / 2, size / 2 + ahead * scale, 0, 9 * ratio);
  }

  /** Puts up the name of the road when the car has turned onto another one. */
  private nameRoad(dt: number, { position }: VehicleState, quiet: boolean): void {
    const hit = this.land.nearestRoad(position.x, position.z, 0);
    const name = hit?.road.record.name ?? '';
    if (name === this.coming) this.onIt += dt;
    else [this.coming, this.onIt] = [name, 0];
    if (name && name !== this.road && this.onIt > SETTLED) {
      this.road = name;
      this.street.textContent = name.replace(/ (West|East)$/, (side) => (name.includes('Avenue') ? side : ''));
      this.shownFor = 0;
    }
    this.shownFor += dt;
    this.street.classList.toggle('up', !quiet && this.race === null && this.shownFor < NAME_STAYS);
  }
}
