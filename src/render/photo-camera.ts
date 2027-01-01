import { clamp, headingOf, type Vec3 } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';

/** Height of a full-frame negative in meters, which turns a focal length into an angle. */
const NEGATIVE = 0.024;
const PER_PIXEL = 0.0042;
/** From almost straight below to straight above, in radians. */
const PITCH = [-0.42, 1.5] as const;
const AWAY = [0.5, 60] as const;
/** The farthest one can walk from the car, in meters, and the closest the camera comes to the ground. */
const LEASH = 45;
const ABOVE = 0.14;

/** What a photographer sets before pressing the button. */
export interface PhotoSettings {
  /** Focal length in millimeters. */
  lens: number;
  /** The f-number: small for a blurred background, large for everything sharp. */
  aperture: number;
  /** Seconds the shutter stays open. */
  shutter: number;
  /** Stops brighter or darker. */
  light: number;
  /** Degrees. */
  tilt: number;
}

export const createPhotoSettings = (): PhotoSettings => ({ lens: 55, aperture: 2.8, shutter: 1 / 60, light: 0, tilt: 0 });

/** A camera on an invisible arm around a point that one can walk with. */
export class PhotoCamera {
  readonly position: Vec3 = { x: 0, y: 0, z: 0 };
  readonly target: Vec3 = { x: 0, y: 0, z: 0 };
  readonly settings = createPhotoSettings();
  /** Meters to what is sharp. */
  focus = 6;
  /** Changes whenever the picture does. */
  version = 0;
  private yaw = 0.7;
  private pitch = 0.1;
  private away = 6.5;
  /** Where the point is that it turns around, from the middle of the car. */
  private readonly walked: Vec3 = { x: 0, y: 0, z: 0 };
  /** Whether the focus stays on the car. */
  private onCar = true;

  constructor(private readonly heightAt: (x: number, z: number, near: number) => number) {}

  /** Starts at the front corner of the car, or behind it. */
  reset(size: { halfLength: number }): void {
    Object.assign(this.walked, { x: 0, y: 0, z: 0 });
    Object.assign(this.settings, createPhotoSettings());
    [this.yaw, this.pitch, this.away, this.onCar] = [0.62, 0.09, size.halfLength * 3.4, true];
    this.version++;
  }

  /** Vertical angle of view in degrees. */
  get fov(): number {
    return (2 * Math.atan(NEGATIVE / 2 / (this.settings.lens / 1000)) * 180) / Math.PI;
  }

  get roll(): number {
    return (this.settings.tilt * Math.PI) / 180;
  }

  /** Radius of the opening of the lens in meters, which decides how blurred things out of focus are. */
  get opening(): number {
    return this.settings.lens / 1000 / this.settings.aperture / 2;
  }

  turn(dx: number, dy: number): void {
    // A long lens wants a steady hand.
    const steady = clamp(this.fov / 40, 0.2, 1);
    this.yaw -= dx * PER_PIXEL * steady;
    this.pitch = clamp(this.pitch + dy * PER_PIXEL * steady, ...PITCH);
    this.version++;
  }

  zoom(by: number): void {
    this.away = clamp(this.away * Math.exp(by), ...AWAY);
    this.version++;
  }

  /** Walks to the right, up and ahead as the camera sees it, in meters. */
  walk(right: number, up: number, ahead: number): void {
    if (right === 0 && up === 0 && ahead === 0) return;
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    const { walked } = this;
    walked.x += right * cos - ahead * sin;
    walked.z += -right * sin - ahead * cos;
    walked.y = clamp(walked.y + up, -2, 25);
    const far = Math.hypot(walked.x, walked.z);
    if (far > LEASH) {
      walked.x *= LEASH / far;
      walked.z *= LEASH / far;
    }
    this.version++;
  }

  set(settings: Partial<PhotoSettings>): void {
    Object.assign(this.settings, settings);
    this.version++;
  }

  /** Makes something that many meters away sharp. Null goes back to the car. */
  focusOn(meters: number | null): void {
    this.onCar = meters === null;
    if (meters !== null) this.focus = clamp(meters, 0.3, 5000);
    this.version++;
  }

  /** Call each frame. The car stands still, but its place may change before the first picture. */
  update({ position: p, orientation }: VehicleState, { height }: { height: number }): void {
    const { walked, target, position } = this;
    const turned = headingOf(orientation) + Math.PI + this.yaw;
    // The arm turns with the car's heading, so that "the front corner" is the same for every car.
    const [sin, cos] = [Math.sin(turned - this.yaw), Math.cos(turned - this.yaw)];
    const middle = height * 0.42;
    target.x = p.x + walked.x * cos + walked.z * sin;
    target.z = p.z - walked.x * sin + walked.z * cos;
    target.y = p.y + middle + walked.y;
    const flat = Math.cos(this.pitch) * this.away;
    position.x = target.x + Math.sin(turned) * flat;
    position.z = target.z + Math.cos(turned) * flat;
    position.y = target.y + Math.sin(this.pitch) * this.away;
    position.y = Math.max(position.y, this.heightAt(position.x, position.z, position.y) + ABOVE);
    if (this.onCar) {
      // The near side of the car, rather than its middle.
      const away = Math.hypot(p.x - position.x, p.y + middle - position.y, p.z - position.z);
      this.focus = Math.max(away - 1.1, 0.4);
    }
  }
}
