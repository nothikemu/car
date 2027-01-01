import { Group, type PerspectiveCamera } from 'three/webgpu';
import type { Vec3 } from '../../core/math';
import type { Assets } from '../../render/assets';
import { createLandMaterial, eyePlace, type LandTextures } from '../../render/materials/land';
import { eyeOnMap, windForce, windTime } from '../../render/materials/trees';
import type { NightLights } from '../../render/night';
import { still } from '../../render/still';
import type { WorldOrigin } from '../../render/world-origin';
import { originPlace } from '../../render/world-place';
import { Forest } from './forest';
import { ForestView } from './forest-view';
import { BEDS } from './grass';
import { GrassView } from './grass-view';
import type { Loose } from '../breakables';
import { Lamps } from './lamps';
import { createLampsView } from './lamps-view';
import { Lot } from '../fair/site';
import type { Land } from './land';
import { LandView } from './land-view';
import { RoadsView } from './roads-view';
import { SeaView } from './sea-view';
import { createSignsView } from './signs-view';
import { TownView } from './town-view';

/** Milliseconds per frame that new patches of land may take. */
const BUDGET = 3;

/** Everything of the island that is drawn, in world meters inside `group`. */
export class IslandView {
  readonly group = new Group();
  readonly lamps: Lamps;
  /** Posts and signs that a car can knock over. */
  readonly loose: Loose[] = [];
  readonly sea: SeaView;
  private readonly patches: LandView;
  readonly roads: RoadsView;
  readonly forest: Forest;
  private readonly trees: ForestView;
  private readonly town: TownView;
  readonly grass: GrassView[];
  private wind = 4;

  constructor(
    readonly land: Land,
    assets: Assets,
    readonly maps: LandTextures,
    night: NightLights,
  ) {
    this.group.name = 'island';
    this.patches = new LandView(land, createLandMaterial(maps, night));
    this.roads = new RoadsView(land, assets, maps, createLandMaterial(maps, night, { patches: false }), night);
    this.lamps = new Lamps(land, this.roads.ribbons.mouths);
    this.sea = new SeaView(assets.water, maps, night);
    land.tended = new Lot(land).tended;
    this.forest = new Forest(land);
    this.trees = new ForestView(this.forest, assets.trees, { color: assets.treeColor, cards: assets.treeCards, normals: assets.treeNormals, noise: assets.noise }, night);
    this.town = new TownView(land, assets.noise, night);
    this.grass = BEDS.map((beds) => new GrassView(land, beds, maps, night));
    this.group.add(this.patches.group, this.roads.group, this.trees.group, this.town.group, ...this.grass.map(({ mesh }) => mesh), still(createLampsView(this.lamps, night, this.loose)), still(createSignsView(land, night, this.loose)));
  }

  /** Lets the trees and the sea feel the wind, in m/s. */
  setWind(wind: number): void {
    this.wind = wind;
    windForce.value = wind / 4;
    this.sea.rough.value = 0.72 + wind / 14;
  }

  /** Share of the grass, and how far away trees stay models and stay visible at all, compared to the full picture. */
  setDetail(grass: number, trees: number, forest: number): void {
    for (const view of this.grass) view.thin(grass);
    this.trees.setReach(trees, forest);
  }

  /** Moves everything that depends on where the camera is. Its position is in world meters. */
  update(eye: Vec3, origin: WorldOrigin, dt: number, camera: PerspectiveCamera): void {
    originPlace.value.set(origin.x, origin.z);
    eyePlace.value.set(eye.x - origin.x, eye.y, eye.z - origin.z);
    this.sea.update(eye.x - origin.x, eye.z - origin.z, dt);
    this.patches.update(eye, BUDGET);
    eyeOnMap.value.set(eye.x, eye.y, eye.z);
    for (const grass of this.grass) grass.update(eye);
    windTime.value += dt * (0.55 + this.wind / 9);
    camera.updateMatrixWorld();
    this.trees.update(eye, camera, { x: -origin.x, z: -origin.z });
    this.town.update(eye, dt);
  }

  /** Makes everything around a camera at once, however long it takes. For loading and for jumps. */
  settle(eye: Vec3): void {
    while (this.patches.update(eye, Infinity) > 0);
    for (const grass of this.grass) grass.update(eye, true);
  }
}
