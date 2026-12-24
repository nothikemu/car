import { Matrix4, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import type { MirrorPane } from '../../src/render/cockpit/model';
import { mirrorView } from '../../src/render/cockpit/mirror-view';

/** A mirror 1 m ahead of the eye, square to it, 0.4 m wide. */
const flat: MirrorPane = { center: [0, 1, -1], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], size: [0.4, 0.2] };
const eye = new Vector3(0, 1, 0);

/** Where a point in the car shows up on the pane, from 0 to 1 across and up as the driver sees it. */
function spot(pane: MirrorPane, from: Vector3, point: Vector3, bulge = 1): [number, number] {
  const { place, window } = mirrorView(pane, from, bulge);
  const seen = point.clone().applyMatrix4(new Matrix4().copy(place).invert());
  const [x, y] = [(seen.x / -seen.z) * window.near, (seen.y / -seen.z) * window.near];
  // The picture is taken from behind the glass, so it reads backwards.
  return [1 - (x - window.left) / (window.right - window.left), (y - window.bottom) / (window.top - window.bottom)];
}

describe('what a mirror shows', () => {
  test('things straight behind the eye are in the middle', () => {
    const [x, y] = spot(flat, eye, new Vector3(0, 1, 10));
    expect(x).toBeCloseTo(0.5);
    expect(y).toBeCloseTo(0.5);
  });

  test('things behind on the right are on the right, as in a real mirror', () => {
    const [x] = spot(flat, eye, new Vector3(1, 1, 10));
    expect(x).toBeGreaterThan(0.6);
    // Light from there meets the glass where in and out angles match: 1 m across over 12 m of path, 1 m from the eye.
    expect(x).toBeCloseTo(0.5 + 1 / 12 / 0.4, 3);
  });

  test('moving the head to the right shows more of the left', () => {
    const behind = new Vector3(0, 1, 30);
    expect(spot(flat, new Vector3(0.05, 1, 0), behind)[0]).toBeGreaterThan(spot(flat, eye, behind)[0]);
  });

  test('a bulging mirror shows the same things smaller', () => {
    const point = new Vector3(1, 1, 10);
    expect(spot(flat, eye, point, 2)[0]).toBeLessThan(spot(flat, eye, point)[0]);
    expect(spot(flat, eye, point, 2)[0]).toBeGreaterThan(0.5);
  });

  test('nothing between the glass and the eye behind it gets in the way', () => {
    expect(mirrorView(flat, eye, 1).window.near).toBeCloseTo(1);
  });
});
