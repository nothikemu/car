import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  FrontSide,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  NearestFilter,
  RGBAFormat,
  SphereGeometry,
  UnsignedByteType,
  Vector3,
  type Material,
  type Object3D,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import { texture, uv } from 'three/tsl';
import type { VehicleState } from '../../sim/vehicle-state';
import type { RoadPath } from '../../world/road-path';
import { paintDials, paintIcons, paintLabels } from './faces';
import type { GaugeName } from './gauges';
import type { HandsModel } from './hands-model';
import { HandsView } from './hands-view';
import { createGlass } from './glass';
import { CABIN_LAYER, CabinLight, LIGHT_ATTRIBUTES, SHADE_LAYER } from './light';
import { createCockpitMaterials, type CockpitMaterials, type CockpitTextures } from './materials';
import { Mirrors, REAR_LAYER } from './mirrors';
import type { CockpitModel, CockpitObject, CockpitPart, MirrorName } from './model';
import { Needles } from './needles';
import { Screens, warningFor } from './screens';
import { SteeringHands } from './steering-hands';

/** Too fine, too clear or too tucked away to throw a shadow anyone would miss. */
const SHADOWLESS = /^(thread|seam|icons|label|glass|windows|needle|dial|screen|led|light_line|carpet|piano|rubber|suede_light|anodized|speaker|plastic_white)/;

/** How far the lever reaches at the gate, matching models/cockpit/console.py. */
const PLANE = 0.027;
const THROW = 0.03;
const LEVER = 0.056;
/** Where each gear sits in the gate, as planes across and throws ahead. */
const SLOTS: Record<number, [number, number]> = { [-1]: [2, -1], 0: [0, 0], 1: [-1, 1], 2: [-1, -1], 3: [0, 1], 4: [0, -1], 5: [1, 1], 6: [1, -1] };

/** Parts that reach from the front of the cabin to the back, and show in the mirrors. */
const SEEN_BEHIND = new Set(['suede_light', 'windows']);

/** How much brighter the cabin is shown than the world outside. */
const DAY_GAIN = 2.6;
const NIGHT_GAIN = 1.9;
/** The sun needs less help than the shade around it, or black leather turns gray in it. A street lamp needs more. */
const SUN_GAIN = 1.6;
const LAMP_GAIN = 3.4;

const PADDLE_PULL = 0.075;
/** Seconds the lever takes from gear to gear once the hand is on it. */
const LEVER_TIME = 0.24;

/** Warning lights by cell of the icon sheet, and the color each shines in. */
const LAMP_COLORS = { amber: [255, 120, 8], red: [255, 22, 10], green: [20, 230, 70], blue: [40, 90, 255] } as const;

/** Everything inside the car. Reads the vehicle state and nothing else. */
export class CockpitView {
  readonly root = new Group();
  readonly light: CabinLight;
  readonly mirrors: Mirrors;
  private readonly materials: CockpitMaterials;
  private readonly screens: Screens;
  private readonly needles = new Needles();
  private readonly pointers: [GaugeName, Object3D][] = [];
  private readonly wheel = new Group();
  private readonly lever: Object3D;
  private readonly paddles: { left: Object3D; right: Object3D };
  private readonly pulls = { left: 0, right: 0 };
  private readonly lamps: DataTexture;
  private readonly steering: SteeringHands;
  private readonly hands: HandsView;
  private readonly wheelFrame = new Matrix4();
  private readonly leverFrame = new Matrix4();
  /** Seconds the right hand still stays on the gear knob. */
  private stay = 0;
  /** Where the lever is, and the gear it is on its way to. */
  private readonly stick = { from: 0, to: 0, time: 1 };
  private time = 0;

  constructor(
    renderer: WebGPURenderer,
    private readonly model: CockpitModel,
    hands: HandsModel,
    textures: CockpitTextures,
    sky: Texture,
    highway: RoadPath,
  ) {
    const anisotropy = renderer.getMaxAnisotropy();
    this.root.name = 'cockpit';
    this.light = new CabinLight(model, sky);
    this.light.gain.value = DAY_GAIN;
    this.light.sunGain = SUN_GAIN;
    this.screens = new Screens(highway, anisotropy);
    this.lamps = new DataTexture(new Uint8Array(16 * 16 * 4), 16, 16, RGBAFormat, UnsignedByteType);
    this.lamps.minFilter = this.lamps.magFilter = NearestFilter;
    // The sheet's first row is at the top.
    this.lamps.flipY = false;
    this.materials = createCockpitMaterials(this.light, textures, {
      dials: paintDials(anisotropy),
      icons: paintIcons(anisotropy),
      iconLamps: this.lamps,
      mainScreen: this.screens.main,
      roundScreen: this.screens.round,
      labels: paintLabels(anisotropy),
    });
    const glass = createGlass(this.light, textures);
    this.mirrors = new Mirrors(renderer, model, this.light, texture(textures.wear, uv().mul(0.6)));

    const parts = new Map<string, Object3D>();
    for (const object of model.objects) {
      const holder = new Group();
      holder.name = object.name;
      place(holder, object);
      const turning = new Group();
      holder.add(turning);
      for (const part of object.parts) {
        const material: Material =
          part.material === 'glass_windshield'
            ? glass.windshield
            : part.material === 'windows'
              ? glass.windows
              : (this.mirrors.materials[part.material as MirrorName] ?? this.materials.get(part.material, object.moving));
        const mesh = new Mesh(geometryOf(part), material);
        mesh.name = `${object.name} ${part.material} ${part.zone}`;
        mesh.receiveShadow = true;
        mesh.layers.set(CABIN_LAYER);
        if (part.zone === 'rear' || SEEN_BEHIND.has(part.material)) mesh.layers.enable(REAR_LAYER);
        // Near things first: they hide most of what is behind them.
        mesh.renderOrder = material.transparent ? 3 : -1;
        if (part.material === 'glass_gauge') mesh.renderOrder = 4;
        mesh.frustumCulled = part.zone === 'rear';
        turning.add(mesh);
      }
      const solid = object.parts.filter((part) => !SHADOWLESS.test(part.material));
      if (solid.length && !object.name.startsWith('needle')) turning.add(silhouetteOf(solid));
      parts.set(object.name, turning);
      this.root.add(holder);
    }
    const find = (name: string) => {
      const part = parts.get(name);
      if (!part) throw new Error(`The cockpit model has no ${name}`);
      return part;
    };

    // Paddles turn with the wheel, and swing a little on their own.
    const rim = find('steering_wheel');
    const [left, right] = [find('paddle_left'), find('paddle_right')];
    this.wheel = rim as Group;
    for (const paddle of [left, right]) {
      this.root.remove(paddle.parent!);
      rim.add(paddle);
    }
    this.paddles = { left, right };
    this.lever = find('lever');
    this.lever.rotation.order = 'YXZ';
    this.wheelFrame.copy(frameOf(model, 'steering_wheel'));
    this.leverFrame.copy(frameOf(model, 'lever'));
    this.steering = new SteeringHands(hands.gripAt);
    const worn = (name: string) => this.materials.get(name, true);
    this.hands = new HandsView(hands, { glove: worn('glove'), snap: worn('snap'), sleeve: worn('jacket'), sewing: worn('jacket_thread') });
    this.root.add(this.hands.root, headShadow());
    for (const name of ['speed', 'tach', 'boost', 'fuel', 'oil', 'pressure', 'water'] as const) this.pointers.push([name, find(`needle_${name}`)]);
  }

  /** Turns the dials' own light on for the night, and shows the cabin the sky it is under. */
  setNight(night: boolean, sky: Texture): void {
    const { light, materials } = this;
    light.setSky(sky);
    light.gain.value = night ? NIGHT_GAIN : DAY_GAIN;
    light.sunGain = night ? LAMP_GAIN : SUN_GAIN;
    materials.backlight.value = night ? 0.2 : 0.55;
    materials.screens.value = night ? 0.13 : 1;
    materials.strip.value.setRGB(1, 0.5, 0.2).multiplyScalar(night ? 0.55 : 0);
    // What those lights throw on the cabin around them, helped a little: eyes adapt to the dark, film does not.
    light.glow[0].value.setRGB(1, 0.84, 0.6).multiplyScalar(night ? 0.75 : 0);
    light.glow[1].value.setRGB(1, 0.8, 0.66).multiplyScalar(night ? 0.8 : 0);
    light.glow[2].value.setRGB(1, 0.5, 0.2).multiplyScalar(night ? 7 : 0);
  }

  /** Moves needles, screens and lamps on by `dt` seconds. */
  advance(dt: number, state: VehicleState): void {
    this.time += dt;
    this.needles.update(dt, state);
    for (const [name, pointer] of this.pointers) pointer.rotation.z = (-this.needles.angles[name] * Math.PI) / 180;
    this.screens.update(dt, state);
    this.showLamps(state);

    const { shift, mode } = state;
    const paddling = shift.active && mode !== 'manual' && mode !== 'clutch';
    const pull = (side: 'left' | 'right', pressed: boolean) => {
      this.pulls[side] += ((pressed ? 1 : 0) - this.pulls[side]) * (1 - Math.exp(-dt * (pressed ? 45 : 18)));
      this.paddles[side].rotation.y = (side === 'left' ? 1 : -1) * PADDLE_PULL * this.pulls[side];
    };
    pull('right', paddling && shift.to > shift.from);
    pull('left', paddling && shift.to < shift.from);
    this.moveHands(dt, state);
  }

  /** Steers, and works the gear lever where the driver has to. */
  private moveHands(dt: number, state: VehicleState): void {
    const { stick, steering } = this;
    const byHand = state.mode === 'manual' || state.mode === 'clutch';
    const wanted = !byHand ? 0 : state.shift.active ? state.shift.to : state.gear;
    if (wanted !== stick.to) {
      Object.assign(stick, { from: stick.to, to: wanted, time: 0 });
      if (byHand) this.stay = 1.1;
    }
    this.stay = Math.max(0, this.stay - dt);
    steering.update(dt, state.steeringWheel, this.stay > 0);
    // The lever waits for the hand. The gears themselves do not, so the picture is a moment behind.
    if (steering.right.away === 1 || !byHand) stick.time = Math.min(1, stick.time + dt / LEVER_TIME);
  }

  /** Sets everything that must match this exact moment. Call after the car has its place. */
  update(state: VehicleState, car: Object3D, toSun: Vector3, sunlight: Color): void {
    this.wheel.rotation.z = state.steeringWheel;
    const [x, y] = leverPlace(this.stick.from, this.stick.to, this.stick.time);
    this.lever.rotation.set(-Math.atan((y * THROW) / LEVER), Math.atan((x * PLANE) / LEVER), 0);
    this.lever.updateMatrix();
    const { right, left } = this.steering;
    this.hands.update(right, left, state.steeringWheel, this.wheelFrame, scratch.multiplyMatrices(this.leverFrame, this.lever.matrix));
    this.light.grips.value.set(right.angle - state.steeringWheel, 1 - Math.max(right.lift, right.away), left.angle - state.steeringWheel, 1 - left.lift);
    this.light.update(car, toSun, sunlight);
  }

  private showLamps(state: VehicleState): void {
    const warning = warningFor(state);
    const checking = state.cranking;
    const lit: Partial<Record<number, keyof typeof LAMP_COLORS>> = {};
    const show = (cell: number, on: boolean, color: keyof typeof LAMP_COLORS) => {
      if (on || checking) lit[cell] = color;
    };
    show(32, state.health < 0.85, 'amber');
    show(33, state.oilPressure < 0.7, 'red');
    show(34, !state.running, 'red');
    show(35, state.traction && this.time % 0.2 < 0.12, 'amber');
    show(36, false, 'amber');
    show(37, false, 'amber');
    show(38, state.fuel < 0.12, 'amber');
    show(39, false, 'amber');
    show(40, state.coolant > 118, 'red');
    show(41, false, 'blue');
    show(42, false, 'red');
    show(43, warning === 'ENGINE OFF', 'red');
    const pixels = this.lamps.image.data as Uint8Array;
    pixels.fill(0);
    for (const [cell, color] of Object.entries(lit)) pixels.set(LAMP_COLORS[color!], cellAt(Number(cell)) * 4);
    this.lamps.needsUpdate = true;

    // Shift lights fill from the outside in, then all flash at the limit.
    const { array } = this.materials.shiftLights;
    const share = (state.rpm - 5600) / (7350 - 5600);
    const flash = state.rpm > 7350 && this.time % 0.1 < 0.05;
    for (let i = 0; i < 10; i++) {
      const fromEnd = Math.min(i, 9 - i);
      (array as number[])[i] = state.running && (state.rpm > 7350 ? flash : share > fromEnd / 5) ? 1 : 0;
    }
  }

  get eye() {
    return this.model.eye;
  }
}

/** Where the lever is on its way from one gear to another, in planes across and throws ahead. */
export function leverPlace(fromGear: number, toGear: number, p: number): [number, number] {
  const [from, to] = [SLOTS[fromGear]!, SLOTS[toGear]!];
  // Out of one slot, across the gate, into the next.
  const ease = (t: number) => t * t * (3 - 2 * t);
  if (p < 0.36) return [from[0], from[1] * (1 - ease(p / 0.36))];
  if (p > 0.64) return [to[0], to[1] * ease((p - 0.64) / 0.36)];
  return [from[0] + (to[0] - from[0]) * ease((p - 0.36) / 0.28), 0];
}

/** The icon sheet is read from its lower left corner, but its cells are numbered from the upper left. */
function cellAt(cell: number): number {
  return (15 - Math.floor(cell / 16)) * 16 + (cell % 16);
}

const scratch = new Matrix4();

function frame({ origin, axes }: CockpitObject): Matrix4 {
  const [x, y, z] = axes.map((axis) => new Vector3(...axis)) as [Vector3, Vector3, Vector3];
  return new Matrix4().makeBasis(x, y, z).setPosition(...origin);
}

function frameOf(model: CockpitModel, name: string): Matrix4 {
  return frame(model.objects.find((object) => object.name === name)!);
}

function place(holder: Object3D, object: CockpitObject): void {
  frame(object).decompose(holder.position, holder.quaternion, holder.scale);
}

/** One mesh of everything solid, drawn only into the cabin's shadow map: one draw instead of dozens. */
function silhouetteOf(parts: CockpitPart[]): Mesh {
  const position = new Float32Array(parts.reduce((sum, part) => sum + part.position.length, 0));
  const index = new Uint32Array(parts.reduce((sum, part) => sum + part.index.length, 0));
  let [points, corners] = [0, 0];
  for (const part of parts) {
    position.set(part.position, points);
    for (let i = 0; i < part.index.length; i++) index[corners + i] = part.index[i]! + points / 3;
    points += part.position.length;
    corners += part.index.length;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  const mesh = new Mesh(geometry, new MeshBasicNodeMaterial());
  (mesh.material as MeshBasicNodeMaterial).shadowSide = FrontSide;
  mesh.castShadow = true;
  mesh.layers.set(SHADE_LAYER);
  return mesh;
}

/** The driver's head. Nobody sees it, but it keeps the sun off the headrest. As in models/cockpit/driver.py. */
function headShadow(): Mesh {
  const head = new Mesh(new SphereGeometry(1, 24, 16), new MeshBasicNodeMaterial());
  head.position.set(-0.37, 1.105, 0.555);
  head.scale.set(0.08, 0.118, 0.1);
  (head.material as MeshBasicNodeMaterial).shadowSide = FrontSide;
  head.castShadow = true;
  head.layers.set(SHADE_LAYER);
  return head;
}

function geometryOf({ position, normal, uv, index, light }: CockpitPart): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  const packed = new InterleavedBuffer(light, 16);
  LIGHT_ATTRIBUTES.forEach((name, i) => geometry.setAttribute(name, new InterleavedBufferAttribute(packed, 4, i * 4, true)));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}
