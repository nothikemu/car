import { LoadingManager, NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader, type Group, type Texture } from 'three/webgpu';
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

/** Loads every file the scene needs. `onProgress` gets a share from 0 to 1. */
export async function loadAssets(maxAnisotropy: number, onProgress: (share: number) => void): Promise<Assets> {
  const manager = new LoadingManager();
  manager.onProgress = (_url, loaded, total) => onProgress(loaded / total);
  manager.setURLModifier((url) => (url.startsWith('blob:') || url.startsWith('data:') ? url : import.meta.env.BASE_URL + url));

  const images = new TextureLoader(manager);
  const surface = async (file: string, isColor: boolean, anisotropy = maxAnisotropy) => {
    const texture = await images.loadAsync(`textures/${file}`);
    texture.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = anisotropy;
    return texture;
  };

  const [asphaltColor, asphaltDetail, groundColor, groundDetail, noise, undercarOcclusion, model] = await Promise.all([
    surface('asphalt_color.webp', true),
    surface('asphalt_detail.webp', false),
    surface('ground_color.webp', true),
    surface('ground_detail.webp', false),
    // Soft patterns gain nothing from sharp filtering at a distance.
    surface('noise.webp', false, 2),
    surface('undercar_ao.png', false, 1),
    new GLTFLoader(manager).loadAsync('models/coupe.glb'),
  ]);
  return { asphaltColor, asphaltDetail, groundColor, groundDetail, noise, undercarOcclusion, coupe: model.scene };
}
