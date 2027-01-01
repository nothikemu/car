import { Vector2 } from 'three/webgpu';
import { positionWorld } from 'three/tsl';
import { uniform } from './uniforms';

/** Small things near the camera. Only the main view draws them, not the mirrors. */
export const NEAR_LAYER = 5;

/** Where the renderer's coordinates start, in world meters. Set each frame by the scene. */
export const originPlace = uniform(new Vector2());

/** Position on the map, east and south, in world meters: for looking things up in maps of the whole island. */
export const mapPosition = positionWorld.xz.add(originPlace);
