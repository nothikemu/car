import { clamp } from '../core/math';
import type { CarSpec } from '../sim/car-spec';
import type { VehicleState } from '../sim/vehicle-state';
import type { EngineMoment } from './engine-voice';
import type { RoadMoment } from './road-voice';

/** Air in the cylinders, in bar, that is just enough to keep an engine turning. */
const IDLE_AIR = 0.28;

/** What a car's engine sounds like right now, from what the car is doing. */
export function momentOf(state: VehicleState, { engine, rollingRadius }: CarSpec, out: EngineMoment): EngineMoment {
  const air = 1 + state.boost;
  const most = Math.max(...engine.torque.map(([, torque]) => torque));
  out.rpm = state.rpm;
  out.running = state.running;
  out.cranking = state.cranking;
  out.throttle = state.throttle;
  out.boost = state.boost;
  out.turbo = state.turboSpeed;
  out.blowOff = state.blowOff;
  out.limited = state.limiting;
  // The engine management stops the fuel when the car pushes the engine along.
  out.lifted = state.running && state.accelerator < 0.01 && state.throttle < 0.045 && state.rpm > engine.idleRpm * 1.6;
  out.shifting = state.shift.active;
  // Traction control takes the spark away, which is heard as less of everything.
  const asked = clamp((air - IDLE_AIR) / (1 + engine.boostTarget - IDLE_AIR), 0, 1);
  out.load = state.running ? (state.traction ? asked * clamp(state.torque / most + 0.35, 0.3, 1) : asked) : 0;
  out.axle = state.speed / (2 * Math.PI * rollingRadius);
  out.strain = state.gear === 0 ? 0 : clamp(state.torque / most, -1, 1) || 0.001;
  out.reverse = state.gear === -1;
  out.clunk = state.clunk;
  return out;
}

const LOOSE: readonly string[] = ['gravel', 'dirt', 'sand', 'rock'];

/** What tires and wind sound like. `under` names the ground under each wheel. */
export function roadOf(state: VehicleState, under: readonly string[], rest: number, wet: number, wind: number, out: RoadMoment): RoadMoment {
  const [a, b, c, d] = state.wheels;
  out.speed = Math.hypot(state.speed, state.sideways);
  // A wheel in the air is silent, whatever it does.
  const slip = (one: typeof a, other: typeof a) => Math.max(one.load > 200 ? one.slip : 0, other.load > 200 ? other.slip : 0);
  out.slipFront = slip(a, b);
  out.slipRear = slip(c, d);
  out.weightFront = (a.load + b.load) / (2 * rest);
  out.weightRear = (c.load + d.load) / (2 * rest);
  const share = (names: readonly string[]) => state.wheels.reduce((sum, wheel, i) => sum + (wheel.load > 200 && names.includes(under[i]!) ? 0.25 : 0), 0);
  out.paved = share(['asphalt', 'concrete']);
  out.loose = share(LOOSE);
  out.grass = share(['grass']);
  out.water = share(['water']);
  out.wet = wet;
  out.wind = Math.hypot(out.speed, wind);
  return out;
}
