import { Matrix4, Vector3 } from 'three';

/**
 * Where the elbow goes when the hand is at `wrist`. The arm bends toward `pole`. If the hand is out of reach the arm
 * is straight and falls short.
 */
export function bendArm(shoulder: Vector3, wrist: Vector3, upper: number, fore: number, pole: Vector3, out = new Vector3()): Vector3 {
  const reach = out.copy(wrist).sub(shoulder);
  const distance = Math.max(reach.length(), 1e-6);
  const ahead = reach.divideScalar(distance);
  // Along the line from shoulder to hand, how far down it the elbow lies.
  const span = Math.min(distance, upper + fore);
  const along = Math.min((upper * upper - fore * fore + span * span) / (2 * span), upper);
  const aside = Math.sqrt(Math.max(upper * upper - along * along, 0));
  const [dx, dy, dz] = [ahead.x, ahead.y, ahead.z];
  const lean = pole.x * dx + pole.y * dy + pole.z * dz;
  const side = new Vector3(pole.x - dx * lean, pole.y - dy * lean, pole.z - dz * lean).normalize();
  return out.set(dx, dy, dz).multiplyScalar(along).addScaledVector(side, aside).add(shoulder);
}

/** An arm at one moment. `thumb` points across the wrist toward the thumb, and `pole` the way the elbow drops. */
export interface ArmPose {
  shoulder: Vector3;
  elbow: Vector3;
  wrist: Vector3;
  thumb: Vector3;
  pole: Vector3;
}

/**
 * Places what a sleeve hangs on: the wrist, which turns with the hand, the forearm, and the upper arm. The last two turn
 * only about the elbow's hinge, so a turned wrist twists the cloth between them, as it does in life.
 */
export function placeBones({ shoulder, elbow, wrist, thumb, pole }: ArmPose, bones: readonly [Matrix4, Matrix4, Matrix4]): void {
  const hinge = scratch.hinge.copy(shoulder).sub(wrist).cross(pole);
  const fore = scratch.fore.copy(elbow).sub(wrist).normalize();
  const upper = scratch.upper.copy(shoulder).sub(elbow).normalize();
  frame(bones[0], wrist, fore, thumb);
  frame(bones[1], elbow, fore, hinge);
  frame(bones[2], shoulder, upper, hinge);
}

const scratch = { hinge: new Vector3(), fore: new Vector3(), upper: new Vector3(), x: new Vector3(), z: new Vector3() };

/** A frame at `origin` whose Y runs along the arm and whose Z is as close to `toward` as that allows. */
export function frame(out: Matrix4, origin: Vector3, along: Vector3, toward: Vector3): void {
  const z = scratch.z.copy(toward).addScaledVector(along, -toward.dot(along)).normalize();
  out.makeBasis(scratch.x.crossVectors(along, z), along, z).setPosition(origin);
}
