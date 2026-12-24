/**
 * Where the renderer's coordinates start, in world meters.
 *
 * Graphics hardware rounds positions to about seven digits, which shows as trembling a few kilometers out. So the
 * scene is drawn relative to a point that hops along with the car. It moves in whole steps of 480 m, and every
 * repeating pattern in the world repeats on a distance that divides 480 m, so a hop cannot be seen.
 */
export class WorldOrigin {
  x = 0;
  z = 0;

  constructor(readonly step = 480) {}

  /** Moves the origin if the given point has strayed too far from it. Returns whether it moved. */
  update(focusX: number, focusZ: number): boolean {
    if (Math.abs(focusX - this.x) <= this.step && Math.abs(focusZ - this.z) <= this.step) return false;
    this.x = Math.round(focusX / this.step) * this.step;
    this.z = Math.round(focusZ / this.step) * this.step;
    return true;
  }
}
