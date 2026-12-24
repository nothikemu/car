import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, LatheGeometry, Matrix4, Mesh, Quaternion, Vector2, Vector3, type Material } from 'three/webgpu';
import { bendArm } from './arm';
import { rimCenter, type HandsModel, type PoseName, type Root } from './hands-model';
import { CABIN_LAYER, SHADE_LAYER } from './light';
import type { HandPlace } from './steering-hands';

const JOINTS = 26;
const FOREARM = 25;

/** The driver's right shoulder in the car's frame. The left one mirrors it about the middle of the seat. */
const SEAT_X = -0.37;
const SHOULDER = new Vector3(SEAT_X + 0.2, 0.9, 0.55);
const UPPER = 0.3;
const FORE = 0.268;
/** Elbows hang down and a little out. */
const POLE = new Vector3(0.5, -1, 0.1);
/** The glove's cuff reaches this far into the sleeve. */
const CUFF = 0.03;

/** How far a hand comes off the rim while it moves to a new grip: toward the driver and outward. */
const LIFT_BACK = 0.05;
const LIFT_OUT = 0.022;

const ease = (t: number) => t * t * (3 - 2 * t);
const between = (a: number, b: number, t: number) => ease(Math.min(Math.max((t - a) / (b - a), 0), 1));

/** One gloved hand with its sleeve. Always worked out as a right hand; the left one is drawn through a mirror. */
class Hand {
  readonly root = new Group();
  private readonly glove: Mesh;
  private readonly forearm: Mesh;
  private readonly upperArm: Mesh;
  private readonly turns = new Float32Array(JOINTS * 9);
  private readonly places = new Float32Array(JOINTS * 3);
  private readonly bent = new Quaternion();
  private shown = '';

  private readonly place = new Vector3();
  private readonly turn = new Quaternion();

  constructor(
    private readonly model: HandsModel,
    gloveMaterial: Material,
    sleeveMaterial: Material,
    snapMaterial: Material,
    mirrored: boolean,
  ) {
    const { glove, sleeves } = model;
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
    this.glove = part(geometry, gloveMaterial);

    const sleeve = ({ position, normal, uv, index, open }: HandsModel['sleeves']['forearm']) => {
      const cloth = new BufferGeometry();
      cloth.setAttribute('position', new BufferAttribute(position, 3));
      cloth.setAttribute('normal', new BufferAttribute(normal, 3));
      cloth.setAttribute('uv', new BufferAttribute(uv, 2));
      cloth.setAttribute('sky', new BufferAttribute(Uint8Array.from({ length: open.length * 4 }, (_, i) => 255 * (i % 4 === 3 ? open[i >> 2]! : Math.sqrt(open[i >> 2]!))), 4, true));
      cloth.setIndex(new BufferAttribute(index, 1));
      const mesh = part(cloth, sleeveMaterial);
      mesh.matrixAutoUpdate = false;
      return mesh;
    };
    this.forearm = sleeve(sleeves.forearm);
    this.upperArm = sleeve(sleeves.upperArm);
    this.root.add(this.glove, this.forearm, this.upperArm);

    const snap = new LatheGeometry([[0, 0.0014], [0.0032, 0.0013], [0.0042, 0.0009], [0.0047, 0.0002], [0.0049, -0.0008]].map(([r, y]) => new Vector2(r, y)), 28);
    snap.setAttribute('sky', new BufferAttribute(new Uint8Array(snap.getAttribute('position').count * 4).fill(235), 4, true));
    const button = part(snap, snapMaterial);
    button.position.set(...model.snap.place);
    button.quaternion.setFromUnitVectors(UP, new Vector3(...model.snap.facing));
    this.glove.add(button);
    if (mirrored) {
      this.root.scale.x = -1;
      this.root.position.x = 2 * SEAT_X;
    }
  }

  /**
   * Puts the hand on the wheel or on its way to the knob. `side` is its angle on its own side of the wheel, and `turned`
   * how far the wheel is turned as seen from there.
   */
  update(side: number, { lift, away }: HandPlace, turned: number, wheel: Matrix4, lever: Matrix4 | null): void {
    const { model, place, turn } = this;
    const { radius } = measure(model, side - turned);
    const out = scratch.out.set(Math.cos(side), Math.sin(side), 0);
    settle(model.gripRoot, place, turn);
    scratch.spin.setFromAxisAngle(TOWARD, side);
    place.applyQuaternion(scratch.spin).addScaledVector(out, radius + LIFT_OUT * lift);
    place.z += LIFT_BACK * lift;
    turn.premultiply(scratch.spin);
    toCar(wheel, place, turn);

    let [from, to, blend]: [PoseName, PoseName, number] = ['grip', 'loose', ease(lift)];
    if (away > 0 && lever) {
      const [knobPlace, knobTurn] = [scratch.place, scratch.turn];
      settle(model.knobRoot, knobPlace, knobTurn);
      toCar(lever, knobPlace, knobTurn);
      const t = ease(away);
      place.lerp(knobPlace, t);
      const arc = Math.sin(Math.PI * t);
      place.y += 0.045 * arc;
      place.z += 0.03 * arc;
      turn.slerp(knobTurn, t);
      if (away > 0.5) [from, to, blend] = ['loose', 'knob', between(0.55, 1, away)];
      else blend = between(0, 0.35, away);
    }

    // The arm hangs from the shoulder, and the cuff follows it.
    this.blend(from, to, blend);
    const wrist = scratch.wrist.fromArray(this.places, FOREARM * 3).applyQuaternion(turn).add(place);
    const elbow = bendArm(SHOULDER, wrist, UPPER, FORE, POLE, scratch.elbow);
    const along = scratch.along.copy(elbow).sub(wrist).normalize();
    const inHand = scratch.inHand.copy(along).applyQuaternion(scratch.back.copy(turn).invert());
    this.bent.setFromUnitVectors(UP, inHand);
    this.skin(from, to, blend);

    this.glove.position.copy(place);
    this.glove.quaternion.copy(turn);
    const thick = scratch.thick.set(1, 0, 0).applyQuaternion(turn);
    lay(this.forearm, scratch.start.copy(wrist).addScaledVector(along, CUFF), along, thick);
    const upward = scratch.along.copy(SHOULDER).sub(elbow).normalize();
    lay(this.upperArm, scratch.start.copy(elbow).addScaledVector(upward, -0.028), upward, thick);
  }

  /** Mixes two poses into a rotation and a place for every joint. */
  private blend(from: PoseName, to: PoseName, t: number): void {
    const [a, b] = [this.model.poses[from], this.model.poses[to]];
    for (let j = 0; j < JOINTS; j++) {
      const q = scratch.joint.fromArray(a.turns[j]!).slerp(scratch.other.fromArray(b.turns[j]!), t);
      writeTurn(this.turns, j, q);
      for (let k = 0; k < 3; k++) this.places[j * 3 + k] = a.places[j]![k]! + (b.places[j]![k]! - a.places[j]![k]!) * t;
    }
  }

  /** Moves every point with its joints. Only done when the shape of the hand has changed. */
  private skin(from: PoseName, to: PoseName, t: number): void {
    const { x, y, z } = this.bent;
    const key = `${from} ${to} ${t.toFixed(3)} ${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)}`;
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
      p[o] = px + (fixFrom ? fixFrom[o]! * (1 - t) : 0) + (fixTo ? fixTo[o]! * t : 0);
      p[o + 1] = py + (fixFrom ? fixFrom[o + 1]! * (1 - t) : 0) + (fixTo ? fixTo[o + 1]! * t : 0);
      p[o + 2] = pz + (fixFrom ? fixFrom[o + 2]! * (1 - t) : 0) + (fixTo ? fixTo[o + 2]! * t : 0);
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

/** The driver's two hands. */
export class HandsView {
  readonly root = new Group();
  private readonly right: Hand;
  private readonly left: Hand;

  constructor(model: HandsModel, glove: Material, sleeve: Material, snap: Material) {
    this.right = new Hand(model, glove, sleeve, snap, false);
    this.left = new Hand(model, glove, sleeve, snap, true);
    this.root.add(this.right.root, this.left.root);
  }

  /** `wheel` and `lever` say where those are in the car's frame, the wheel without its turn. */
  update(right: HandPlace, left: HandPlace, turned: number, wheel: Matrix4, lever: Matrix4): void {
    this.right.update(right.angle, right, turned, wheel, lever);
    this.left.update(Math.PI - left.angle, left, -turned, wheel, null);
  }
}

const TOWARD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const scratch = {
  out: new Vector3(),
  spin: new Quaternion(),
  place: new Vector3(),
  turn: new Quaternion(),
  wrist: new Vector3(),
  elbow: new Vector3(),
  along: new Vector3(),
  inHand: new Vector3(),
  back: new Quaternion(),
  thick: new Vector3(),
  start: new Vector3(),
  joint: new Quaternion(),
  other: new Quaternion(),
  basis: new Matrix4(),
  axis: new Vector3(),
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

/** Lays a sleeve along a direction, its narrow side toward `thick`. */
function lay(sleeve: Mesh, start: Vector3, along: Vector3, thick: Vector3): void {
  const z = scratch.inHand.copy(thick).addScaledVector(along, -thick.dot(along)).normalize();
  const x = scratch.axis.crossVectors(along, z);
  sleeve.matrix.makeBasis(x, along, z).setPosition(start);
  sleeve.matrixWorldNeedsUpdate = true;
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

function part(geometry: BufferGeometry, material: Material): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.layers.set(CABIN_LAYER);
  mesh.layers.enable(SHADE_LAYER);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  return mesh;
}
