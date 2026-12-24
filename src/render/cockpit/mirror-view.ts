import { Matrix4, Vector3 } from 'three';
import type { MirrorPane } from './model';

export interface MirrorView {
  /** Where the camera for the mirror's picture stands and points, in the car's frame. */
  place: Matrix4;
  /** The pane as that camera sees it, at a distance of `near`. */
  window: { left: number; right: number; top: number; bottom: number; near: number };
}

/**
 * The view in a mirror is what an eye behind the glass would see through it, as far behind as the real one is in front.
 * A mirror that bulges shows more, as if that eye stood closer.
 */
export function mirrorView({ center, axes, size }: MirrorPane, eye: Vector3, bulge: number): MirrorView {
  const middle = new Vector3(...center);
  const [right, up, out] = axes.map((axis) => new Vector3(...axis)) as [Vector3, Vector3, Vector3];
  const from = eye.clone().sub(middle);
  const behind = from.addScaledVector(out, -2 * from.dot(out)).divideScalar(bulge);

  // It looks out through the glass, so its right is the driver's left.
  const place = new Matrix4().makeBasis(right.clone().negate(), up, out.clone().negate()).setPosition(middle.clone().add(behind));
  const near = -behind.dot(out);
  const [x, y] = [behind.dot(right), -behind.dot(up)];
  const [w, h] = [size[0] / 2, size[1] / 2];
  return { place, window: { left: x - w, right: x + w, top: y + h, bottom: y - h, near } };
}
