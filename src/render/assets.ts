import { DataArrayTexture, DataTexture, ImageBitmapLoader, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture, TextureLoader } from 'three/webgpu';
import { loadCar, type CarKit } from './car-model';
import type { CockpitTextures } from './cockpit/materials';
import { unpackFleet, type FleetModels } from './fleet-model';
import { unpackHands, type HandsModel } from './cockpit/hands-model';
import { bytesOf } from './inline';
import { unpackCockpit, type CockpitModel } from './cockpit/model';
import { unpackIsland, type IslandData } from '../world/island/data';
import { unpackTrees, type TreeModels } from '../world/island/trees-model';
import { loadPeople, type Body, type Kind } from '../world/fair/people-model';
import type { Pattern } from '../world/puddles';

export interface Assets {
  asphaltColor: Texture;
  asphaltDetail: Texture;
  /** Seven materials of the ground, stacked: color, and slope with height. */
  landColor: DataArrayTexture;
  landShape: DataArrayTexture;
  water: Texture;
  island: IslandData;
  /** Leaves and bark in layers, pictures of whole trees for the distance, and which way their leaves face. */
  treeColor: DataArrayTexture;
  treeCards: Texture;
  treeNormals: Texture;
  trees: TreeModels;
  noise: Texture;
  /** Where clouds stand, and the same numbers for the processor. */
  clouds: Texture & { pixels?: Pattern };
  /** The numbers of `noise`, for the tires: puddles stand where it is high. */
  hollows: Pattern;
  /** Shapes of smoke and dust. */
  smoke: Texture;
  undercarOcclusion: Texture;
  /** The car that the cabin was built into. The others come when someone wants to see them, see car-model.ts. */
  coupe: CarKit;
  /** Every other car: lighter copies for rivals, and everyday vehicles. */
  fleet: FleetModels;
  cockpit: CockpitModel;
  hands: HandsModel;
  cockpitTextures: CockpitTextures;
  people: Record<Kind, Body>;
}

/**
 * The models travel inside the build as text. Some hosts refuse to serve files like .glb, and separate chunks still load
 * alongside the textures.
 */
async function loadCockpit(): Promise<CockpitModel> {
  const { default: address } = await import('../../models/cockpit.bin?inline');
  return unpackCockpit(bytesOf(address));
}

const COCKPIT_GRAINS = ['leather', 'suede', 'carbon', 'brushed', 'plastic', 'weave', 'carpet', 'seam', 'glove', 'wear'] as const satisfies readonly (keyof CockpitTextures)[];

async function loadHands(): Promise<HandsModel> {
  const { default: address } = await import('../../models/hands.bin?inline');
  return unpackHands(bytesOf(address));
}

async function loadIsland(): Promise<IslandData> {
  const { default: address } = await import('../../models/island.bin?inline');
  return unpackIsland(bytesOf(address));
}

async function loadTrees(): Promise<TreeModels> {
  const { default: address } = await import('../../models/trees.bin?inline');
  return unpackTrees(bytesOf(address));
}

async function loadFleet(): Promise<FleetModels> {
  const { default: address } = await import('../../models/fleet.bin?inline');
  return unpackFleet(bytesOf(address));
}

/** Square pictures on top of each other in one file, as layers of one texture. */
async function loadLayers(file: string, isColor: boolean, anisotropy: number): Promise<DataArrayTexture> {
  const picture = await new ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).loadAsync(`${import.meta.env.BASE_URL}textures/${file}`);
  const { width, height } = picture;
  const pen = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d', { willReadFrequently: true })!;
  pen.drawImage(picture, 0, 0);
  const layers = new DataArrayTexture(new Uint8Array(pen.getImageData(0, 0, width, height).data.buffer), width, width, height / width);
  picture.close();
  layers.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
  layers.wrapS = layers.wrapT = RepeatWrapping;
  layers.minFilter = LinearMipmapLinearFilter;
  layers.magFilter = LinearFilter;
  layers.generateMipmaps = true;
  layers.anisotropy = Math.min(anisotropy, 8);
  layers.needsUpdate = true;
  return layers;
}

/** Loads everything the scene needs. `onProgress` gets a share from 0 to 1. */
export async function loadAssets(maxAnisotropy: number, onProgress: (share: number) => void): Promise<Assets> {
  const images = new TextureLoader();
  const surface = async (file: string, isColor: boolean, anisotropy = maxAnisotropy) => {
    const texture = await images.loadAsync(`${import.meta.env.BASE_URL}textures/${file}`);
    texture.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = anisotropy;
    return texture;
  };

  // These pack four unrelated values in one image. The browser must not blend them with each other.
  const exact = new ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'flipY' });
  const packed = async (file: string) => {
    const texture = new Texture(await exact.loadAsync(`${import.meta.env.BASE_URL}textures/cockpit/${file}.webp`));
    texture.flipY = false;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = maxAnisotropy;
    texture.needsUpdate = true;
    return texture;
  };

  // Pictures with see-through parts, whose hidden colors must stay as they are.
  const picture = async (file: string, isColor: boolean) => {
    const texture = new Texture(await exact.loadAsync(`${import.meta.env.BASE_URL}textures/${file}`));
    texture.flipY = false;
    texture.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
    texture.anisotropy = 2;
    texture.needsUpdate = true;
    return texture;
  };

  // Some pictures the processor reads too.
  const numbers = async (file: string): Promise<Pattern> => {
    const picture = await new ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).loadAsync(`${import.meta.env.BASE_URL}textures/${file}`);
    const { width: size } = picture;
    const pen = Object.assign(document.createElement('canvas'), { width: size, height: size }).getContext('2d', { willReadFrequently: true })!;
    pen.drawImage(picture, 0, 0);
    return { size, data: pen.getImageData(0, 0, size, size).data };
  };
  const loadClouds = async (): Promise<Assets['clouds']> => {
    const pixels = await numbers('clouds.webp');
    const map = new DataTexture(new Uint8Array(pixels.data), pixels.size, pixels.size);
    map.wrapS = map.wrapT = RepeatWrapping;
    map.minFilter = LinearMipmapLinearFilter;
    map.magFilter = LinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return Object.assign(map, { pixels });
  };

  let arrived = 0;
  const total = 30;
  const count = <T>(part: Promise<T>): Promise<T> =>
    part.then((value) => {
      onProgress(++arrived / total);
      return value;
    });

  const [asphaltColor, asphaltDetail, landColor, landShape, water, island, treeColor, treeCards, treeNormals, trees, noise, clouds, hollows, smoke, undercarOcclusion, coupe, fleet, cockpit, hands, people, ...grains] = await Promise.all([
    count(surface('asphalt_color.webp', true)),
    count(surface('asphalt_detail.webp', false)),
    count(loadLayers('land_color.webp', true, maxAnisotropy)),
    count(loadLayers('land_shape.webp', false, maxAnisotropy)),
    count(surface('water.webp', false)),
    count(loadIsland()),
    count(loadLayers('tree_color.webp', true, 4)),
    count(picture('tree_cards.webp', true)),
    count(picture('tree_normals.webp', false)),
    count(loadTrees()),
    // Soft patterns gain nothing from sharp filtering at a distance.
    count(surface('noise.webp', false, 2)),
    count(loadClouds()),
    count(numbers('noise.webp')),
    count(surface('smoke.webp', false, 1)),
    count(surface('undercar_ao.png', false, 1)),
    count(loadCar('coupe')),
    count(loadFleet()),
    count(loadCockpit()),
    count(loadHands()),
    count(loadPeople()),
    ...COCKPIT_GRAINS.map((name) => count(packed(name))),
  ]);
  const cockpitTextures = Object.fromEntries(COCKPIT_GRAINS.map((name, i) => [name, grains[i]])) as unknown as CockpitTextures;
  return { asphaltColor, asphaltDetail, landColor, landShape, water, island, treeColor, treeCards, treeNormals, trees, noise, clouds, hollows, smoke, undercarOcclusion, coupe, fleet, cockpit, hands, people, cockpitTextures };
}
