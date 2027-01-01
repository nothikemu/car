import { clamp, headingOf, type Vec3 } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';

/** Radians per second that the view walks around the car by itself, and seconds it waits after the player has turned it. */
const STROLL = 0.09;
const PATIENCE = 4;
const PER_PIXEL = 0.006;
/** How eagerly the view follows, in 1/s. */
const EASE = 7;
const LOW = 0.02;
const HIGH = 0.9;

/** Walks around a car that stands still, for looking at it. Dragging turns it, the wheel goes closer. */
export class ShowCamera {
  readonly position: Vec3 = { x: 0, y: 0, z: 0 };
  readonly target: Vec3 = { x: 0, y: 0, z: 0 };
  fov = 34;
  /** Share of the picture's width, from the left, that something lies over. The car moves to the middle of the rest. */
  covered = 0;
  /** Width of the picture divided by its height. */
  aspect = 1.78;
  private readonly wanted = { yaw: 0.65, pitch: 0.12, away: 1 };
  private readonly now = { yaw: 0.65, pitch: 0.12, away: 1 };
  private untouched = PATIENCE;

  constructor(private readonly heightAt: (x: number, z: number, near: number) => number) {}

  /** Looks at the car's front corner again. */
  reset(): void {
    Object.assign(this.wanted, { yaw: 0.65, pitch: 0.12, away: 1 });
    Object.assign(this.now, { yaw: 0.25, pitch: 0.2, away: 1.25 });
    this.untouched = PATIENCE;
  }

  turn(dx: number, dy: number): void {
    this.wanted.yaw -= dx * PER_PIXEL;
    this.wanted.pitch = clamp(this.wanted.pitch + dy * PER_PIXEL * 0.7, LOW, HIGH);
    this.untouched = 0;
  }

  zoom(by: number): void {
    this.wanted.away = clamp(this.wanted.away * Math.exp(by), 0.55, 1.7);
  }

  /** `size` is the car's: a truck needs more distance than a hatchback. */
  update(dt: number, { position: p, orientation }: VehicleState, size: { halfLength: number; height: number }): void {
    const { wanted, now } = this;
    this.untouched += dt;
    if (this.untouched > PATIENCE) wanted.yaw += STROLL * dt;
    const share = 1 - Math.exp(-EASE * dt);
    for (const key of ['yaw', 'pitch', 'away'] as const) now[key] += (wanted[key] - now[key]) * share;

    // Far enough that the whole side fits beside what covers the picture.
    const free = Math.max(this.aspect * (1 - this.covered), 0.7);
    const away = Math.max((size.halfLength * 2.25) / (Math.tan((this.fov * Math.PI) / 360) * free * 2), size.height * 3.4) * now.away;
    // From ahead of the car and to its side.
    const angle = headingOf(orientation) + Math.PI + now.yaw;
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    const middle = p.y + size.height * 0.34;
    const flat = Math.cos(now.pitch) * away;
    // A step to the side, so that the car stands beside whatever covers the picture.
    const across = Math.tan((this.fov * Math.PI) / 360) * away * this.aspect * this.covered;
    const [sx, sz] = [cos * across, -sin * across];
    Object.assign(this.target, { x: p.x - sx, y: middle, z: p.z - sz });
    const [x, z] = [p.x + sin * flat - sx, p.z + cos * flat - sz];
    const y = Math.max(middle + Math.sin(now.pitch) * away, this.heightAt(x, z, p.y + 2) + 0.35);
    Object.assign(this.position, { x, y, z });
  }
}
