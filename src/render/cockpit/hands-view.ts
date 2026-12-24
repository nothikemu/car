import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  DetachedBindMode,
  DynamicDrawUsage,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Vector2,
  Vector3,
  type Material,
} from 'three/webgpu';
import { smoothstep } from '../../core/math';
import { Spring } from '../../core/spring';
import { bendArm, placeBones, type ArmPose } from './arm';
import { rimCenter, type Cloth, type HandsModel, type PoseName, type Root } from './hands-model';
import { CABIN_LAYER, SHADE_LAYER } from './light';
import type { HandPlace } from './steering-hands';

const JOINTS = 26;
const FOREARM = 25;
/** Joints of the index and middle finger, which pull the paddles. */
const PULLERS = new Set([6, 7, 8, 9, 11, 12, 13, 14]);

/** The left arm mirrors the right one about the middle of the seat. */
const SEAT_X = -0.37;

/** How far a hand comes off the rim while it moves to a new grip: toward the driver, more so in front of the hub, and outward. */
const LIFT_BACK = 0.045;
const LIFT_OVER_HUB = 0.05;
const LIFT_OUT = 0.018;

/** How far the elbow swings out as the hand goes up by a hand's length, and tucks in as it goes down. */
const ELBOW_OUT = new Vector3(0.6, 0.4, 0);
const ELBOW_IN = new Vector3(-0.12, 0, 0.2);
const HAND_HEIGHT = 0.16;
/** The shoulder gives by this share of the way the hand goes, up to this many meters. */
const SHOULDER_GIVE = 0.1;
const SHOULDER_MOST = 0.02;
/** Elbow and shoulder follow the hand on a spring, in 1/s, and swing past a little. */
const FOLLOW = 13;
const FOLLOW_DAMPING = 0.72;

/** Leaves and arrives without a jerk, like a reaching hand. */
const reachOut = (t: number) => t * t * t * (t * (6 * t - 15) + 10);

/** One gloved hand and the arm behind it. Always worked out as a right hand; the left one is drawn through a mirror. */
class Hand {
  readonly root = new Group();
  private readonly glove: Mesh;
  /** What the sleeve hangs on: the cuff, the forearm and the upper arm. */
  private readonly bones = [new Bone(), new Bone(), new Bone()];
  private readonly arm: ArmPose;
  /** The arm at rest, with the hand at its usual place on the wheel. */
  private readonly rest: ArmPose;
  private readonly elbowSwing = new Follower();
  private readonly shoulderGive = new Follower();
  private readonly upper: number;
  private readonly fore: number;
  private readonly turns = new Float32Array(JOINTS * 9);
  private readonly places = new Float32Array(JOINTS * 3);
  private readonly bent = new Quaternion();
  private shown = '';
  /** How much each point of the glove belongs to the fingers that pull the paddles. */
  private readonly pullers: Float32Array;

  private readonly place = new Vector3();
  private readonly turn = new Quaternion();

  constructor(
    private readonly model: HandsModel,
    materials: ArmMaterials,
    clothes: Record<'sleeve' | 'sewing', BufferGeometry>,
    mirrored: boolean,
  ) {
    const { glove } = model;
    const geometry = new BufferGeometry();
    const count = glove.position.length / 3;
    const live = (array: Float32Array | Uint8Array, size: number, normalized = false) => {
      const attribute = new BufferAttribute(array, size, normalized);
      attribute.setUsage(DynamicDrawUsage);
      return attribute;
    };
    geometry.setAttribute('position', live(glove.position.slice(), 3));
    geometry.setAttribute('normal', live(glove.normal.slice(), 3));
    geometry.setAttribute('uv', new BufferAttribute(glove.uv.map((v, i) => (i % 2 ? 1 - v : v)), 2));
    geometry.setAttribute('sky', live(new Uint8Array(count * 4).fill(255), 4, true));
    geometry.setIndex(new BufferAttribute(glove.index, 1));
    this.glove = part(new Mesh(geometry, materials.glove));
    this.pullers = Float32Array.from({ length: count }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + (PULLERS.has(glove.joint[i * 4 + k]!) ? glove.weight[i * 4 + k]! : 0), 0));

    const at = (name: keyof HandsModel['arm']) => new Vector3(...model.arm[name]);
    const pose = (): ArmPose => ({ shoulder: at('shoulder'), elbow: at('elbow'), wrist: at('wrist'), thumb: at('thumb'), pole: at('pole') });
    this.rest = pose();
    this.arm = pose();
    this.upper = this.arm.shoulder.distanceTo(this.arm.elbow);
    this.fore = this.arm.elbow.distanceTo(this.arm.wrist);
    this.placeSleeve();
    const skeleton = new Skeleton(this.bones, this.bones.map((bone) => bone.matrixWorld.clone().invert()));
    const dress = (cloth: BufferGeometry, material: Material) => {
      const mesh = new SkinnedMesh(cloth, material);
      // Bones live in the car's frame, not the world's, where numbers grow too large for steady stitches.
      mesh.bindMode = DetachedBindMode;
      mesh.bind(skeleton, new Matrix4());
      return part(mesh);
    };
    const sewing = dress(clothes.sewing, materials.sewing);
    sewing.castShadow = false;
    this.root.add(this.glove, dress(clothes.sleeve, materials.sleeve), sewing);

    const snap = new LatheGeometry([[0, 0.0014], [0.0032, 0.0013], [0.0042, 0.0009], [0.0047, 0.0002], [0.0049, -0.0008]].map(([r, y]) => new Vector2(r, y)), 28);
    snap.setAttribute('sky', new BufferAttribute(new Uint8Array(snap.getAttribute('position').count * 4).fill(235), 4, true));
    const button = part(new Mesh(snap, materials.snap));
    button.position.set(...model.snap.place);
    button.quaternion.setFromUnitVectors(UP, new Vector3(...model.snap.facing));
    this.glove.add(button);
    if (mirrored) {
      this.root.scale.x = -1;
      this.root.position.x = 2 * SEAT_X;
    }
  }

  /**
   * Puts the hand on the wheel or on its way to the knob. `hand` is given on its own side of the wheel, and `turned` is how
   * far the wheel is turned as seen from there. `flick` stretches the two fingers that pull a paddle.
   */
  update(dt: number, hand: HandPlace, flick: number, turned: number, wheel: Matrix4, lever: Matrix4 | null): void {
    const { model, place, turn } = this;
    const { angle, x, y, lift, open, away } = hand;
    const { radius } = measure(model, angle - turned);
    settle(model.gripRoot, place, turn);
    scratch.spin.setFromAxisAngle(TOWARD, angle);
    place.applyQuaternion(scratch.spin);
    place.x += x * radius + Math.cos(angle) * LIFT_OUT * lift;
    place.y += y * radius + Math.sin(angle) * LIFT_OUT * lift;
    place.z += (LIFT_BACK + LIFT_OVER_HUB * Math.max(1 - Math.hypot(x, y), 0)) * lift;
    turn.premultiply(scratch.spin);
    toCar(wheel, place, turn);

    let [from, to, blend]: [PoseName, PoseName, number] = ['grip', 'loose', open];
    if (away > 0 && lever) {
      const [knobPlace, knobTurn] = [scratch.place, scratch.turn];
      settle(model.knobRoot, knobPlace, knobTurn);
      toCar(lever, knobPlace, knobTurn);
      const t = reachOut(away);
      place.lerp(knobPlace, t);
      const arc = Math.sin(Math.PI * t);
      place.y += 0.045 * arc;
      place.z += 0.03 * arc;
      turn.slerp(knobTurn, t);
      if (away > 0.5) [from, to, blend] = ['loose', 'knob', smoothstep(0.6, 1, away)];
      else blend = smoothstep(0, 0.35, away);
    }

    if (from !== 'grip') flick = 0;
    this.blend(from, to, blend, flick);
    this.hangArm(dt);
    const along = scratch.along.copy(this.arm.elbow).sub(this.arm.wrist).normalize();
    const inHand = scratch.inHand.copy(along).applyQuaternion(scratch.back.copy(turn).invert());
    this.bent.setFromUnitVectors(UP, inHand);
    this.skin(from, to, blend, flick);

    this.glove.position.copy(place);
    this.glove.quaternion.copy(turn);
  }

  /** The arm hangs from the shoulder, and the cuff follows the hand. */
  private hangArm(dt: number): void {
    const { arm, rest, turn, place } = this;
    arm.wrist.fromArray(this.places, FOREARM * 3).applyQuaternion(turn).add(place);
    arm.thumb.set(1, 0, 0).applyQuaternion(turn);
    const way = scratch.along.copy(arm.wrist).sub(rest.wrist);
    const up = Math.min(Math.max(way.y / HAND_HEIGHT, -1), 1);
    const swing = scratch.inHand.copy(up > 0 ? ELBOW_OUT : ELBOW_IN).multiplyScalar(Math.abs(up));
    arm.pole.copy(rest.pole).add(this.elbowSwing.step(dt, swing));
    arm.shoulder.copy(rest.shoulder).add(this.shoulderGive.step(dt, way.multiplyScalar(SHOULDER_GIVE).clampLength(0, SHOULDER_MOST)));
    bendArm(arm.shoulder, arm.wrist, this.upper, this.fore, arm.pole, arm.elbow);
    this.placeSleeve();
  }

  private placeSleeve(): void {
    const [cuff, fore, upper] = this.bones as [Bone, Bone, Bone];
    placeBones(this.arm, [cuff.matrixWorld, fore.matrixWorld, upper.matrixWorld]);
  }

  /** Mixes two poses into a rotation and a place for every joint. */
  private blend(from: PoseName, to: PoseName, share: number, flick: number): void {
    const [a, b] = [this.model.poses[from], this.model.poses[to]];
    for (let j = 0; j < JOINTS; j++) {
      const t = PULLERS.has(j) ? Math.max(share, flick) : share;
      const q = scratch.joint.fromArray(a.turns[j]!).slerp(scratch.other.fromArray(b.turns[j]!), t);
      writeTurn(this.turns, j, q);
      for (let k = 0; k < 3; k++) this.places[j * 3 + k] = a.places[j]![k]! + (b.places[j]![k]! - a.places[j]![k]!) * t;
    }
  }

  /** Moves every point with its joints. Only done when the shape of the hand has changed. */
  private skin(from: PoseName, to: PoseName, t: number, flick: number): void {
    const { x, y, z } = this.bent;
    const key = `${from} ${to} ${t.toFixed(3)} ${flick.toFixed(3)} ${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)}`;
    if (key === this.shown) return;
    this.shown = key;
    writeTurn(this.turns, FOREARM, this.bent);

    const { glove, rest, fix, open } = this.model;
    const { turns, places } = this;
    const [position, normal, sky] = ['position', 'normal', 'sky'].map((name) => this.glove.geometry.getAttribute(name)) as [BufferAttribute, BufferAttribute, BufferAttribute];
    const [p, n, s] = [position.array as Float32Array, normal.array as Float32Array, sky.array as Uint8Array];
    const fixFrom = from === 'loose' ? null : fix[from];
    const fixTo = to === 'loose' ? null : fix[to];
    const [openFrom, openTo] = [open[from], open[to]];
    const count = p.length / 3;
    for (let i = 0; i < count; i++) {
      const [vx, vy, vz] = [glove.position[i * 3]!, glove.position[i * 3 + 1]!, glove.position[i * 3 + 2]!];
      const [nx, ny, nz] = [glove.normal[i * 3]!, glove.normal[i * 3 + 1]!, glove.normal[i * 3 + 2]!];
      let [px, py, pz, mx, my, mz] = [0, 0, 0, 0, 0, 0];
      for (let k = i * 4; k < i * 4 + 4; k++) {
        const w = glove.weight[k]!;
        if (w === 0) continue;
        const j = glove.joint[k]!;
        const r = j * 9;
        const pivot = rest[j]!;
        const [dx, dy, dz] = [vx - pivot[0], vy - pivot[1], vz - pivot[2]];
        px += w * (turns[r]! * dx + turns[r + 1]! * dy + turns[r + 2]! * dz + places[j * 3]!);
        py += w * (turns[r + 3]! * dx + turns[r + 4]! * dy + turns[r + 5]! * dz + places[j * 3 + 1]!);
        pz += w * (turns[r + 6]! * dx + turns[r + 7]! * dy + turns[r + 8]! * dz + places[j * 3 + 2]!);
        mx += w * (turns[r]! * nx + turns[r + 1]! * ny + turns[r + 2]! * nz);
        my += w * (turns[r + 3]! * nx + turns[r + 4]! * ny + turns[r + 5]! * nz);
        mz += w * (turns[r + 6]! * nx + turns[r + 7]! * ny + turns[r + 8]! * nz);
      }
      const o = i * 3;
      // A finger that lets go of the rim is no longer dented by it.
      const pressed = (1 - t) * (1 - flick * this.pullers[i]!);
      p[o] = px + (fixFrom ? fixFrom[o]! * pressed : 0) + (fixTo ? fixTo[o]! * t : 0);
      p[o + 1] = py + (fixFrom ? fixFrom[o + 1]! * pressed : 0) + (fixTo ? fixTo[o + 1]! * t : 0);
      p[o + 2] = pz + (fixFrom ? fixFrom[o + 2]! * pressed : 0) + (fixTo ? fixTo[o + 2]! * t : 0);
      n[o] = mx;
      n[o + 1] = my;
      n[o + 2] = mz;
      const shade = openFrom[i]! + (openTo[i]! - openFrom[i]!) * t;
      s[i * 4] = s[i * 4 + 1] = s[i * 4 + 2] = Math.sqrt(shade) * 255;
      s[i * 4 + 3] = shade * 255;
    }
    position.needsUpdate = normal.needsUpdate = sky.needsUpdate = true;
  }
}

export type ArmMaterials = Record<'glove' | 'snap' | 'sleeve' | 'sewing', Material>;

/** The driver's two hands and the sleeves they come out of. */
export class HandsView {
  readonly root = new Group();
  private readonly right: Hand;
  private readonly left: Hand;

  constructor(model: HandsModel, materials: ArmMaterials) {
    const clothes = { sleeve: clothOf(model.sleeve), sewing: clothOf(model.sewing) };
    this.right = new Hand(model, materials, clothes, false);
    this.left = new Hand(model, materials, clothes, true);
    this.root.add(this.right.root, this.left.root);
  }

  /** `wheel` and `lever` say where those are in the car's frame, the wheel without its turn. */
  update(dt: number, right: HandPlace, left: HandPlace, flick: { right: number; left: number }, turned: number, wheel: Matrix4, lever: Matrix4): void {
    this.right.update(dt, right, flick.right, turned, wheel, lever);
    this.left.update(dt, { ...left, angle: Math.PI - left.angle, x: -left.x }, flick.left, -turned, wheel, null);
  }
}

/** A point that trails behind on a spring. */
class Follower {
  private readonly value = new Vector3();
  private readonly axes = [0, 1, 2].map(() => new Spring(FOLLOW, FOLLOW_DAMPING));

  step(dt: number, goal: Vector3): Vector3 {
    const [x, y, z] = this.axes as [Spring, Spring, Spring];
    return this.value.set(x.step(dt, goal.x), y.step(dt, goal.y), z.step(dt, goal.z));
  }
}

const TOWARD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const scratch = {
  spin: new Quaternion(),
  place: new Vector3(),
  turn: new Quaternion(),
  along: new Vector3(),
  inHand: new Vector3(),
  back: new Quaternion(),
  joint: new Quaternion(),
  other: new Quaternion(),
};

function measure({ rim }: HandsModel, angle: number): { radius: number } {
  const { x, y } = rimCenter(rim, angle);
  return { radius: Math.hypot(x, y) };
}

function settle({ place, turn }: Root, outPlace: Vector3, outTurn: Quaternion): void {
  outPlace.set(...place);
  outTurn.set(...turn);
}

function toCar(frame: Matrix4, place: Vector3, turn: Quaternion): void {
  place.applyMatrix4(frame);
  turn.premultiply(scratch.back.setFromRotationMatrix(frame));
}

function writeTurn(out: Float32Array, joint: number, { x, y, z, w }: Quaternion): void {
  const o = joint * 9;
  out[o] = 1 - 2 * (y * y + z * z);
  out[o + 1] = 2 * (x * y - w * z);
  out[o + 2] = 2 * (x * z + w * y);
  out[o + 3] = 2 * (x * y + w * z);
  out[o + 4] = 1 - 2 * (x * x + z * z);
  out[o + 5] = 2 * (y * z - w * x);
  out[o + 6] = 2 * (x * z - w * y);
  out[o + 7] = 2 * (y * z + w * x);
  out[o + 8] = 1 - 2 * (x * x + y * y);
}

/** Cloth that follows an arm's three bones. Both arms wear the same one, since the graphics card does the bending. */
function clothOf({ position, normal, uv, index, open, bones }: Cloth): BufferGeometry {
  const count = open.length;
  const sky = new Uint8Array(count * 4);
  const [joint, share] = [new Uint16Array(count * 4), new Float32Array(count * 4)];
  for (let i = 0; i < count; i++) {
    sky.fill(255 * Math.sqrt(open[i]!), i * 4, i * 4 + 3);
    sky[i * 4 + 3] = 255 * open[i]!;
    joint.set([0, 1, 2], i * 4);
    share.set(bones.subarray(i * 3, i * 3 + 3), i * 4);
  }
  const cloth = new BufferGeometry();
  cloth.setAttribute('position', new BufferAttribute(position, 3));
  cloth.setAttribute('normal', new BufferAttribute(normal, 3));
  cloth.setAttribute('uv', new BufferAttribute(uv, 2));
  cloth.setAttribute('sky', new BufferAttribute(sky, 4, true));
  cloth.setAttribute('skinIndex', new BufferAttribute(joint, 4));
  cloth.setAttribute('skinWeight', new BufferAttribute(share, 4));
  cloth.setIndex(new BufferAttribute(index, 1));
  return cloth;
}

function part<M extends Mesh>(mesh: M): M {
  mesh.layers.set(CABIN_LAYER);
  mesh.layers.enable(SHADE_LAYER);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  return mesh;
}
