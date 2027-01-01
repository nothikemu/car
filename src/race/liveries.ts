import type { Stranger } from '../render/fleet-view';
import type { RoadCar } from '../core/road-car';
import type { CarId } from '../garage/catalog';

type Paint = Pick<Stranger, 'paint' | 'flakes' | 'stripe' | 'number'>;

/** What the rivals' cars look like. Colors are shares of light, so they look darker here than on the road. */
const LIVERIES: readonly Paint[] = [
  { paint: [0.42, 0.018, 0.012], flakes: 0.3, stripe: [0.72, 0.7, 0.66], number: 7 },
  { paint: [0.68, 0.68, 0.66], flakes: 0, stripe: [0.02, 0.09, 0.36], number: 23 },
  { paint: [0.72, 0.4, 0.012], flakes: 0, stripe: [0.012, 0.012, 0.013], number: 4 },
  { paint: [0.02, 0.17, 0.085], flakes: 0.5, stripe: [0.62, 0.5, 0.16], number: 88 },
  { paint: [0.6, 0.12, 0.008], flakes: 0.15, stripe: [0.014, 0.05, 0.13], number: 51 },
  { paint: [0.36, 0.37, 0.39], flakes: 0.8, stripe: [0.45, 0.02, 0.015], number: 16 },
  { paint: [0.012, 0.012, 0.014], flakes: 0.4, stripe: [0.58, 0.36, 0.09], number: 31 },
  { paint: [0.015, 0.24, 0.27], flakes: 0.4, stripe: [0.7, 0.7, 0.68], number: 9 },
  { paint: [0.14, 0.02, 0.2], flakes: 0.55, stripe: [0.66, 0.62, 0.1], number: 62 },
];

/** The car of a rival as the picture needs it. */
export function dress(car: RoadCar, index: number, model: CarId = 'coupe'): Stranger {
  return {
    model,
    ...LIVERIES[index % LIVERIES.length]!,
    pose: car.state,
    get going() {
      return car.vehicle.chassis.body.velocity;
    },
    left: 0,
    right: 0,
    damage: car.vehicle.chassis.crash.damage,
  };
}
