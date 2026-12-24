import { clamp } from '../core/math';

/** Turning mass of the gearbox input shaft, and of everything between the gearbox and the wheels, in kg m². */
const INPUT_INERTIA = 0.025;
const OUTPUT_INERTIA = 0.9;
/** Stiffness of the shafts, seen from the wheels: about 14 degrees of wind-up under full torque in first. */
const STIFFNESS = 20_000;
const DAMPING = 150;
/** Free play each way before gears and joints touch, in radians at the wheels. */
const LASH = 0.012;
const EFFICIENCY = 0.88;

/**
 * Everything between the crankshaft and the road wheels: a clutch that grips or slips, a gear, and a long shaft that
 * winds up like a spring and has a little slack in it. The spring makes the car shunt when the driver stamps on or off
 * the gas, and the slack makes it clunk.
 */
export class Driveline {
  /** Crankshaft speed in rad/s. */
  engineSpeed = 0;
  /** Speed of the shafts at the differential, in rad/s as the wheels would turn. */
  shaftSpeed = 0;
  /** The clutch holds without slipping. */
  locked = false;
  /** Strength of the last knock from the slack being taken up, 0 to 1. Fades within a tenth of a second. */
  clunk = 0;

  private twist = 0;
  private touching = false;

  constructor(private readonly engineInertia: number) {}

  /** Sets every part turning together, with no wind-up. */
  settle(engineSpeed: number, wheelSpeed: number, locked: boolean): void {
    this.engineSpeed = engineSpeed;
    this.shaftSpeed = wheelSpeed;
    this.locked = locked;
    this.twist = this.clunk = 0;
    this.touching = false;
  }

  /**
   * Advances by `dt`. `capacity` is the most torque the clutch can carry and `ratio` the total gear ratio, zero in
   * neutral and negative in reverse. Returns the torque on the driven wheels.
   */
  step(dt: number, engineTorque: number, capacity: number, ratio: number, wheelSpeed: number): number {
    const shaft = this.shaftTorque(dt, wheelSpeed);

    if (ratio === 0) {
      this.locked = false;
      this.engineSpeed += (engineTorque / this.engineInertia) * dt;
      this.shaftSpeed -= (shaft / OUTPUT_INERTIA) * dt;
    } else {
      // Losses always work against whichever side is doing the pushing.
      const load = (shaft / ratio) * (shaft * this.shaftSpeed > 0 ? 1 / EFFICIENCY : EFFICIENCY);
      this.clutch(dt, engineTorque, capacity, load, INPUT_INERTIA + OUTPUT_INERTIA / (ratio * ratio), ratio);
    }

    if (this.engineSpeed < 0) {
      this.engineSpeed = 0;
      this.locked = false;
    }
    this.twist += (this.shaftSpeed - wheelSpeed) * dt;
    return shaft;
  }

  private clutch(dt: number, torque: number, capacity: number, load: number, inertia: number, ratio: number): void {
    const own = this.engineInertia;
    const together = (torque - load) / (own + inertia);

    if (this.locked) {
      if (Math.abs(torque - own * together) <= capacity) {
        this.engineSpeed = this.shaftSpeed * ratio + together * dt;
        this.shaftSpeed = this.engineSpeed / ratio;
        return;
      }
      this.locked = false;
    }

    const input = this.shaftSpeed * ratio;
    const slip = this.engineSpeed - input;
    const drag = capacity * (slip === 0 ? Math.sign(torque - load) : Math.sign(slip));
    const engine = this.engineSpeed + ((torque - drag) / own) * dt;
    const shaft = input + ((drag - load) / inertia) * dt;

    if (capacity > 0 && (engine - shaft) * slip <= 0) {
      // Both sides met during this step: from here on they turn as one.
      const speed = (own * this.engineSpeed + inertia * input + (torque - load) * dt) / (own + inertia);
      this.engineSpeed = speed;
      this.shaftSpeed = speed / ratio;
      this.locked = true;
    } else {
      this.engineSpeed = engine;
      this.shaftSpeed = shaft / ratio;
    }
  }

  private shaftTorque(dt: number, wheelSpeed: number): number {
    this.clunk *= Math.exp(-dt / 0.035);
    const side = Math.sign(this.twist);
    const wound = Math.abs(this.twist) - LASH;
    const relative = this.shaftSpeed - wheelSpeed;

    if (wound <= 0) {
      this.touching = false;
      return 0;
    }
    if (!this.touching) this.clunk = Math.max(this.clunk, clamp(Math.abs(relative) / 2.5, 0, 1));
    this.touching = true;
    const torque = side * STIFFNESS * wound + DAMPING * relative;
    return torque * side > 0 ? torque : 0;
  }
}
