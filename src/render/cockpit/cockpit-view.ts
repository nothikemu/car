import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  FrontSide,
  Frustum,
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
  type PerspectiveCamera,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import { texture, uv } from 'three/tsl';
import { clamp, lerp, smoothstep } from '../../core/math';
import { Spring } from '../../core/spring';
import { HAND_STAYS } from '../../sim/gearbox';
import type { VehicleState } from '../../sim/vehicle-state';
import type { Land } from '../../world/island/land';
import type { CarId } from '../../garage/catalog';
import { COLORS, type Look } from '../../garage/paint';
import { TRIMS } from '../../garage/trim';
import type { CarSpec } from '../../sim/car-spec';
import { paintDials, paintIcons, paintLabels, type Faces } from './faces';
import { Feet, SWING, type PedalName } from './feet';
import { dialsFor, type GaugeName } from './gauges';
import type { HandsModel } from './hands-model';
import { HandsView } from './hands-view';
import { LegsView, type LegPart } from './legs-view';
import { createGlass, type Panes, type Water } from './glass';
import { WiperMotion } from './wiper-motion';
import { Wipers } from './wipers';
import { CABIN_LAYER, CabinLight, LIGHT_ATTRIBUTES, SHADE_LAYER } from './light';
import { createCockpitMaterials, type CockpitMaterials, type CockpitTextures } from './materials';
import { Mirrors, REAR_LAYER } from './mirrors';
import type { CockpitModel, CockpitObject, CockpitPart, MirrorName } from './model';
import { Needles } from './needles';
import { Screens, warningFor } from './screens';
import { SteeringHands } from './steering-hands';

const [seen, toMesh, view] = [new Matrix4(), new Matrix4(), new Frustum()];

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
/** The lever has a little play: it lags behind the hand and rattles once as it lands. In 1/s. */
const LEVER_RATE = 70;
const LEVER_DAMPING = 0.55;
/** How far the wheel kicks for each meter that one front wheel is pushed up more than the other, in radians. */
const KICK = 5;
const MOST_KICK = 0.03;
/** Seconds after a pull on a paddle at which fingers and paddle set out, are there, and are back. */
const FLICK = [0, 0.055, 0.24] as const;
const PULL = [0.02, 0.075, 0.19] as const;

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
  /** The steering wheel that came with the cabin, and those of other cars once they were needed. */
  private readonly rims = new Map<CarId, Object3D[]>();
  private readonly panels: Mesh[] = [];
  /** Parts with a box around them. */
  private readonly boxed: Mesh[] = [];
  private readonly faces: Faces;
  private trimmed: CarId = 'coupe';
  private redline = 7500;
  /** The glass when it is dry and when it rains, and the meshes that wear it. */
  private readonly glass: { dry: Panes; wet: Panes; water: Water };
  private readonly panes: { mesh: Mesh; kind: keyof Panes }[] = [];
  private readonly wipers: Wipers;
  readonly wiping = new WiperMotion();
  private readonly lever: Object3D;
  private readonly paddles: { left: Object3D; right: Object3D };
  /** Seconds since each paddle was last pulled. */
  private readonly pulled = { left: 10, right: 10 };
  private shifting = false;
  /** Share of the lamps that burn: 0 by day, 1 at night. */
  private lamplit = 0;
  /** Whether the one light that shines straight in is a street lamp. */
  sunIsLamp = false;
  /** Seconds since the dash came on, or -1 while it sleeps. */
  private awake = -1;
  private looked = false;
  /** The road, felt through the steering wheel. */
  private readonly kick = new Spring(30, 0.6);
  private readonly lamps: DataTexture;
  private readonly steering: SteeringHands;
  private readonly hands: HandsView;
  private readonly feet = new Feet();
  private readonly legs: LegsView;
  private readonly pads: Record<PedalName, Object3D>;
  private readonly wheelFrame = new Matrix4();
  private readonly leverFrame = new Matrix4();
  /** Seconds the right hand still stays on the gear knob. */
  private stay = 0;
  /** The gears the lever is between, and how far it has got. */
  private readonly stick = { from: 0, to: 0, way: 1 };
  private readonly knob = [new Spring(LEVER_RATE, LEVER_DAMPING), new Spring(LEVER_RATE, LEVER_DAMPING)] as const;
  /** Time since the last `update`, for what moves there. */
  private late = 0;
  private time = 0;

  constructor(
    renderer: WebGPURenderer,
    private readonly model: CockpitModel,
    hands: HandsModel,
    textures: CockpitTextures,
    sky: Texture,
    land: Land,
  ) {
    const anisotropy = renderer.getMaxAnisotropy();
    this.root.name = 'cockpit';
    this.light = new CabinLight(model, sky);
    this.light.gain.value = DAY_GAIN;
    this.light.sunGain = SUN_GAIN;
    this.screens = new Screens(land, anisotropy);
    this.lamps = new DataTexture(new Uint8Array(16 * 16 * 4), 16, 16, RGBAFormat, UnsignedByteType);
    this.lamps.minFilter = this.lamps.magFilter = NearestFilter;
    // The sheet's first row is at the top.
    this.lamps.flipY = false;
    this.faces = paintDials(anisotropy);
    this.materials = createCockpitMaterials(this.light, textures, {
      dials: this.faces.textures,
      icons: paintIcons(anisotropy),
      iconLamps: this.lamps,
      mainScreen: this.screens.main,
      roundScreen: this.screens.round,
      labels: paintLabels(anisotropy),
    });
    const glass = (this.glass = createGlass(this.light, textures));
    this.mirrors = new Mirrors(renderer, model, this.light, texture(textures.wear, uv().mul(0.6)));

    const parts = new Map<string, Object3D>();
    const legs: Record<'right' | 'left', LegPart[]> = { right: [], left: [] };
    for (const object of model.objects) {
      if (object.name.startsWith('leg_')) {
        for (const part of object.parts) {
          const geometry = geometryOf(part).applyMatrix4(frame(object));
          legs[object.name === 'leg_left' ? 'left' : 'right'].push({ geometry, material: this.materials.get(part.material, false) });
        }
        continue;
      }
      const holder = new Group();
      holder.name = object.name;
      place(holder, object);
      const turning = new Group();
      holder.add(turning);
      for (const part of object.parts) {
        const material: Material =
          part.material === 'glass_windshield'
            ? glass.dry.windshield
            : part.material === 'windows'
              ? glass.dry.windows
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
        mesh.geometry.computeBoundingBox();
        mesh.geometry.boundingBox!.expandByScalar(0.03);
        this.boxed.push(mesh);
        turning.add(mesh);
        if (object.name === 'cabin' && part.material === 'carbon') this.panels.push(mesh);
        if (material === glass.dry.windshield) this.panes.push({ mesh, kind: 'windshield' });
        if (material === glass.dry.windows) this.panes.push({ mesh, kind: 'windows' });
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
    this.rims.set('coupe', [...rim.children]);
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
    this.legs = new LegsView(legs);
    this.pads = { throttle: find('pedal_throttle'), brake: find('pedal_brake'), clutch: find('pedal_clutch') };
    this.wipers = new Wipers(model.objects.find(({ name }) => name === 'windshield')!.parts[0]!);
    this.root.add(this.hands.root, this.legs.root, this.wipers.root, headShadow());
    for (const name of ['speed', 'tach', 'boost', 'fuel', 'oil', 'pressure', 'water'] as const) this.pointers.push([name, find(`needle_${name}`)]);
  }

  /**
   * Leaves out what the camera does not look at. Most parts reach around the driver, so balls around them are always in
   * sight, but boxes are not. Mirrors go by another layer.
   */
  cull(camera: PerspectiveCamera): void {
    seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    for (const mesh of this.boxed) {
      view.setFromProjectionMatrix(toMesh.multiplyMatrices(seen, mesh.matrixWorld), camera.coordinateSystem, camera.reversedDepth);
      if (view.intersectsBox(mesh.geometry.boundingBox!)) mesh.layers.enable(CABIN_LAYER);
      else mesh.layers.disable(CABIN_LAYER);
    }
  }

  /** Trims the cabin for a car, and bolts its steering wheel on. `wheel` is null for the one that came with the cabin. */
  dress(id: CarId, wheel: readonly CockpitPart[] | null): void {
    const { rims, materials } = this;
    const trim = TRIMS[id];
    this.trimmed = id;
    materials.trim(trim);
    for (const mesh of this.panels) mesh.material = materials.get(trim.panel, false);
    if (wheel && !rims.has(id)) {
      const parts: Object3D[] = wheel.map((part) => {
        const mesh = new Mesh(geometryOf(part), materials.get(part.material, true));
        mesh.receiveShadow = true;
        mesh.layers.set(CABIN_LAYER);
        mesh.renderOrder = -1;
        mesh.frustumCulled = false;
        return mesh;
      });
      parts.push(silhouetteOf(wheel.filter((part) => !SHADOWLESS.test(part.material))));
      this.wheel.add(...parts);
      rims.set(id, parts);
    }
    const shown = rims.has(id) ? id : 'coupe';
    for (const [name, parts] of rims) for (const part of parts) part.visible = name === shown;
    for (const paddle of Object.values(this.paddles)) paddle.visible = trim.paddles;
  }

  /** Gives the painted parts of the cabin the color of the body. */
  match({ color, accent }: Look): void {
    this.materials.match(COLORS[color]!.light, COLORS[accent]!.light);
  }

  /** Paints faces that fit what the car can do, and moves the needles over them to match. */
  setDials(spec: CarSpec): void {
    const dials = dialsFor(spec);
    this.faces.paint(dials, TRIMS[this.trimmed].dials);
    this.needles.scales = dials.scales;
    this.redline = this.screens.redline = dials.redline;
  }

  /** Turns the dials' own light on as it gets dark, and sets the clock. */
  setLamps(share: number, hour: number): void {
    this.lamplit = share;
    this.screens.hour = hour;
    this.light.gain.value = lerp(DAY_GAIN, NIGHT_GAIN, share);
    this.shine();
  }

  set radio(radio: Screens['radio']) {
    this.screens.radio = radio;
  }

  /** Rain on the glass, and wipers against it. `wet` is how much water the last rain left. */
  setRain(dt: number, rain: number, wet: number, speed: number): void {
    const { glass, wiping } = this;
    wiping.update(dt, rain);
    this.wipers.set(wiping.share);
    glass.water.update(dt, rain, wet, speed, wiping);
    const look = rain > 0 || wet > 0.04 ? glass.wet : glass.dry;
    for (const { mesh, kind } of this.panes) mesh.material = look[kind];
  }

  /** Dials, screens and strips, as bright as the time of day asks for, once the dash has come on. */
  private shine(): void {
    const { light, materials, lamplit, awake } = this;
    const [dials, screens, strips] = [smoothstep(0, 0.25, awake), smoothstep(0.05, 0.2, awake), smoothstep(0.3, 1.2, awake)];
    materials.backlight.value = dials * lerp(0.55, 0.2, lamplit);
    materials.screens.value = screens * lerp(1, 0.13, lamplit);
    materials.strip.value.setRGB(1, 0.5, 0.2).multiplyScalar(lamplit * strips * 0.55);
    // What those lights throw on the cabin around them, helped a little: eyes adapt to the dark, film does not.
    light.glow[0].value.setRGB(1, 0.84, 0.6).multiplyScalar(lamplit * dials * 0.75);
    light.glow[1].value.setRGB(1, 0.8, 0.66).multiplyScalar(lamplit * screens * 0.8);
    light.glow[2].value.setRGB(1, 0.5, 0.2).multiplyScalar(lamplit * strips * 7);
  }

  /** Moves needles, screens and lamps on by `dt` seconds. */
  advance(dt: number, state: VehicleState): void {
    this.time += dt;
    this.wake(dt, state);
    this.needles.update(dt, state);
    for (const [name, pointer] of this.pointers) pointer.rotation.z = (-this.needles.angles[name] * Math.PI) / 180;
    this.screens.update(dt, state, this.awake);
    this.showLamps(state);

    const { shift, mode } = state;
    // In automatic the paddles only move when the driver pulls them.
    const paddling = shift.active && shift.asked && (mode === 'paddles' || mode === 'automatic');
    if (paddling && !this.shifting) this.pulled[shift.to > shift.from ? 'right' : 'left'] = 0;
    this.shifting = paddling;
    for (const side of ['left', 'right'] as const) {
      this.pulled[side] += dt;
      this.paddles[side].rotation.y = (side === 'left' ? 1 : -1) * PADDLE_PULL * thereAndBack(this.pulled[side], PULL);
    }
    this.moveHands(dt, state);
    this.feet.update(dt, state);
    this.late += dt;
  }

  /** The dash sleeps until the engine is first started. A car that is running when we first look has long been awake. */
  private wake(dt: number, state: VehicleState): void {
    const on = state.running || state.cranking;
    if (this.awake >= 0) this.awake += dt;
    else if (on) this.awake = this.looked ? 0 : 100;
    this.looked = true;
    this.shine();
  }

  /** Steers, and works the gear lever where the driver has to. */
  private moveHands(dt: number, state: VehicleState): void {
    const { stick, steering, knob } = this;
    const { shift, mode } = state;
    const byHand = mode === 'manual' || mode === 'clutch';
    const [left, right] = state.wheels;
    this.kick.step(dt, clamp((right.travel - left.travel) * KICK, -MOST_KICK, MOST_KICK));
    this.stay = Math.max(0, this.stay - dt);
    if (byHand && shift.active) {
      // The gearbox itself waits for the hand, so hand, lever and gears move as one.
      Object.assign(stick, { from: shift.from, to: shift.to, way: shift.lever });
      this.stay = HAND_STAYS;
    } else {
      const wanted = byHand ? state.gear : 0;
      if (wanted !== stick.to) {
        Object.assign(stick, { from: stick.to, to: wanted, way: 0 });
        if (byHand) this.stay = HAND_STAYS;
      }
      if (steering.right.away === 1 || !byHand) stick.way = Math.min(1, stick.way + dt / LEVER_TIME);
    }
    // A foot on the clutch means a shift is coming.
    if (mode === 'clutch' && state.clutch > 0.5) this.stay = Math.max(this.stay, 0.3);
    steering.update(dt, this.wheelAngle(state), state.speed, this.stay > 0);
    const [x, y] = leverPlace(stick.from, stick.to, stick.way);
    knob[0].step(dt, x);
    knob[1].step(dt, y);
  }

  /** Where the steering wheel is, in radians, left positive. */
  private wheelAngle(state: VehicleState): number {
    return state.steeringWheel + this.kick.value;
  }

  /** Sets everything that must match this exact moment. Call after the car has its place. */
  update(state: VehicleState, car: Object3D, toSun: Vector3, sunlight: Color): void {
    const angle = this.wheelAngle(state);
    this.wheel.rotation.z = angle;
    const [x, y] = this.knob;
    this.lever.rotation.set(-Math.atan((y.value * THROW) / LEVER), Math.atan((x.value * PLANE) / LEVER), 0);
    this.lever.updateMatrix();
    const { right, left } = this.steering;
    this.legs.update(this.feet);
    for (const name of ['throttle', 'brake', 'clutch'] as const) this.pads[name].rotation.x = SWING[name] * this.feet.pedals[name];
    const { pulled } = this;
    const flick = { right: thereAndBack(pulled.right, FLICK), left: thereAndBack(pulled.left, FLICK) };
    this.hands.update(this.late, right, left, flick, angle, this.wheelFrame, scratch.multiplyMatrices(this.leverFrame, this.lever.matrix));
    this.late = 0;
    this.light.grips.value.set(right.angle - angle, 1 - Math.max(right.lift, right.away), left.angle - angle, 1 - left.lift);
    this.light.sunGain = this.sunIsLamp ? LAMP_GAIN : SUN_GAIN;
    this.light.update(car, toSun, sunlight);
  }

  private showLamps(state: VehicleState): void {
    const warning = warningFor(state);
    const checking = state.cranking;
    const lit: Partial<Record<number, keyof typeof LAMP_COLORS>> = {};
    const show = (cell: number, on: boolean, color: keyof typeof LAMP_COLORS) => {
      if (this.awake >= 0 && (on || checking)) lit[cell] = color;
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
    const limit = this.redline - 150;
    const share = (state.rpm - this.redline * 0.747) / (limit - this.redline * 0.747);
    const flash = state.rpm > limit && this.time % 0.1 < 0.05;
    for (let i = 0; i < 10; i++) {
      const fromEnd = Math.min(i, 9 - i);
      (array as number[])[i] = state.running && (state.rpm > limit ? flash : share > fromEnd / 5) ? 1 : 0;
    }
  }

  get eye() {
    return this.model.eye;
  }
}

/** 0 before `start`, up to 1 at `peak`, and back to 0 at `end`. */
function thereAndBack(time: number, [start, peak, end]: readonly [number, number, number]): number {
  return time < peak ? smoothstep(start, peak, time) : 1 - smoothstep(peak, end, time);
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
