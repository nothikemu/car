import { clamp, moveToward, quatFromAngles } from '../core/math';
import { Body } from './body';
import type { CarSpec } from './car-spec';
import type { DriverInputs } from './driver-inputs';
import { Driveline } from './driveline';
import { Engine } from './engine';
import { EngineHeat } from './engine-heat';
import { Gearbox, type ShiftMode } from './gearbox';
import { copyVehicleState, createVehicleState, type VehicleState } from './vehicle-state';

const G = 9.80665;
const AIR_DENSITY = 1.2;
const RPM = (2 * Math.PI) / 60;

/** Grip for braking and cornering in g. Stand-ins until Milestone 3's tire model. */
const BRAKE_GRIP = 1.25;
const CORNER_GRIP = 1.1;
/** How quickly the car takes up a new turning rate, in seconds. */
const YAW_LAG = 0.1;

/** Turning parts add to the mass the engine has to move. */
const ROTATING_MASS = 1.03;

const REVERSE_DELAY = 0.35;
const REVERSE_TOP_SPEED = 12;
/** Backing up needs a light foot, and an on/off key does not have one. */
const REVERSE_PEDAL = 0.4;

/** Engine speed that launch control holds with brake and throttle down, in rpm. */
const LAUNCH_RPM = 3800;

/**
 * The car. Its powertrain is a full simulation; its cornering is still Milestone 1's stand-in, which Milestone 3
 * replaces with tires and suspension.
 */
export class Vehicle {
  readonly state: VehicleState = createVehicleState();
  readonly engine: Engine;
  readonly heat = new EngineHeat();
  readonly gearbox: Gearbox;
  private readonly body: Body;
  private readonly driveline: Driveline;

  /** Ground position of the middle of the rear axle, which always moves straight along the car's heading. */
  private rearX = 0;
  private rearZ = 0;
  private heading = 0;
  private stoppedOnBrake = 0;
  private smoothAccel = 0;
  private clutchPedal = 0;
  private readonly lastInputs: DriverInputs = { throttle: 0, brake: 0, steer: 0, clutch: 0 };

  constructor(readonly car: CarSpec) {
    this.engine = new Engine(car.engine);
    this.gearbox = new Gearbox(car);
    this.body = new Body(car);
    this.driveline = new Driveline(car.engine.inertia);
    this.engine.startRunning();
    this.reset(0, 0, 0);
  }

  /** Puts the car somewhere, moving straight ahead at `speed`, in a fitting gear. The engine stays as it is. */
  reset(x: number, z: number, heading: number, speed = 0): void {
    this.heading = heading;
    this.stoppedOnBrake = this.smoothAccel = this.clutchPedal = 0;
    this.rearX = x + (Math.sin(heading) * this.car.wheelbase) / 2;
    this.rearZ = z + (Math.cos(heading) * this.car.wheelbase) / 2;

    copyVehicleState(this.state, createVehicleState());
    this.state.speed = speed;
    this.gearbox.put(speed > 1 ? this.gearbox.gearFor(speed) : this.gearbox.mode === 'clutch' ? 0 : 1);
    const wheelSpeed = speed / this.car.rollingRadius;
    const rolling = speed > 1;
    const idle = this.engine.running ? this.car.engine.idleRpm * RPM : 0;
    this.driveline.settle(rolling ? wheelSpeed * this.gearbox.ratio() : idle, wheelSpeed, rolling);
    this.body.settle(0);
    this.place(x, z);
    this.report();
  }

  /** A sound, running engine with fuel in the tank. */
  repair(): void {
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
    const { shift, gear, mode } = this.gearbox;
    if (mode === 'automatic') {
      // Neutral and reverse belong to the automatic. A driver's own shift holds for a few seconds.
      if (gear + step < 1) return;
      this.gearbox.handsOff = 3.5;
    }
    this.selectGear((shift.active ? shift.to : gear) + step);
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
    const { state, gearbox, engine, driveline, car } = this;
    const pedals = this.readPedals(dt, inputs);

    const demand = gearbox.step(dt, this.driving(pedals));
    this.clutchPedal = demand.clutch;
    const ratio = gearbox.ratio();
    const grip = this.driveGrip();
    // Torque at the crankshaft that would take the driven tires to their limit in this gear.
    const usable = ratio === 0 ? Infinity : (grip * car.rollingRadius) / (Math.abs(ratio) * 0.88);

    const launching = this.isLaunching(pedals);
    const capacity = launching ? 0 : Math.min(this.clutchCapacity(demand.clutch), this.automaticClutch(demand.throttle, pedals.brake, ratio, usable));
    const rpm = driveline.engineSpeed / RPM;
    // Part of the torque goes into spinning up the engine itself and never reaches the tires.
    const spinUp = (car.engine.inertia * Math.max(this.smoothAccel, 0) * Math.abs(ratio)) / car.rollingRadius;
    let limit = usable * 1.01 + spinUp;
    if (launching) limit = (LAUNCH_RPM - rpm) * 1.5;
    else if (!driveline.locked && gearbox.mode !== 'clutch' && !gearbox.settling && ratio !== 0) limit = Math.max(capacity, usable) + (launchRpm(demand.throttle) + 200 - rpm) * 1.5;

    if (this.heat.fuel === 0) engine.stop();
    const torque = engine.step(dt, demand.throttle, driveline.engineSpeed, limit);
    const wheelTorque = driveline.step(dt, torque, capacity, ratio, state.speed / car.rollingRadius);

    this.changeSpeed(dt, clamp(wheelTorque / car.rollingRadius, -grip, grip), pedals.brake);
    this.turn(dt, clamp(inputs.steer, -1, 1));
    state.trip += Math.abs(state.speed) * dt;
    this.body.step(dt, state.trip, state.accelForward, state.accelRight);
    this.move(dt);
    this.heat.step(dt, {
      power: torque * driveline.engineSpeed,
      rpm: driveline.engineSpeed / RPM,
      running: engine.running,
      airSpeed: Math.abs(state.speed),
    });

    state.traction = !launching && driveline.locked && engine.held;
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

    if (gearbox.mode === 'automatic') {
      const stopped = Math.abs(state.speed) < 0.05;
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
    }

    this.lastInputs.throttle = throttle;
    this.lastInputs.brake = brake;
    this.lastInputs.clutch = gearbox.mode === 'clutch' ? clamp(inputs.clutch, 0, 1) : 0;
    return this.lastInputs;
  }

  private driving(pedals: DriverInputs) {
    return { ...pedals, engineSpeed: this.driveline.engineSpeed, speed: this.state.speed };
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
    const wanted = Math.max(engine.available, 60) * (1 + (rpm - launchRpm(throttle)) / 500);
    return clamp(wanted, 0, Math.min(usable * 1.02, car.clutchTorque));
  }

  /** Most force the rear tires can pass on right now. */
  private driveGrip(): number {
    const { car, state } = this;
    const weight = car.massKg * G * (1 - car.frontWeight);
    const shifted = (car.massKg * this.smoothAccel * car.massHeight) / car.wheelbase;
    const pressed = 0.5 * AIR_DENSITY * car.liftArea * state.speed * state.speed * 0.55;
    // Grip used for cornering is not there for driving.
    const corner = clamp(state.accelRight / (car.tireGrip * G), -0.98, 0.98);
    return car.tireGrip * Math.max(weight + shifted + pressed, 0) * Math.sqrt(1 - corner * corner);
  }

  private changeSpeed(dt: number, push: number, brake: number): void {
    const { car, state } = this;
    const mass = car.massKg * ROTATING_MASS;
    const before = state.speed;
    const drag = 0.5 * AIR_DENSITY * car.dragArea * before * before;
    const rolling = car.rollingResistance * car.massKg * G;
    const resisting = (drag + rolling) / mass + brake * BRAKE_GRIP * G;

    // Resistance can stop the car but never push it, so it moves the speed toward zero and no further.
    state.speed = moveToward(before + (push / mass) * dt, 0, resisting * dt);
    state.accelForward = (state.speed - before) / dt;
    state.brake = brake;
    this.smoothAccel += (state.accelForward - this.smoothAccel) * (1 - Math.exp(-dt / 0.03));
  }

  private turn(dt: number, steer: number): void {
    const { car, state } = this;
    const v = state.speed;

    state.steeringWheel = -steer * car.steeringLock;
    const angle = state.steeringWheel / car.steeringRatio;

    const wanted = (v * Math.tan(angle)) / (car.wheelbase + car.understeer * v * v);
    const most = (CORNER_GRIP * G) / Math.max(Math.abs(v), 0.1);

    state.yawRate += (wanted - state.yawRate) * (1 - Math.exp(-dt / YAW_LAG));
    state.yawRate = clamp(state.yawRate, -most, most);
    state.accelRight = -v * state.yawRate;
  }

  private move(dt: number): void {
    const { car, state } = this;
    const v = state.speed;
    const r = state.yawRate;

    const middle = this.heading + (r * dt) / 2;
    this.rearX -= Math.sin(middle) * v * dt;
    this.rearZ -= Math.cos(middle) * v * dt;
    this.heading += r * dt;

    const half = car.wheelbase / 2;
    this.place(this.rearX - Math.sin(this.heading) * half, this.rearZ - Math.cos(this.heading) * half);

    const angle = state.steeringWheel / car.steeringRatio;
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const side = i % 2 === 0 ? -1 : 1;
      const right = (side * (front ? car.trackFront : car.trackRear)) / 2;
      const steer = front ? angle : 0;
      // Speed of the ground under this wheel, along the direction the wheel points.
      const rolling = (v + r * right) * Math.cos(steer) + (front ? r * car.wheelbase : 0) * Math.sin(steer);
      const wheel = state.wheels[i]!;
      wheel.steer = steer;
      wheel.spin += (rolling / car.rollingRadius) * dt;
    }
  }

  /** Puts the body over a spot on the ground, leaning as its springs say, with the wheels kept on the road. */
  private place(x: number, z: number): void {
    const { car, state, body } = this;
    const { heave, pitch, roll } = body;
    state.position.x = x;
    state.position.y = heave;
    state.position.z = z;
    state.pitch = pitch;
    state.roll = roll;
    quatFromAngles(state.orientation, this.heading, pitch, roll);
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const right = ((i % 2 === 0 ? -1 : 1) * (front ? car.trackFront : car.trackRear)) / 2;
      const ahead = (front ? 1 : -1) * (car.wheelbase / 2);
      state.wheels[i]!.travel = body.roadUnder(front, right) - heave - right * Math.sin(roll) - ahead * Math.sin(pitch);
    }
  }

  /** Copies what the powertrain is doing into the state everyone reads. */
  private report(): void {
    const { state, engine, heat, gearbox, driveline } = this;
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
function launchRpm(throttle: number): number {
  return 1350 + 2650 * throttle;
}
