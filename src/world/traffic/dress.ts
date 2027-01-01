import type { Stranger } from '../../render/fleet-view';
import type { Commuter } from './commuter';
import type { Parked } from './parked';
import type { Traffic, Wreck } from './traffic';

/** Colors that people buy cars in, most of them without much color, as shares of light. The last number is how metallic. */
const PAINTS: readonly (readonly [number, number, number, number])[] = [
  [0.7, 0.7, 0.68, 0], [0.62, 0.62, 0.6, 0.1], [0.4, 0.41, 0.42, 0.8], [0.27, 0.28, 0.3, 0.8], [0.09, 0.095, 0.105, 0.6], [0.014, 0.014, 0.016, 0.4],
  [0.02, 0.022, 0.028, 0.5], [0.3, 0.02, 0.015, 0.2], [0.03, 0.07, 0.2, 0.5], [0.06, 0.13, 0.22, 0.5], [0.05, 0.1, 0.075, 0.4], [0.3, 0.25, 0.18, 0.5],
  [0.42, 0.1, 0.02, 0.2], [0.5, 0.36, 0.05, 0], [0.13, 0.2, 0.19, 0.5], [0.22, 0.03, 0.05, 0.5],
];
/** Vans and trucks mostly come in white. */
const WORK: readonly (readonly [number, number, number, number])[] = [[0.7, 0.7, 0.68, 0], [0.68, 0.68, 0.66, 0], [0.6, 0.6, 0.58, 0], [0.5, 0.34, 0.03, 0], [0.04, 0.1, 0.26, 0], [0.35, 0.03, 0.02, 0]];
/** Turn signals blink this often, in 1/s. */
const BLINK = 1.45;

/** The cars of the traffic as the picture needs them. Keeps one entry for each, so that nothing is made anew every frame. */
export class TrafficDress {
  private readonly known = new Map<Commuter | Wreck | Parked, Stranger>();
  private time = 0;

  constructor(private readonly traffic: Traffic) {}

  /** Adds everyone on the road to `out`. */
  collect(dt: number, out: Stranger[]): void {
    this.time += dt;
    const on = (this.time * BLINK) % 1 < 0.5 ? 1 : 0;
    const { cars, wrecks, looks } = this.traffic;
    this.standing(out);
    for (const car of cars) {
      const one = this.of(car, car.model, looks.get(car) ?? 0);
      one.left = car.signal < 0 ? on : 0;
      one.right = car.signal > 0 ? on : 0;
      out.push(one);
    }
    for (const wreck of wrecks) {
      const one = this.of(wreck, wreck.model, wreck.look);
      // Hazard lights, once the driver has caught their breath.
      one.left = one.right = wreck.age > 1.5 ? on : 0;
      out.push(one);
    }
    if (this.known.size > 400) {
      const here = new Set<unknown>([...cars, ...wrecks, ...this.traffic.parked]);
      for (const car of this.known.keys()) if (!here.has(car)) this.known.delete(car);
    }
  }

  /** Adds the parked ones, which also stand there in a film. */
  standing(out: Stranger[]): void {
    for (const one of this.traffic.parked) out.push(this.of(one, one.model, one.look));
  }

  /** How one of them is painted, for a film. */
  look(car: Commuter): Stranger {
    return this.of(car, car.model, this.traffic.looks.get(car) ?? 0);
  }

  private of(car: Commuter | Wreck | Parked, model: Commuter['model'], look: number): Stranger {
    let one = this.known.get(car);
    if (!one) {
      const paints = model === 'van' || model === 'truck' ? WORK : PAINTS;
      const [r, g, b, flakes] = paints[look % paints.length]!;
      // Nobody sits in a parked car, also not after something ran into it.
      const empty = 'empty' in car ? car.empty : 'look' in car;
      one = { model, paint: [r, g, b], flakes, stripe: [0, 0, 0], number: 0, pose: car.pose, left: 0, right: 0, going: 'velocity' in car ? car.velocity : car.chassis.body.velocity, who: empty ? 0 : 1 + (look % 9), off: empty, ...('chassis' in car && { damage: car.chassis.crash.damage }) };
      this.known.set(car, one);
    }
    return one;
  }
}
