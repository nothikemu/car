import { renderGroup, uniform as perObject, uniformArray as listPerObject } from 'three/tsl';

/**
 * Numbers that are the same for everything in a picture. three.js would give each object its own copy, and compare and send
 * them all in every frame, which with a thousand objects is most of a frame's work. These go out once for each picture.
 */
export const uniform = ((...of: Parameters<typeof perObject>) => perObject(...of).setGroup(renderGroup)) as typeof perObject;
export const uniformArray = ((...of: Parameters<typeof listPerObject>) => (listPerObject(...of) as unknown as { setGroup(group: typeof renderGroup): unknown }).setGroup(renderGroup)) as typeof listPerObject;
