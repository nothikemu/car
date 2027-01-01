import type { BufferAttribute, InterleavedBuffer } from 'three/webgpu';

/** A longer list than this is not worth keeping. */
const LONG = 400;

/**
 * Tells the graphics card which numbers of a buffer have changed. They stay on the list until they have been sent, however
 * often this is called before the next picture. Buffers must not be marked as `DynamicDrawUsage`: three.js sends those
 * whole, for every picture and every shadow map, whether anything changed or not.
 */
export function send(buffer: BufferAttribute | InterleavedBuffer, start = 0, count = buffer.array.length): void {
  if (buffer.updateRanges.length > LONG) {
    buffer.clearUpdateRanges();
    [start, count] = [0, buffer.array.length];
  }
  buffer.addUpdateRange(start, count);
  buffer.needsUpdate = true;
}
