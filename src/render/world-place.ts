import { Vector2 } from 'three/webgpu';
import { positionWorld, uniform } from 'three/tsl';

/** Where the renderer's coordinates start, in world meters. Set each frame by the scene. */
export const originPlace = uniform(new Vector2());

/** Position on the map, east and south, in world meters: for looking things up in maps of the whole island. */
export const mapPosition = positionWorld.xz.add(originPlace);
