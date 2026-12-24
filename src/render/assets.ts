import { ImageBitmapLoader, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture, TextureLoader, type Group } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { CockpitTextures } from './cockpit/materials';
import { unpackHands, type HandsModel } from './cockpit/hands-model';
import { unpackCockpit, type CockpitModel } from './cockpit/model';

export interface Assets {
  asphaltColor: Texture;
  asphaltDetail: Texture;
  groundColor: Texture;
  groundDetail: Texture;
  noise: Texture;
  undercarOcclusion: Texture;
  coupe: Group;
  cockpit: CockpitModel;
  hands: HandsModel;
  cockpitTextures: CockpitTextures;
}

/**
 * The models travel inside the build as text. Some hosts refuse to serve files like .glb, and separate chunks still load
 * alongside the textures.
 */
function decode(address: string): Uint8Array<ArrayBuffer> {
  const text = atob(address.slice(address.indexOf(',') + 1));
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

async function loadCoupe(): Promise<Group> {
  const { default: address } = await import('../../models/coupe.glb?inline');
  return (await new GLTFLoader().parseAsync(decode(address).buffer, '')).scene;
}

async function loadCockpit(): Promise<CockpitModel> {
  const { default: address } = await import('../../models/cockpit.bin?inline');
  return unpackCockpit(decode(address));
}

const COCKPIT_GRAINS = ['leather', 'suede', 'carbon', 'brushed', 'plastic', 'weave', 'carpet', 'seam', 'glove', 'wear'] as const satisfies readonly (keyof CockpitTextures)[];

async function loadHands(): Promise<HandsModel> {
  const { default: address } = await import('../../models/hands.bin?inline');
  return unpackHands(decode(address));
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

  let arrived = 0;
  const total = 19;
  const count = <T>(part: Promise<T>): Promise<T> =>
    part.then((value) => {
      onProgress(++arrived / total);
      return value;
    });

  const [asphaltColor, asphaltDetail, groundColor, groundDetail, noise, undercarOcclusion, coupe, cockpit, hands, ...grains] = await Promise.all([
    count(surface('asphalt_color.webp', true)),
    count(surface('asphalt_detail.webp', false)),
    count(surface('ground_color.webp', true)),
    count(surface('ground_detail.webp', false)),
    // Soft patterns gain nothing from sharp filtering at a distance.
    count(surface('noise.webp', false, 2)),
    count(surface('undercar_ao.png', false, 1)),
    count(loadCoupe()),
    count(loadCockpit()),
    count(loadHands()),
    ...COCKPIT_GRAINS.map((name) => count(packed(name))),
  ]);
  const cockpitTextures = Object.fromEntries(COCKPIT_GRAINS.map((name, i) => [name, grains[i]])) as unknown as CockpitTextures;
  return { asphaltColor, asphaltDetail, groundColor, groundDetail, noise, undercarOcclusion, coupe, cockpit, hands, cockpitTextures };
}
