import { headingOf } from '../core/math';
import type { Drive } from '../core/drive';
import type { RoadCar } from '../core/road-car';
import { everydayVoice } from '../../cars/everyday';
import type { Source } from './neighbors';

/** Lists every car that may be heard, besides the player's. */
export class Cast {
  private readonly sources = new WeakMap<object, Source>();
  private readonly list: { key: object; source: Source }[] = [];

  collect({ cars, me, traffic }: Pick<Drive, 'cars' | 'traffic'> & { me: RoadCar | null }): readonly { key: object; source: Source }[] {
    const { list } = this;
    list.length = 0;
    for (const car of cars) {
      if (car === me) continue;
      const { state, vehicle } = car;
      const source = this.of(car, () => ({ position: state.position, vx: 0, vz: 0, voice: vehicle.car.engine.voice, state, spec: vehicle.car }));
      const heading = headingOf(state.orientation);
      const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
      source.vx = -sin * state.speed + cos * state.sideways;
      source.vz = -cos * state.speed - sin * state.sideways;
      list.push({ key: car, source });
    }
    for (const car of traffic.cars) {
      const source = this.of(car, () => ({ position: car.position, vx: 0, vz: 0, voice: everydayVoice(car.model) }));
      [source.vx, source.vz, source.accel, source.brake] = [car.velocity.x, car.velocity.z, car.accel, car.brake];
      list.push({ key: car, source });
    }
    return list;
  }

  private of(key: object, make: () => Source): Source {
    let known = this.sources.get(key);
    if (!known) this.sources.set(key, (known = make()));
    return known;
  }
}
