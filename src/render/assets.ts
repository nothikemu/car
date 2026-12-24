import { NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader, type Group, type Texture } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export interface Assets {
  asphaltColor: Texture;
  asphaltDetail: Texture;
  groundColor: Texture;
  groundDetail: Texture;
  noise: Texture;
  undercarOcclusion: Texture;
  coupe: Group;
}

/**
 * The car model travels inside the build as text. Some hosts refuse to serve .glb files, and a separate chunk still
 * loads alongside the textures.
 */
async function loadCoupe(): Promise<Group> {
  const { default: address } = await import('../../models/coupe.glb?inline');
  const text = atob(address.slice(address.indexOf(',') + 1));
  const bytes = Uint8Array.from(text, (character) => character.charCodeAt(0));
  return (await new GLTFLoader().parseAsync(bytes.buffer, '')).scene;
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

  let arrived = 0;
  const count = <T>(part: Promise<T>): Promise<T> =>
    part.then((value) => {
      onProgress(++arrived / 7);
      return value;
    });

  const [asphaltColor, asphaltDetail, groundColor, groundDetail, noise, undercarOcclusion, coupe] = await Promise.all([
    count(surface('asphalt_color.webp', true)),
    count(surface('asphalt_detail.webp', false)),
    count(surface('ground_color.webp', true)),
    count(surface('ground_detail.webp', false)),
    // Soft patterns gain nothing from sharp filtering at a distance.
    count(surface('noise.webp', false, 2)),
    count(surface('undercar_ao.png', false, 1)),
    count(loadCoupe()),
  ]);
  return { asphaltColor, asphaltDetail, groundColor, groundDetail, noise, undercarOcclusion, coupe };
}
