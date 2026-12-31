import { coupe } from '../../cars/coupe';
import { clamp, headingOf } from '../../src/core/math';
import { createWishes, DriverControls } from '../../src/input/driver-controls';
import type { Race } from '../../src/race/race';
import type { DriverInputs } from '../../src/sim/driver-inputs';
import { LevelGround, SURFACES, type Surface } from '../../src/sim/ground';
import { Vehicle } from '../../src/sim/vehicle';
import { STEP } from '../../src/world/island/road';

/** One look at the road, and one press of a key planned from it, for this many frames of 60 a second. */
const LOOK = 17;

/** How far a second of holding a key turns the car, for short presses at different speeds, in radians. A person learns that by feel. */
function learn(surface: Surface): readonly (readonly [speed: number, turn: number])[] {
  return [8, 14, 20, 30, 45, 60].map((speed) => {
    const car = new Vehicle(coupe, new LevelGround(surface));
    car.reset(0, 0, 0, speed);
    const controls = new DriverControls(coupe);
    for (let f = 0; f < 90; f++) {
      const inputs = controls.update(1 / 60, { ...createWishes(), throttle: 0.35, steer: f >= 12 && f < 21 ? 1 : 0 }, car.state);
      for (let i = 0; i < 1000 / 60; i++) car.step(0.001, inputs);
    }
    return [speed, Math.abs(headingOf(car.state.orientation)) / 0.15];
  });
}

/**
 * Stands in for a person who races with four keys: sees the road three or four times a second, taps left or right for as
 * long as the next bit of road needs, and is on the gas or on the brake. `pace` is the share of the best possible speed they
 * dare to drive. Other cars mean nothing to them.
 */
export class KeyDriver {
  /** Meters off the line, on average and at most. */
  readonly off = { mean: 0, most: 0 };
  /** Hits, and calls for help. */
  knocks = 0;
  rescues = 0;
  private readonly wishes = createWishes();
  private readonly controls = new DriverControls(coupe);
  private readonly turns = { firm: learn(SURFACES.asphalt), loose: learn(SURFACES.dirt) };
  private frame = 0;
  private until = 0;
  private way = 0;
  private hit = 0;
  private lost = 0;
  private seen = 0;

  constructor(
    private readonly race: Race,
    private readonly pace: number,
  ) {}

  /** The pedals and the wheel for the next sixtieth of a second. */
  drive(): DriverInputs {
    const { race, wishes, pace, frame } = this;
    const me = race.runners[0]!;
    const { state, chassis } = me.car.vehicle;
    const v = Math.max(state.speed, 3);
    const aside = Math.abs(me.lateral - race.line.lateralAt(me.s));
    const grip = race.route.grip[Math.min(Math.round(me.s / STEP), race.route.count - 1)]!;
    if (frame % LOOK === 0 && race.time > 0.6) {
      const heading = headingOf(state.orientation);
      const [x, z] = [state.position.x - Math.sin(heading) * v * 0.1, state.position.z - Math.cos(heading) * v * 0.1];
      // Farther ahead when beside the line, to come back to it at a gentle angle.
      const ahead = me.s + clamp(v * 0.95 + aside * 3, 9, 60);
      const aim = race.route.path.offsetAt(ahead, race.line.lateralAt(ahead));
      const [dx, dz] = [aim.x - x, aim.z - z];
      const left = -dx * Math.cos(heading) + dz * Math.sin(heading);
      const most = Math.min((grip * 11) / v, 0.9);
      const wanted = clamp(((2 * left) / (dx * dx + dz * dz)) * v, -most, most);
      const table = grip < 0.9 ? this.turns.loose : this.turns.firm;
      const i = Math.min(Math.max(table.findIndex(([speed]) => speed > v), 1) - 1, table.length - 2);
      const [[v0, t0], [v1, t1]] = [table[i]!, table[i + 1]!];
      const press = (wanted * (LOOK / 60) - state.yawRate * 0.1) / (t0 + (t1 - t0) * clamp((v - v0) / (v1 - v0), 0, 1));
      this.way = -Math.sign(press);
      this.until = Math.abs(press) < 0.03 ? 0 : frame + Math.round(Math.abs(press) * 60);
    }
    wishes.steer = frame < this.until ? this.way : 0;
    // Slower when beside the line.
    const target = race.line.speedOff(me.s + v * 0.3, me.lateral) * pace * (1 - 0.3 * clamp((aside - 1.2) / 3, 0, 1));
    wishes.throttle = race.time < 0.2 || state.speed < target ? 1 : 0;
    wishes.brake = race.time > 1 && state.speed > target + 1.5 ? 1 : 0;

    if (race.time > 5) {
      this.seen++;
      this.off.mean += (aside - this.off.mean) / this.seen;
      this.off.most = Math.max(this.off.most, aside);
    }
    if (state.hit > this.hit + 0.05) this.knocks++;
    this.hit = state.hit;
    this.lost = race.time > 2 && (me.astray || state.speed < 1.5 || chassis.body.up.y < 0.3) ? this.lost + 1 / 60 : 0;
    if (this.lost > 3) {
      race.rescuePlayer();
      this.rescues++;
      this.lost = 0;
    }
    this.frame++;
    return this.controls.update(1 / 60, wishes, state);
  }
}
