import { Matrix4, Vector3 } from 'three';
import { clamp, smoothstep } from '../../core/math';
import type { VehicleState } from '../../sim/vehicle-state';
import { bendArm, frame } from './arm';

export type PedalName = 'throttle' | 'brake' | 'clutch';

/** One foot: 0 at its usual pedal or rest, 1 at the other one, and how far it lifts on the way between them. */
interface FootPlace {
  across: number;
  lift: number;
}

/** Seconds from one pedal to the other. */
const STEP_TIME = 0.15;
/** The right foot stays over the brake for this long after letting it go, the left one over the clutch. */
const HOVER = 0.7;

/** Where the feet are and how far the pedals are down, for the picture. Reads the car's state and nothing else. */
export class Feet {
  readonly right: FootPlace = { across: 0, lift: 0 };
  readonly left: FootPlace = { across: 0, lift: 0 };
  /** 0 up, 1 on the floor. */
  readonly pedals: Record<PedalName, number> = { throttle: 0, brake: 0, clutch: 0 };
  private way = { right: 0, left: 0 };
  private waiting = { right: 0, left: 0 };

  update(dt: number, state: VehicleState): void {
    const { pedals, right, left } = this;
    const braking = state.brake > 0.02;
    const pushing = state.accelerator > 0.02;
    // Only a gear lever comes with work for the left foot. Otherwise the car sees to the clutch itself.
    const byHand = state.mode === 'manual' || state.mode === 'clutch';
    const clutching = byHand && (state.shift.active || state.clutch > 0.02);

    this.walk('right', dt, braking, pushing);
    this.walk('left', dt, clutching, false);
    // A pedal moves once there is a foot on it.
    pedals.throttle = state.accelerator * smoothstep(0.35, 0, right.across);
    pedals.brake = state.brake * smoothstep(0.65, 1, right.across);
    pedals.clutch = byHand ? state.clutch * smoothstep(0.65, 1, left.across) : 0;
  }

  private walk(foot: 'right' | 'left', dt: number, there: boolean, back: boolean): void {
    this.waiting[foot] = there ? HOVER : back ? 0 : Math.max(0, this.waiting[foot] - dt);
    const goal = there || this.waiting[foot] > 0 ? 1 : 0;
    const way = (this.way[foot] = clamp(this.way[foot] + ((goal ? 1 : -1) * dt) / STEP_TIME, 0, 1));
    this[foot].across = way * way * (3 - 2 * way);
    this[foot].lift = Math.sin(Math.PI * way);
  }
}

const SEAT_X = -0.37;
/** From the middle of the seat, right, up and back. As in LEGS and SHOES of models/cockpit. */
const at = (x: number, y: number, z: number) => new Vector3(SEAT_X + x, y, z);

interface LegShape {
  hip: Vector3;
  knee: Vector3;
  ankle: Vector3;
  heel: Vector3;
  /** What the foot does to get to its other pedal: the heel shifts sideways, and the toes turn, counterclockwise from above. */
  shift: number;
  turn: number;
}

export const LEGS: Record<'right' | 'left', LegShape> = {
  right: { hip: at(0.1, 0.5, 0.62), knee: at(0.113, 0.565, 0.03), ankle: at(0.108, 0.325, -0.41), heel: at(0.108, 0.258, -0.4), shift: -0.045, turn: 0.24 },
  left: { hip: at(-0.115, 0.5, 0.62), knee: at(-0.146, 0.576, 0.03), ankle: at(-0.188, 0.338, -0.41), heel: at(-0.188, 0.278, -0.402), shift: 0.055, turn: -0.21 },
};

/** How far each pedal swings on its hinge when it is all the way down, in radians. */
export const SWING: Record<PedalName, number> = { throttle: 0.25, brake: 0.16, clutch: 0.36 };
/** The foot turns on its heel by this share of the pedal's swing, which keeps the sole on the pad. */
const FOLLOW = 0.86;
const LIFT_TOES = 0.2;
const LIFT_HEEL = 0.014;

/** Bones of one leg: thigh, shin and foot. */
export type LegBones = readonly [Matrix4, Matrix4, Matrix4];

const ACROSS = new Vector3(1, 0, 0);

/** Places a leg whose foot is at `place` and has swung its pedal by `swing` radians. */
export function placeLeg(leg: LegShape, { across, lift }: FootPlace, swing: number, [thigh, shin, foot]: LegBones): void {
  const { hip, knee, ankle, heel, shift, turn } = leg;
  const toHeel = scratch.a.makeTranslation(-heel.x, -heel.y, -heel.z);
  const turned = scratch.b.makeRotationY(turn * across).multiply(scratch.c.makeRotationX(lift * LIFT_TOES - swing * FOLLOW));
  foot.makeTranslation(heel.x + shift * across, heel.y + LIFT_HEEL * lift, heel.z).multiply(turned).multiply(toHeel);

  const joint = scratch.ankle.copy(ankle).applyMatrix4(foot);
  const upward = scratch.pole.copy(knee).sub(hip);
  const bent = bendArm(hip, joint, hip.distanceTo(knee), knee.distanceTo(ankle), upward, scratch.knee);
  frame(thigh, hip, scratch.along.copy(bent).sub(hip).normalize(), ACROSS);
  frame(shin, bent, scratch.along.copy(joint).sub(bent).normalize(), ACROSS);
}

/** How much a point of the trousers, at rest, follows the thigh, the shin and the foot. */
export function trouserShares(leg: LegShape, z: number): [number, number, number] {
  const below = smoothstep(leg.knee.z + 0.09, leg.knee.z - 0.09, z);
  const cuff = 0.45 * smoothstep(leg.ankle.z + 0.06, leg.ankle.z, z);
  return [1 - below, below - cuff, cuff];
}

const scratch = { a: new Matrix4(), b: new Matrix4(), c: new Matrix4(), ankle: new Vector3(), knee: new Vector3(), pole: new Vector3(), along: new Vector3() };
