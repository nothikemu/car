import { clamp, lerp, smoothstep, type Vec3 } from '../core/math';
import type { CarSpec } from './car-spec';
import { Chassis, type Wheel } from './chassis';
import type { DriverInputs } from './driver-inputs';
import { Driveline } from './driveline';
import { Engine } from './engine';
import { EngineHeat } from './engine-heat';
import { Gearbox, type ShiftMode } from './gearbox';
import { LevelGround, type Ground } from './ground';
import { copyVehicleState, createVehicleState, type VehicleState } from './vehicle-state';

const RPM = (2 * Math.PI) / 60;

const REVERSE_DELAY = 0.35;
const REVERSE_TOP_SPEED = 12;
/** Backing up needs a light foot, and an on/off key does not have one. */
const REVERSE_PEDAL = 0.4;
/** Slower than this, in m/s, counts as standing. */
const STANDING = 0.12;
/** Share of the brakes that holds the automatic still on a hill when no pedal is touched. */
const HILL_HOLD = 0.35;

/** Slip of the rear tires that traction control lets through, in multiples of the peak: gripping, and in a slide. */
const CLEAN_SLIP = 1.05;
const DRIFT_SLIP = 3.4;
/** Past these angles, in radians, a slide is deep enough and gets less power again. */
const DEEP_FROM = 0.5;
const DEEP_TO = 0.85;
/** The angles at which the car counts as sliding, in radians, between which traction control loosens its hold. */
const SLIDING_FROM = 0.1;
const SLIDING_TO = 0.26;
/** Stability control lets the car slide up to here, in radians, and stops it from going round beyond. Much less when nobody asked for a slide. */
const CATCH = { slow: { from: 0.5, to: 0.85 }, fast: { from: 0.09, to: 0.24 }, unasked: { from: 0.05, to: 0.16 } };
/** A wheel that carries less than this, in newtons, has left the ground. */
const LIFTED = 250;
/** What turns a tipping car back: newton meters for the sine of its angle beyond `from`, against its rolling, and at most. */
const UPRIGHT = { from: 0.08, spring: 17_000, damping: 2600, most: 13_000 };
/** Pulling the handbrake this far asks for a slide. It is over when the car goes straight again for so long: radians and seconds. */
const ASKS = 0.3;
const STRAIGHT = 0.07;
const SETTLED = 0.35;
const CATCH_SLOW = 18;
const CATCH_FAST = 48;
const CATCH_TORQUE = 13_000;
/** What it does against a slide that swings, in newton meters per rad/s. */
const CALM_TORQUE = 2600;
/** Anti-lock brakes hold a tire just short of its peak, and give the pedal a buzz while they work. */
const ABS_SLIP = 0.92;
const ABS_BUZZ = 0.05;
const ABS_RATE = 2 * Math.PI * 14;

/** What helps the driver. All of it is on unless the player says otherwise. */
export interface Aids {
  /** Keeps braked wheels turning. */
  antiLock: boolean;
  /** Keeps driven wheels from spinning more than is useful. Lets go in a slide, or nobody could drift. */
  traction: boolean;
  /** Catches the car before it spins around. */
  stability: boolean;
}

export const ALL_AIDS: Readonly<Aids> = { antiLock: true, traction: true, stability: true };

/** The car: engine, gears and what the driver does with them, on top of the chassis that stands on the road. */
export class Vehicle {
  readonly state: VehicleState = createVehicleState();
  readonly engine: Engine;
  readonly heat = new EngineHeat();
  readonly gearbox: Gearbox;
  readonly chassis: Chassis;
  readonly aids: Aids = { ...ALL_AIDS };
  /** Someone holds the car where it stands, on the grid of a race. The driver can still rev the engine for the start. */
  held = false;
  private readonly driveline: Driveline;

  private stoppedOnBrake = 0;
  private clutchPedal = 0;
  private clock = 0;
  /** How far the car is into a slide, 0 to 1. */
  private sliding = 0;
  /** Whether the driver wants to slide, and for how long the car has gone straight since. */
  private asked = false;
  private straight = 0;
  private readonly lastInputs: DriverInputs = { throttle: 0, brake: 0, steer: 0, clutch: 0, handbrake: 0 };
  private readonly pace = { forward: 0, right: 0 };

  constructor(
    readonly car: CarSpec,
    ground: Ground = new LevelGround(),
  ) {
    this.engine = new Engine(car.engine);
    this.gearbox = new Gearbox(car);
    this.chassis = new Chassis(car, ground);
    this.driveline = new Driveline(car.engine.inertia);
    this.engine.startRunning();
    this.reset(0, 0, 0);
  }

  /** Puts the car somewhere, moving straight ahead at `speed`, in a fitting gear. The engine stays as it is. */
  reset(x: number, z: number, heading: number, speed = 0): void {
    this.stoppedOnBrake = this.clutchPedal = this.sliding = this.straight = 0;
    this.asked = false;
    this.held = false;
    copyVehicleState(this.state, createVehicleState());
    this.chassis.place(x, z, heading, speed);
    this.state.speed = speed;
    this.gearbox.put(speed > 1 ? this.gearbox.gearFor(speed) : this.gearbox.mode === 'clutch' ? 0 : 1);
    const wheelSpeed = speed / this.car.rollingRadius;
    const rolling = speed > 1;
    const idle = this.engine.running ? this.car.engine.idleRpm * RPM : 0;
    this.driveline.settle(rolling ? wheelSpeed * this.gearbox.ratio() : idle, wheelSpeed, rolling);
    this.report();
  }

  /** A sound, running engine with fuel in the tank, and a body as new. */
  repair(): void {
    this.chassis.crash.damage.reset();
    this.engine.health = 1;
    this.heat.refill();
    if (!this.engine.running) {
      this.engine.startRunning();
      this.driveline.engineSpeed = Math.max(this.driveline.engineSpeed, this.car.engine.idleRpm * RPM);
    }
  }

  setMode(mode: ShiftMode): void {
    const { gearbox, state } = this;
    // Nobody takes over a clutch pedal at a standstill with the car in gear. It would stall at once.
    if (mode === 'clutch' && gearbox.mode !== 'clutch' && Math.abs(state.speed) < 2) gearbox.put(0);
    gearbox.mode = mode;
  }

  /** One gear up or down. */
  requestShift(step: 1 | -1): void {
    const { bound, gear, mode } = this.gearbox;
    if (mode === 'automatic') {
      // Neutral and reverse belong to the automatic. A driver's own shift holds for a few seconds.
      if (gear + step < 1) return;
      this.gearbox.handsOff = 3.5;
    }
    this.selectGear(bound + step);
  }

  /** 1 to 6, 0 for neutral, -1 for reverse. */
  selectGear(gear: number, asked = true): void {
    this.gearbox.select(gear, this.driving(this.lastInputs), asked);
  }

  /** Turns the starter. With a clutch pedal the driver finds neutral first, or it would drag the car along. */
  startEngine(): void {
    if (this.engine.running || this.engine.cranking || this.heat.fuel === 0) return;
    if (this.gearbox.mode === 'clutch' && this.lastInputs.clutch < 0.5) this.gearbox.put(0);
    this.engine.crank();
  }

  stopEngine(): void {
    this.engine.stop();
  }

  step(dt: number, inputs: DriverInputs): void {
    const { state, gearbox, engine, driveline, car, chassis } = this;
    const pedals = this.readPedals(dt, inputs);
    this.clock += dt;

    const demand = gearbox.step(dt, this.driving(pedals));
    this.clutchPedal = Math.max(demand.clutch, gearbox.mode === 'clutch' ? 0 : smoothstep(0.1, 0.4, pedals.handbrake));
    const ratio = gearbox.ratio();
    const drift = Math.atan2(Math.abs(state.sideways), Math.abs(state.speed) + 2);
    this.sliding = smoothstep(SLIDING_FROM, SLIDING_TO, drift);
    this.straight = drift < STRAIGHT ? this.straight + dt : 0;
    if (pedals.handbrake > ASKS) this.asked = true;
    else if (this.straight > SETTLED) this.asked = false;
    // Traction control lets go only for a slide that is meant.
    const loose = this.aids.traction ? (this.asked ? this.sliding * (1 - 0.75 * smoothstep(DEEP_FROM, DEEP_TO, drift)) : 0) : 1;
    // Torque at the crankshaft that takes the driven tires to their limit in this gear. In a slide that is their whole
    // grip, not just what cornering leaves of it, because spinning them is what keeps the slide going.
    const usable = ratio === 0 ? Infinity : (this.driveGrip(loose) * car.rollingRadius) / (Math.abs(ratio) * 0.88);

    const launching = this.isLaunching(pedals);
    const capacity = launching ? 0 : Math.min(this.clutchCapacity(this.clutchPedal), this.automaticClutch(demand.throttle, pedals.brake, ratio, usable * lerp(1.02, 1.3, loose)));
    const rpm = driveline.engineSpeed / RPM;
    const limit = launching ? (car.engine.launchRpm - rpm) * 1.5 : this.tractionLimit(usable, loose, ratio, demand.throttle, capacity, rpm);

    if (this.heat.fuel === 0) engine.stop();
    const torque = engine.step(dt, demand.throttle, driveline.engineSpeed, limit);
    const [a, b, c, d] = chassis.wheels;
    const [front, rear] = [(a.speed + b.speed) / 2, (c.speed + d.speed) / 2];
    const push = driveline.step(dt, torque, capacity, ratio, lerp(rear, front, car.frontDrive));
    this.shareTorque(push, front, rear);
    this.brake(pedals);

    state.steeringWheel = -clamp(inputs.steer, -1, 1) * car.steeringLock;
    chassis.wheels[0].steer = chassis.wheels[1].steer = state.steeringWheel / car.steeringRatio;
    if (this.aids.stability) {
      this.catchSpin();
      this.keepUpright();
    }
    chassis.step(dt);

    state.trip += Math.abs(state.speed) * dt;
    this.heat.step(dt, {
      power: torque * driveline.engineSpeed,
      rpm: driveline.engineSpeed / RPM,
      running: engine.running,
      airSpeed: Math.abs(state.speed),
    });
    state.brake = pedals.brake;
    state.handbrake = pedals.handbrake;
    state.meant = this.asked || !this.aids.traction;
    state.traction = !launching && this.aids.traction && ratio !== 0 && engine.held;
    this.report();
  }

  /**
   * Turns raw inputs into pedals. In automatic, holding the brake at a standstill selects reverse, and from then on the
   * two pedals swap until the car drives off forward again.
   */
  private readPedals(dt: number, inputs: DriverInputs): DriverInputs {
    const { gearbox, state } = this;
    let throttle = clamp(inputs.throttle, 0, 1);
    let brake = clamp(inputs.brake, 0, 1);
    if (this.held) [this.stoppedOnBrake, brake] = [0, 1];
    else if (gearbox.mode === 'automatic') {
      const stopped = Math.abs(state.speed) < STANDING;
      const reversing = gearbox.gear === -1 || (gearbox.shift.active && gearbox.shift.to === -1);
      if (!reversing) {
        this.stoppedOnBrake = stopped && brake > 0.5 && throttle < 0.05 ? this.stoppedOnBrake + dt : 0;
        if (this.stoppedOnBrake > REVERSE_DELAY) this.selectGear(-1, false);
        else if (gearbox.gear === 0 && !gearbox.shift.active) this.selectGear(1, false);
      } else if (throttle > 0.05 && stopped) {
        this.stoppedOnBrake = 0;
        this.selectGear(1, false);
      } else {
        [throttle, brake] = [brake * REVERSE_PEDAL * clamp((REVERSE_TOP_SPEED - Math.abs(state.speed)) / 2, 0, 1), throttle];
      }
      if (stopped && throttle < 0.02) brake = Math.max(brake, HILL_HOLD);
    }

    this.lastInputs.throttle = throttle;
    this.lastInputs.brake = brake;
    this.lastInputs.clutch = gearbox.mode === 'clutch' ? clamp(inputs.clutch, 0, 1) : 0;
    this.lastInputs.handbrake = clamp(inputs.handbrake, 0, 1);
    return this.lastInputs;
  }

  private driving(pedals: DriverInputs) {
    return { ...pedals, engineSpeed: this.driveline.engineSpeed, speed: this.state.speed, sliding: Math.max(this.sliding, pedals.handbrake) };
  }

  /** Brake and throttle together at a stop: the engine holds its revs and builds boost until the brake is let go. */
  private isLaunching(pedals: DriverInputs): boolean {
    const { gearbox, state } = this;
    return gearbox.mode !== 'clutch' && gearbox.gear === 1 && Math.abs(state.speed) < 0.3 && pedals.brake > 0.3 && pedals.throttle > 0.3;
  }

  /** Torque the clutch can carry with its pedal at a given height. It bites a little above halfway. */
  private clutchCapacity(pedal: number): number {
    const t = clamp((0.78 - pedal) / 0.5, 0, 1);
    return this.car.clutchTorque * t * t * (3 - 2 * t);
  }

  /** How a good driver's left foot would work the clutch when pulling away and stopping. */
  private automaticClutch(throttle: number, brake: number, ratio: number, usable: number): number {
    const { gearbox, driveline, engine, car } = this;
    if (gearbox.mode === 'clutch') return Infinity;
    const idle = car.engine.idleRpm;
    const input = (driveline.shaftSpeed * ratio) / RPM;
    const rpm = driveline.engineSpeed / RPM;
    if (input > idle * 1.25 && (driveline.locked || gearbox.settling || Math.abs(rpm - input) < 250 || rpm < input)) return Infinity;
    if (!engine.running) return 0;
    if (throttle < 0.02 || brake > 0.1) return input > idle * 1.1 ? Infinity : 0;
    const wanted = Math.max(engine.available, 60) * (1 + (rpm - launchRpm(throttle, car)) / 500);
    return clamp(wanted, 0, Math.min(usable, car.clutchTorque));
  }

  /** Most force the driven tires can pass on right now, after what cornering takes. `loose` ignores the cornering. */
  private driveGrip(loose: number): number {
    const { frontDrive } = this.car;
    const axle = (from: number) => {
      let grip = 0;
      for (let i = from; i < from + 2; i++) {
        const { tire } = this.chassis.wheels[i]!;
        grip += lerp(Math.sqrt(Math.max(tire.most * tire.most - tire.right * tire.right, 0)), tire.most, loose);
      }
      return grip;
    };
    let grip: number;
    if (frontDrive === 0) grip = axle(2);
    else if (frontDrive === 1) grip = axle(0);
    else {
      // The axle that gives up first sets the limit, unless the center holds the two together.
      const [front, rear] = [axle(0), axle(2)];
      grip = lerp(Math.min(front / frontDrive, rear / (1 - frontDrive)), front + rear, 0.6);
    }
    return Math.max(grip, this.car.massKg * 0.6);
  }

  /** Whether the engine turns this wheel. */
  private isDriven(i: number): boolean {
    const { frontDrive } = this.car;
    return i < 2 ? frontDrive > 0 : frontDrive < 1;
  }

  /** Torque that traction control lets the engine make. `loose` is how far the car is into a slide, 0 to 1. */
  private tractionLimit(usable: number, loose: number, ratio: number, throttle: number, capacity: number, rpm: number): number {
    const { driveline, gearbox, car, chassis, aids } = this;
    if (ratio === 0) return Infinity;
    // A slipping clutch lets the engine run away. Holding its revs down is part of pulling away well.
    if (!driveline.locked && gearbox.mode !== 'clutch' && !gearbox.settling) return Math.max(capacity, usable) + (launchRpm(throttle, car) + 200 - rpm) * 1.5;
    if (!aids.traction || gearbox.mode === 'clutch') return Infinity;
    // Part of the torque goes into spinning up the engine itself and never reaches the tires.
    const spinUp = (car.engine.inertia * Math.max(chassis.felt.forward, 0) * Math.abs(ratio)) / car.rollingRadius;
    let slip = 0;
    chassis.wheels.forEach(({ tire, surface }, i) => {
      if (this.isDriven(i)) slip = Math.max(slip, tire.along / (tire.spec.peakAlong * surface.slip));
    });
    const over = slip - lerp(CLEAN_SLIP, DRIFT_SLIP, loose);
    return (usable * lerp(1.04, 1.3, loose) + spinUp) * clamp(1 - over * 0.8, 0.1, 1.1);
  }

  /** The differentials turn both wheels of an axle, and both axles if they are driven, and hold on to whichever wants to run away. */
  private shareTorque(push: number, front: number, rear: number): void {
    const { center, frontDrive } = this.car;
    const [a, b, c, d] = this.chassis.wheels;
    let forFront = push * frontDrive;
    if (frontDrive > 0 && frontDrive < 1) {
      const most = center.preload + center.lock * Math.abs(push);
      forFront -= clamp((front - rear) * 520, -most, most);
    }
    this.shareAxle(forFront, a, b, frontDrive > 0);
    this.shareAxle(push - forFront, c, d, frontDrive < 1);
  }

  private shareAxle(push: number, left: Wheel, right: Wheel, driven: boolean): void {
    const { preload, lock } = this.car.differential;
    const most = driven ? preload + lock * Math.abs(push) : 0;
    const tie = clamp((left.speed - right.speed) * 320, -most, most);
    left.drive = push / 2 - tie;
    right.drive = push / 2 + tie;
  }

  private brake({ brake, handbrake }: DriverInputs): void {
    const { brakes } = this.car;
    const moving = this.aids.antiLock && Math.abs(this.state.speed) > 2;
    for (let i = 0; i < 4; i++) {
      const wheel = this.chassis.wheels[i]!;
      const { tire, radius } = wheel;
      const front = i < 2;
      let torque = brake * (front ? brakes.front : brakes.rear);
      if (moving) {
        // As much as the tire can pass on, and less as soon as it slips more than is any use.
        const most = tire.most * radius * clamp(1 + (ABS_SLIP - tire.strain) * 3.5, 0.08, 1.6);
        if (torque > most) torque = most * (1 + ABS_BUZZ * Math.sin(ABS_RATE * this.clock + i));
      }
      wheel.brake = torque + (front ? 0 : handbrake * brakes.hand);
    }
  }

  /** Calms a slide that swings, and pushes back once the car would go all the way around. */
  private catchSpin(): void {
    const { body, slope } = this.chassis;
    const { state } = this;
    const pace = Math.hypot(state.speed, state.sideways);
    if (pace < 6) return;
    // It works by braking single wheels, so it needs them on the ground.
    const holding = this.chassis.wheels.reduce((sum, wheel) => sum + (wheel.load > 0 ? 0.25 : 0), 0);
    if (holding < 0.5 || body.up.y < 0.3) return;
    const fast = smoothstep(CATCH_SLOW, CATCH_FAST, Math.abs(state.speed));
    // A pulled handbrake means the driver wants the car to come around.
    const wanted = holding * (1 - state.handbrake * (1 - fast));

    // How fast the car turns compared to its path.
    const swing = state.yawRate + (state.accelRight * Math.sign(state.speed)) / pace;
    let push = -swing * CALM_TORQUE * this.sliding;
    const nose = Math.atan2(state.sideways, Math.abs(state.speed));
    if (nose * state.yawRate > 0) {
      const { slow, fast: quick, unasked } = CATCH;
      const deep = this.asked ? smoothstep(lerp(slow.from, quick.from, fast), lerp(slow.to, quick.to, fast), Math.abs(nose)) : smoothstep(unasked.from, unasked.to, Math.abs(nose));
      push -= Math.sign(nose) * deep * CATCH_TORQUE * clamp(Math.abs(state.yawRate) * 1.5, 0.2, 1.6);
    }
    body.torque.x += slope.x * push * wanted;
    body.torque.y += slope.y * push * wanted;
    body.torque.z += slope.z * push * wanted;
  }

  /**
   * Holds the car down when two of its wheels leave the ground and it is about to roll over. No real car can do that for
   * itself. It is help for the driver, and gone without stability control.
   */
  private keepUpright(): void {
    const { body, wheels } = this.chassis;
    const lifted = wheels.reduce((n, wheel) => n + (wheel.load < LIFTED ? 1 : 0), 0);
    const sure = clamp(lifted - 1, 0, 1) * smoothstep(0.02, 0.3, body.up.y);
    if (sure === 0) return;
    // Tipped to the left is positive, like turning around the axis that points back.
    const tipped = body.right.y;
    const push = sure * clamp(UPRIGHT.spring * Math.sign(tipped) * Math.max(Math.abs(tipped) - UPRIGHT.from, 0) + UPRIGHT.damping * dot(body.spin, body.back), -UPRIGHT.most, UPRIGHT.most);
    body.torque.x -= body.back.x * push;
    body.torque.y -= body.back.y * push;
    body.torque.z -= body.back.z * push;
  }

  /** Copies what the car is doing into the state everyone reads. */
  private report(): void {
    const { state, engine, heat, gearbox, driveline, chassis } = this;
    const { body, slope, felt, wheels } = chassis;
    const { forward, right } = chassis.speeds(this.pace);
    chassis.middleInto(state.position);
    Object.assign(state.orientation, body.orientation);
    Object.assign(state.slope, slope);
    state.speed = Math.abs(forward) < 1e-4 ? 0 : forward;
    state.sideways = right;
    state.yawRate = body.spin.x * body.up.x + body.spin.y * body.up.y + body.spin.z * body.up.z;
    state.accelForward = felt.forward;
    state.accelRight = felt.right;
    state.pitch = -Math.asin(clamp(dot(body.back, slope), -1, 1));
    state.roll = Math.asin(clamp(dot(body.right, slope), -1, 1));
    for (let i = 0; i < 4; i++) {
      const [out, wheel] = [state.wheels[i]!, wheels[i]!];
      out.steer = wheel.steer;
      out.spin = wheel.spin;
      out.travel = wheel.travel;
      out.load = wheel.load;
      out.slip = wheel.tire.strain;
      out.loose = wheel.surface.loose;
      out.giving = wheel.surface.slip;
    }
    state.hit = chassis.crash.hit;
    state.rub = chassis.crash.rub;

    state.rpm = driveline.engineSpeed / RPM;
    state.throttle = engine.plate;
    state.clutch = this.clutchPedal;
    state.accelerator = this.lastInputs.throttle;
    state.boost = engine.boost;
    state.turboSpeed = engine.turboSpeed;
    state.torque = engine.torque;
    state.coolant = heat.coolant;
    state.oil = heat.oil;
    state.oilPressure = heat.oilPressure;
    state.fuel = heat.fuelShare;
    state.blowOff = engine.blowOff;
    state.clunk = driveline.clunk;
    state.health = engine.health;
    state.gear = gearbox.gear;
    Object.assign(state.shift, gearbox.shift);
    state.mode = gearbox.mode;
    state.running = engine.running;
    state.cranking = engine.cranking;
    state.limiting = engine.limiting;
    state.refused = gearbox.refused > 0;
  }
}

/** Engine speed at which the clutch comes in when pulling away: gentle on light throttle, high when floored. */
function launchRpm(throttle: number, { engine }: CarSpec): number {
  return engine.idleRpm + 500 + (engine.launchRpm + 200 - engine.idleRpm - 500) * throttle;
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
