import { Vector3 } from 'three';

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
