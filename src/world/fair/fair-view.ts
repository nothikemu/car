import { AdditiveBlending, CanvasTexture, ConeGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3, type Node, type Object3D } from 'three/webgpu';
import { abs, attribute, cameraPosition, cos, float, floor, fract, instanceIndex, max, mix, positionLocal, positionWorld, sin, smoothstep, step, texture, uniform, uv, varying, vec2, vec3 } from 'three/tsl';
import { quatFromHeading, type Vec3 } from '../../core/math';
import type { ModelName } from '../../render/fleet-model';
import type { Stranger } from '../../render/fleet-view';
import { createVehicleState } from '../../sim/vehicle-state';
import type { NightLights } from '../../render/night';
import type { Murmur, StageSpot } from '../../audio/gathering';
import { Crowd } from './crowd';
import { Kit, type Finish, type Triple } from './kit';
import type { Body, Kind } from './people-model';
import { Balloons, type Berth } from './balloons';
import { Fireworks } from './fireworks';
import { GROUND, PLACES, TENTS, type Barrier, type Person, type Site } from './site';

type Float = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/** The festival's colors: an evening sky over a green island. */
const CORAL: Triple = [0.62, 0.11, 0.07];
const AMBER: Triple = [0.72, 0.36, 0.05];
const TEAL: Triple = [0.02, 0.24, 0.25];
const PLUM: Triple = [0.17, 0.05, 0.16];
const CREAM: Triple = [0.7, 0.66, 0.57];
const STEEL: Finish = { color: [0.34, 0.35, 0.36] };
const BLACK: Finish = { color: [0.014, 0.014, 0.016] };
const WOOD: Finish = { color: [0.2, 0.12, 0.06] };

const WHEEL = { radius: 15.5, hub: 18.2, cabins: 18, speed: 0.07 };
/** The screen behind the stage, in meters. */
const SCREEN = { wide: 19, high: 8.6 };
const SIDE = { wide: 4.6, high: 7.4 };
/** Free balloons: over the harbor bay, the airfield, the western hills and the east coast. */
const AFLOAT: readonly Berth[] = [
  { x: 250, y: 130, z: 2050, drift: 120 }, { x: 1150, y: 175, z: 2250, drift: 150 }, { x: -420, y: 205, z: 1980, drift: 130 }, { x: 720, y: 240, z: 900, drift: 110 },
  { x: -1700, y: 120, z: -900, drift: 140 }, { x: -2400, y: 170, z: -350, drift: 160 }, { x: -2050, y: 215, z: -1150, drift: 120 }, { x: -1250, y: 150, z: -150, drift: 130 },
];
/** Fireworks go up while somebody is this near, in meters. */
const SHOWN = 2600;
/** Farther away than this nobody can tell whether the lights on the stage move. */
const LIVELY = 2200;

/** The festival beside the runway, by day and by night. */
export class FairView {
  readonly group = new Group();
  private readonly time = uniform(0);
  private readonly crowd: Crowd;
  private readonly rotor = new Group();
  private readonly cabins: InstancedMesh;
  private readonly beams: Object3D[] = [];
  private readonly balloons: Balloons;
  private readonly fireworks = new Fireworks();
  /** Cars on show before the barrier. */
  readonly parked: readonly Stranger[];

  constructor(
    readonly site: Site,
    /** People and barriers in other places. */
    private readonly others: { people: Person[]; barriers: Barrier[] },
    bodies: Record<Kind, Body>,
    private readonly night: NightLights,
    font = "'Overpass Variable', sans-serif",
  ) {
    const { group } = this;
    group.name = 'fair';
    // The screens keep time with the crowd.
    this.crowd = new Crowd(bodies, night);
    const still = new Group();
    still.position.set(site.x, site.y, site.z);
    still.rotation.y = site.heading;
    const cloth = this.createMaterial();
    const kit = new Kit();
    this.gate(kit);
    this.tents(kit);
    this.stage(kit);
    this.desk(kit);
    this.trucks(kit);
    this.flags(kit);
    this.wheelStand(kit);
    const site3d = new Mesh(kit.build(), cloth);
    site3d.castShadow = site3d.receiveShadow = true;
    still.add(site3d, ...this.banners(font), ...this.screens(font), ...this.stageLights(), ...this.bulbs());

    const wheel = new Mesh(this.wheelShape(), cloth);
    wheel.castShadow = wheel.receiveShadow = true;
    this.rotor.position.set(PLACES.wheel.a, WHEEL.hub, -PLACES.wheel.o);
    this.rotor.add(wheel, this.wheelBulbs());
    this.cabins = new InstancedMesh(this.cabinShape(), cloth, WHEEL.cabins);
    this.cabins.castShadow = this.cabins.receiveShadow = true;
    this.cabins.frustumCulled = false;
    still.add(this.rotor, this.cabins);
    group.add(still, this.fence(cloth));
    this.parked = this.park();

    const { balloons } = PLACES;
    this.balloons = new Balloons([...balloons.map(({ a, o }) => ({ ...site.at(a, o), drift: 0.35 })), ...AFLOAT], night);
    group.add(this.balloons.group, this.fireworks.mesh);

    // People stand on the map, not on the site, as they also do elsewhere.
    this.crowd.add([...site.people, ...others.people]);
    group.add(this.crowd.group);
  }

  /** A row of race cars, angled so that one can walk past them. */
  private park(): Stranger[] {
    const { site } = this;
    const row: readonly (readonly [ModelName, Triple, Triple, number])[] = [
      ['gheppio', [0.62, 0.1, 0.01], [0.02, 0.02, 0.02], 12], ['kite', [0.02, 0.08, 0.3], [0.7, 0.55, 0.05], 5], ['coupe', [0.55, 0.55, 0.53], [0.5, 0.03, 0.02], 27],
      ['condor', [0.015, 0.015, 0.017], [0.6, 0.38, 0.05], 70], ['finch', [0.62, 0.42, 0.02], [0.02, 0.02, 0.02], 3], ['osprey', [0.05, 0.15, 0.1], [0.68, 0.64, 0.55], 44],
    ];
    return row.map(([model, paint, stripe, number], i) => {
      const a = (i < 3 ? -46 : -14) + i * 11;
      const at = site.at(a, 4.4);
      const heading = site.heading + Math.PI - 0.62;
      const pose = createVehicleState();
      Object.assign(pose.position, { x: at.x, y: at.y, z: at.z });
      quatFromHeading(pose.orientation, heading);
      // Solid all around, like any car.
      const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
      const corner = (right: number, back: number) => ({ x: at.x + cos * right + sin * back, z: at.z - sin * right + cos * back });
      const corners = [corner(-0.95, -2.3), corner(0.95, -2.3), corner(0.95, 2.3), corner(-0.95, 2.3)];
      corners.forEach((p, k) => {
        const q = corners[(k + 1) % 4]!;
        site.solid.push({ kind: 'wall', ax: p.x, az: p.z, bx: q.x, bz: q.z, bottom: at.y - 1, top: at.y + 1.3 });
      });
      return { model, paint: [...paint], flakes: i % 2 ? 0.5 : 0.1, stripe: [...stripe], number, pose, left: 0, right: 0 };
    });
  }

  /** Painted steel, wood and cloth. Wind moves the cloth. */
  private createMaterial(): MeshStandardNodeMaterial {
    const more = attribute<'vec2'>('more', 'vec2');
    const tint = varying(attribute<'vec3'>('tint', 'vec3')) as unknown as Vec3Node;
    const material = new MeshStandardNodeMaterial({ roughness: 0.72, side: DoubleSide });
    const p = positionLocal;
    const wave = sin(this.time.mul(4.1).sub(p.x.mul(1.7)).add(p.y.mul(1.3)).add(p.z.mul(0.9)));
    material.positionNode = p.add(vec3(wave.mul(0.11), wave.mul(0.03), sin(this.time.mul(3.3).add(p.y.mul(2.1)).add(p.x)).mul(0.13)).mul(more.y));
    material.colorNode = tint;
    material.emissiveNode = this.night.shine(tint, { toCar: 0.25 }).add(tint.mul(varying(more.x)).mul(this.night.on));
    return material;
  }

  /** Where the fireworks go up: behind the stage. */
  private get behind(): Vec3 {
    return this.site.at(0, GROUND.deep + 45);
  }

  private gate(kit: Kit): void {
    const { a, o } = PLACES.gate;
    for (const side of [-1, 1]) kit.truss([a + side * 8.4, 0, -o], [a + side * 8.4, 8.2, -o], 0.7, STEEL).box([1.6, 0.5, 1.6], [a + side * 8.4, 0.25, -o], BLACK);
    kit.truss([a - 8.4, 7.9, -o], [a + 8.4, 7.9, -o], 0.6, STEEL);
    // Flooring from the gate to the stage.
    kit.box([5.4, 0.05, 74], [0, 0.03, -52], { color: [0.2, 0.19, 0.18] });
  }

  private tents(kit: Kit): void {
    const colors = [CORAL, CREAM, TEAL, AMBER, CREAM, PLUM];
    TENTS.forEach(({ a, o, turn }, i) => {
      const color = colors[i % colors.length]!;
      const [r, eave, peak] = [2.6, 2.55, 4.7];
      const at = (x: number, y: number, z: number): Triple => [a + x, y, -o + z];
      const corners = [[-r, -r], [r, -r], [r, r], [-r, r]] as const;
      for (const [k, [x, z]] of corners.entries()) {
        const [nx, nz] = corners[(k + 1) % 4]!;
        kit.bar(at(x, 0, z), at(x, eave, z), 0.045, STEEL);
        // Two slopes, steep at the top, as cloth hangs from a mast.
        const inner = ([p, q]: readonly [number, number]): Triple => at(p * 0.34, eave + (peak - eave) * 0.42, q * 0.34);
        kit.cloth([at(x, eave, z), at(nx, eave, nz), inner([nx, nz]), inner([x, z])], { color, glow: 0.22 }, [0.1, 0.1, 0, 0], 2);
        kit.cloth([inner([x, z]), inner([nx, nz]), at(0, peak, 0), at(0, peak, 0)], { color, glow: 0.22 }, [0, 0, 0, 0], 1);
        kit.cloth([at(x, eave - 0.34, z), at(nx, eave - 0.34, nz), at(nx, eave, nz), at(x, eave, z)], { color: CREAM, glow: 0.3 }, [0.25, 0.25, 0, 0], 2);
      }
      // A closed back, and a counter with things on it toward the path.
      kit.cloth([at(turn * r, 0, -r), at(turn * r, 0, r), at(turn * r, eave, r), at(turn * r, eave, -r)], { color: CREAM, glow: 0.34 }, [0, 0, 0, 0], 2);
      kit.box([0.7, 0.95, 4.6], at(-turn * (r - 0.55), 0.48, 0), WOOD);
      for (let n = 0; n < 9; n++) kit.box([0.3, 0.16 + ((n * 7) % 5) * 0.06, 0.3], at(-turn * (r - 0.55), 1.05 + ((n * 7) % 5) * 0.03, -1.9 + n * 0.47), { color: colors[(n + i) % 6]!, glow: 0.5 });
      kit.box([0.1, 0.1, 0.5], at(0, eave - 0.1, 0), { color: [1, 0.72, 0.42], glow: 14 });
    });
  }

  private stage(kit: Kit): void {
    const { a, o } = PLACES.stage;
    const front = -o + 7;
    kit.box([30, 1.7, 15], [a, 0.85, front - 7.5], BLACK).box([30.2, 0.12, 15.2], [a, 1.74, front - 7.5], { color: [0.045, 0.045, 0.05] });
    for (const x of [-15.5, 0, 15.5]) for (const z of [front - 0.4, front - 14.6]) if (x !== 0 || z < front - 10) kit.truss([a + x, 0, z], [a + x, 13.4, z], 0.62, STEEL);
    for (const z of [front - 0.4, front - 7.5, front - 14.6]) kit.truss([a - 15.8, 13.1, z], [a + 15.8, 13.1, z], 0.55, STEEL);
    for (const x of [-15.5, -7.8, 0, 7.8, 15.5]) kit.truss([a + x, 13.1, front], [a + x, 13.1, front - 15], 0.5, STEEL);
    // The roof is a sail that rises toward the crowd.
    kit.cloth([[a - 17, 14.9, front + 1.6], [a + 17, 14.9, front + 1.6], [a + 17, 13.7, front - 15.6], [a - 17, 13.7, front - 15.6]], { color: PLUM, glow: 0.3 }, [0.12, 0.12, 0, 0], 8);
    kit.cloth([[a - 17, 14.9, front + 1.6], [a + 17, 14.9, front + 1.6], [a + 17, 14, front + 1.7], [a - 17, 14, front + 1.7]], { color: CORAL, glow: 0.8 }, [0, 0, 0.4, 0.4], 10);
    // Loudspeakers hang in a curve on both sides, subs stand below.
    for (const side of [-1, 1]) {
      for (let k = 0; k < 10; k++) kit.box([1.35, 0.4, 0.8], [a + side * 12.9, 11.6 - k * 0.44, front + 0.5 + Math.sin(k * 0.13) * 0.55], BLACK, 0, k * 0.055);
      for (let k = 0; k < 4; k++) kit.box([1.3, 0.72, 1], [a + side * (6.5 + k * 1.45), 0.36, front + 1.1], BLACK);
    }
    // Drums on a riser, decks, two stacks, and microphones.
    kit.box([4, 0.5, 3], [a, 2.05, front - 9], BLACK);
    for (const [x, z, r] of [[-0.9, -8.4, 0.28], [0, -8.2, 0.42], [0.9, -8.4, 0.3], [-1.3, -9.4, 0.3], [1.3, -9.4, 0.34]] as const) kit.put(new CylinderGeometry(r, r, 0.4, 14), new Matrix4().setPosition(a + x, 2.7, front + z), { color: CORAL, glow: 0.4 });
    kit.box([3.4, 1, 0.9], [a - 6.5, 2.3, front - 6], { color: [0.03, 0.03, 0.035] }).box([1.6, 1.5, 0.8], [a + 6, 2.55, front - 8], BLACK).box([1.6, 1.5, 0.8], [a + 8, 2.55, front - 8], BLACK);
    for (const x of [-3, 0.3, 3.4]) kit.bar([a + x, 1.8, front - 2.4], [a + x + 0.05, 3.3, front - 2.3], 0.02, STEEL);
  }

  private desk(kit: Kit): void {
    const { a, o } = PLACES.desk;
    for (const x of [-2.4, 2.4]) for (const z of [-1.8, 1.8]) kit.truss([a + x, 0, -o + z], [a + x, 4.4, -o + z], 0.34, STEEL);
    kit.box([5.4, 0.16, 4.2], [a, 1.1, -o], BLACK).box([5.6, 0.14, 4.4], [a, 4.5, -o], { color: PLUM, glow: 0.3 });
    kit.box([3.8, 0.9, 0.9], [a, 1.65, -o - 1.1], BLACK).box([3.6, 0.03, 0.7], [a, 2.12, -o - 1.1], { color: [0.1, 0.5, 0.62], glow: 2.4 });
    kit.cloth([[a - 2.7, 0, -o + 2.5], [a + 2.7, 0, -o + 2.5], [a + 2.7, 2.1, -o + 2.4], [a - 2.7, 2.1, -o + 2.4]], { color: TEAL, glow: 0.25 }, [0.4, 0.4, 0, 0], 4);
  }

  private trucks(kit: Kit): void {
    [CORAL, CREAM, TEAL, AMBER].forEach((color, i) => {
      const { a, o, turn } = PLACES.trucks[i]!;
      const z = -o;
      kit.box([2.2, 2.3, 5.4], [a, 1.62, z], { color }).box([2, 1.7, 1.5], [a, 1.3, z - 3.3], { color });
      kit.box([1.8, 0.7, 0.1], [a, 1.75, z - 4.02], { color: [0.02, 0.025, 0.03] });
      // The hatch, the light inside, and the awning that was the hatch's lid.
      kit.box([0.06, 1.05, 3.4], [a + turn * 1.1, 1.95, z], { color: [0.9, 0.62, 0.34], glow: 3.2 });
      kit.box([1.1, 0.06, 3.5], [a + turn * 1.6, 2.66, z], { color: CREAM, glow: 0.4 }).box([0.36, 0.06, 3.4], [a + turn * 1.28, 1.36, z], WOOD);
      kit.box([0.05, 0.5, 2.4], [a + turn * 1.12, 3.02, z], { color: CREAM, glow: 1.2 });
      for (const wz of [-2.9, 1.7]) for (const side of [-1, 1]) kit.put(new CylinderGeometry(0.42, 0.42, 0.24, 14).rotateZ(Math.PI / 2), new Matrix4().setPosition(a + side * 1, 0.42, z + wz), BLACK);
    });
  }

  private flags(kit: Kit): void {
    const colors = [CORAL, AMBER, TEAL, CREAM, PLUM];
    for (let i = 0; i < 14; i++) {
      const a = -GROUND.half + 6 + (i * (2 * GROUND.half - 12)) / 13;
      if (Math.abs(a) < 9) continue;
      const z = -GROUND.from - 2.6;
      kit.bar([a, 0, z], [a, 5.6, z], 0.03, STEEL, 5);
      kit.cloth([[a, 1.6, z], [a + 0.85, 1.9, z], [a + 0.75, 5.1, z], [a, 5.5, z]], { color: colors[i % 5]!, glow: 0.35 }, [0, 1, 0.8, 0], 4);
    }
  }

  private wheelStand(kit: Kit): void {
    const { a, o } = PLACES.wheel;
    for (const z of [-1.9, 1.9]) {
      for (const x of [-7.4, 7.4]) kit.truss([a + x, 0, -o + z * 1.7], [a + Math.sign(x) * 0.3, WHEEL.hub, -o + z], 0.6, { color: CREAM, glow: 0.25 });
      kit.bar([a - 3.8, WHEEL.hub / 2, -o + z * 1.35], [a + 3.8, WHEEL.hub / 2, -o + z * 1.35], 0.12, STEEL);
    }
    kit.bar([a, WHEEL.hub, -o - 2.3], [a, WHEEL.hub, -o + 2.3], 0.45, STEEL, 12);
    kit.box([9, 0.5, 6], [a, 0.25, -o], BLACK).box([2.4, 2.4, 2], [a + 6.4, 1.2, -o + 4.4], { color: TEAL, glow: 0.6 });
  }

  /** The part of the wheel that turns, around its hub. */
  private wheelShape() {
    const kit = new Kit();
    const { radius, cabins } = WHEEL;
    const at = (k: number, r: number, z: number): Triple => [Math.cos((k / cabins) * 2 * Math.PI) * r, Math.sin((k / cabins) * 2 * Math.PI) * r, z];
    for (let k = 0; k < cabins; k++) {
      for (const z of [-1.15, 1.15]) {
        kit.bar(at(k, 0.4, z * 1.3), at(k, radius, z), 0.05, { color: CREAM, glow: 0.2 }, 5);
        kit.bar(at(k, radius, z), at(k + 1, radius, z), 0.09, { color: CORAL, glow: 0.5 }, 6);
        kit.bar(at(k, radius * 0.66, z), at(k + 1, radius * 0.66, z), 0.045, { color: CREAM, glow: 0.2 }, 5);
      }
      kit.bar(at(k, radius, -1.15), at(k, radius, 1.15), 0.07, STEEL, 5);
    }
    return kit.build();
  }

  private cabinShape() {
    const kit = new Kit();
    kit.put(new CylinderGeometry(0.86, 0.72, 0.95, 12), new Matrix4().setPosition(0, -1.75, 0), { color: TEAL, glow: 0.7 });
    kit.put(new ConeGeometry(1.02, 0.55, 12), new Matrix4().setPosition(0, -0.3, 0), { color: AMBER, glow: 0.7 });
    for (let i = 0; i < 4; i++) {
      const [x, z] = [Math.cos(i * 1.571 + 0.78) * 0.76, Math.sin(i * 1.571 + 0.78) * 0.76];
      kit.bar([x, -1.3, z], [x, -0.5, z], 0.03, STEEL, 5);
    }
    return kit.build();
  }

  /** Bulbs along the rim and the spokes that run around the wheel at night. */
  private wheelBulbs(): InstancedMesh {
    const spots: Vector3[] = [];
    const { radius, cabins } = WHEEL;
    for (let k = 0; k < 90; k++) for (const z of [-1.3, 1.3]) spots.push(new Vector3(Math.cos((k / 90) * 2 * Math.PI) * radius, Math.sin((k / 90) * 2 * Math.PI) * radius, z));
    for (let k = 0; k < cabins; k++) for (const r of [4, 6.5, 9, 11.5, 13.7]) spots.push(new Vector3(Math.cos((k / cabins) * 2 * Math.PI) * r, Math.sin((k / cabins) * 2 * Math.PI) * r, 1.35));
    const i = float(instanceIndex);
    const run = fract(i.div(90).mul(2).sub(this.time.mul(0.35)));
    const color = mix(vec3(1, 0.25, 0.1), vec3(0.1, 0.75, 0.8), smoothstep(0.35, 0.65, run));
    return this.lights(spots, 0.09, color.mul(run.mul(0.6).add(0.5)) as unknown as Vec3Node, 26);
  }

  /** Strings of warm bulbs across the path between the tents. */
  private bulbs(): InstancedMesh[] {
    const spots: Vector3[] = [];
    for (let o = 24; o <= 70; o += 5) {
      for (let i = 0; i <= 18; i++) {
        const t = i / 18 - 0.5;
        spots.push(new Vector3(t * 30, 4.7 - (1 - (t * 2) ** 2) * 1.15, -o + Math.sin(i + o) * 0.05));
      }
    }
    return [this.lights(spots, 0.055, vec3(1, 0.62, 0.28) as unknown as Vec3Node, 22)];
  }

  private lights(spots: readonly Vector3[], size: number, color: Vec3Node, bright: number): InstancedMesh {
    const material = new MeshBasicNodeMaterial();
    // By day they are milky glass.
    material.colorNode = mix(vec3(1.1, 1.08, 1), color.mul(bright), this.night.on);
    const mesh = new InstancedMesh(new IcosahedronGeometry(size, 1), material, spots.length);
    const matrix = new Matrix4();
    spots.forEach((spot, i) => mesh.setMatrixAt(i, matrix.makeTranslation(spot.x, spot.y, spot.z)));
    mesh.computeBoundingSphere();
    return mesh;
  }

  /** Big letters over the gate, for those who come and those who leave. */
  private banners(font: string): Mesh[] {
    const { a, o } = PLACES.gate;
    const [wide, high] = [15.4, 1.9];
    const canvas = Object.assign(document.createElement('canvas'), { width: 1640, height: 202 });
    const pen = canvas.getContext('2d')!;
    const ramp = pen.createLinearGradient(0, 0, 1640, 0);
    for (const [at, color] of [[0, '#3d1638'], [0.45, '#b8402c'], [1, '#e9a23b']] as const) ramp.addColorStop(at, color);
    pen.fillStyle = ramp;
    pen.fillRect(0, 0, 1640, 202);
    pen.fillStyle = '#fff6e4';
    pen.font = `800 138px ${font}`;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.letterSpacing = '10px';
    pen.fillText('Vesper Festival', 825, 110);
    const picture = new CanvasTexture(canvas);
    picture.colorSpace = SRGBColorSpace;
    picture.anisotropy = 8;
    const material = new MeshStandardNodeMaterial({ roughness: 0.8 });
    const seen = texture(picture, uv()).rgb;
    material.colorNode = seen;
    material.emissiveNode = seen.mul(this.night.on).mul(0.9);
    return [1, -1].map((side) => {
      const mesh = new Mesh(new PlaneGeometry(wide, high), material);
      mesh.position.set(a, 7.9, -o + side * 0.42);
      mesh.rotation.y = side > 0 ? 0 : Math.PI;
      return mesh;
    });
  }

  /** Screens on the stage: bars that dance to music, and now and then the name of the festival. */
  private screens(font: string): Mesh[] {
    const { a, o } = PLACES.stage;
    const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 464 });
    const pen = canvas.getContext('2d')!;
    pen.fillStyle = '#fff';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.font = `800 210px ${font}`;
    pen.fillText('Vesper', 512, 190);
    pen.font = `600 84px ${font}`;
    pen.fillText('all night, all island', 512, 352);
    const words = new CanvasTexture(canvas);
    const { time, night } = this;
    const { beat: beats } = this.crowd;
    const material = (columns: number, aspect: number, talks: boolean): MeshBasicNodeMaterial => {
      const one = new MeshBasicNodeMaterial();
      const at = uv();
      // Seen as the dots that such screens are made of: 2 cm apart.
      const cell = floor(at.x.mul(columns));
      const beat = abs(cos(beats.mul(Math.PI))).pow(6);
      const level = abs(sin(time.mul(cell.mul(0.37).fract().add(0.6).mul(3.1)).add(cell.mul(1.7)))).mul(0.55).add(beat.mul(0.3)).add(0.08);
      const bars = step(at.y, level).mul(smoothstep(0.02, 0.1, fract(at.x.mul(columns)))).mul(smoothstep(0.98, 0.9, fract(at.x.mul(columns))));
      const dusk = mix(mix(vec3(0.03, 0.26, 0.3), vec3(0.9, 0.16, 0.08), at.y), vec3(1, 0.62, 0.12), at.y.mul(at.y));
      const middle = at.sub(0.5).mul(vec2(aspect, 1));
      const rings = smoothstep(0.35, 0.5, sin(middle.length().mul(34).sub(time.mul(5.2)))).mul(0.5);
      const sky = mix(vec3(0.1, 0.02, 0.12), vec3(0.5, 0.08, 0.09), at.y.oneMinus()).mul(rings.add(0.35));
      const turn = fract(time.div(21));
      let picture = mix(sky, dusk, bars) as unknown as Vec3Node;
      if (talks) picture = mix(picture, mix(sky.mul(0.6), vec3(1, 0.93, 0.8), texture(words, at).r), smoothstep(0.7, 0.73, turn).mul(smoothstep(1, 0.97, turn))) as unknown as Vec3Node;
      one.colorNode = picture.mul(mix(float(6.5), float(2.3), night.on));
      return one;
    };
    const plane = (wide: number, high: number, x: number, y: number, z: number, turn: number, talks: boolean) => {
      const mesh = new Mesh(new PlaneGeometry(wide, high), material(Math.round(wide * 1.5), wide / high, talks));
      mesh.position.set(a + x, y, -o + z);
      mesh.rotation.y = turn;
      return mesh;
    };
    return [plane(SCREEN.wide, SCREEN.high, 0, 2.6 + SCREEN.high / 2, -7.1, 0, true), plane(SIDE.wide, SIDE.high, -19.6, 6.4, 5.6, 0.22, false), plane(SIDE.wide, SIDE.high, 19.6, 6.4, 5.6, -0.22, false)];
  }

  /** Moving lights under the roof, whose beams show in the evening air. */
  private stageLights(): Object3D[] {
    const { a, o } = PLACES.stage;
    const colors = [vec3(1, 0.25, 0.12), vec3(0.1, 0.8, 0.9), vec3(1, 0.62, 0.15), vec3(0.7, 0.2, 0.9)];
    const long = 46;
    return Array.from({ length: 10 }, (_, i) => {
      const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide });
      const fade = smoothstep(0, 1, uv().y).pow(2.4);
      const far = float(260).div(max(positionWorld.sub(cameraPosition).length(), 260));
      material.colorNode = (colors[i % 4] as unknown as Vec3Node).mul(0.1).mul(far).mul(smoothstep(0.35, 1, this.night.on)).mul(abs(cos(this.time.mul(0.7).add(i))).mul(0.7).add(0.3) as unknown as Float);
      material.opacityNode = fade;
      material.fog = false;
      const beam = new Group();
      const cone = new Mesh(new ConeGeometry(1.9, long, 16, 1, true).translate(0, -long / 2, 0), material);
      cone.renderOrder = 1;
      beam.add(cone);
      beam.position.set(a - 13.5 + i * 3, 12.7, -o + 5.5);
      beam.userData.index = i;
      this.beams.push(beam);
      return beam;
    });
  }

  /** Steel barriers all around. */
  private fence(material: MeshStandardNodeMaterial): InstancedMesh {
    const kit = new Kit();
    const [half, high] = [1.17, 1.08];
    kit.bar([-half, 0.16, 0], [half, 0.16, 0], 0.019, STEEL).bar([-half, high, 0], [half, high, 0], 0.019, STEEL);
    for (const x of [-half, half]) kit.bar([x, 0.02, 0], [x, high, 0], 0.019, STEEL);
    for (let i = 1; i < 16; i++) kit.bar([-half + (i * 2 * half) / 16, 0.16, 0], [-half + (i * 2 * half) / 16, high, 0], 0.007, STEEL, 4);
    for (const x of [-0.75, 0.75]) kit.box([0.05, 0.03, 0.62], [x, 0.02, 0], STEEL);
    const barriers = [...this.site.barriers, ...this.others.barriers];
    const mesh = new InstancedMesh(kit.build(), material, barriers.length);
    const [matrix, turn, one] = [new Matrix4(), new Quaternion(), new Vector3(1, 1, 1)];
    barriers.forEach(({ x, y, z, heading }, i) => mesh.setMatrixAt(i, matrix.compose(new Vector3(x, y, z), turn.setFromAxisAngle(new Vector3(0, 1, 0), heading), one)));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  /** The stage, and the way its loudspeakers point. */
  get loudspeakers(): StageSpot {
    const { x, z } = this.site.at(PLACES.stage.a, PLACES.stage.o);
    return { x, z, heading: this.site.heading + Math.PI };
  }

  /** Keeps time with the music, in beats. Without any, everybody hears their own. */
  dance(dt: number, beats: number | null): void {
    const { beat } = this.crowd;
    beat.value = (beats ?? beat.value + dt * 2.03) % 1024;
  }

  murmur(here: { x: number; z: number }): Murmur {
    return this.crowd.murmur(here);
  }

  /** Fireworks that have burst since somebody asked last. */
  bangs(): { x: number; y: number; z: number }[] {
    return this.fireworks.heard.splice(0);
  }

  /** `eye` is on the map, and `dark` how dark it is, 0 to 1. */
  update(dt: number, eye: Vec3, cars: readonly { position: Vec3; velocity: Vec3 }[], { wind, rain }: { wind: number; rain: number }, dark: number, origin: { x: number; z: number }): void {
    const { site, rotor, cabins, beams, night } = this;
    this.time.value = (this.time.value + dt) % 3600;
    const t = this.time.value;
    const away = Math.hypot(eye.x - site.x, eye.z - site.z);
    this.crowd.update(dt, eye, cars);
    this.balloons.update(dt, wind, rain);
    this.fireworks.update(dt, dark > 0.7 && rain < 0.1 && away < SHOWN, this.behind, origin);
    if (away > LIVELY) return;
    rotor.rotation.z = t * WHEEL.speed;
    const [matrix, turn, one] = [new Matrix4(), new Quaternion(), new Vector3(1, 1, 1)];
    for (let k = 0; k < WHEEL.cabins; k++) {
      const angle = rotor.rotation.z + (k / WHEEL.cabins) * 2 * Math.PI;
      // They swing a little as they go around.
      turn.setFromAxisAngle(new Vector3(0, 0, 1), Math.sin(t * 0.8 + k * 2.3) * 0.05);
      cabins.setMatrixAt(k, matrix.compose(new Vector3(rotor.position.x + Math.cos(angle) * WHEEL.radius, rotor.position.y + Math.sin(angle) * WHEEL.radius, rotor.position.z), turn, one));
    }
    cabins.instanceMatrix.needsUpdate = true;
    for (const beam of beams) {
      const i = beam.userData.index as number;
      beam.visible = night.on.value > 0.35;
      // Out over the crowd, each on its own way.
      beam.rotation.set(0.75 + Math.sin(t * 0.63 + i * 0.9) * 0.45, 0, Math.sin(t * 0.47 + i * 1.7) * 0.6);
    }
  }
}

