import { readFileSync } from 'node:fs';
import { Matrix4, Mesh, Texture, Vector3, type InterleavedBufferAttribute } from 'three/webgpu';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { unpackFleet } from '../../src/render/fleet-model';
import { FleetView, type Stranger } from '../../src/render/fleet-view';
import { NightLights } from '../../src/render/night';
import { WorldOrigin } from '../../src/render/world-origin';

/** A canvas that nobody looks at. */
const canvas = () => {
  const context = new Proxy({}, { get: () => () => undefined, set: () => true });
  return { width: 0, height: 0, getContext: () => context };
};

const stranger = (x: number, y: number, z: number, heading: number, speed = 0): Stranger => ({
  model: 'sedan',
  paint: [0.1, 0.2, 0.3],
  flakes: 0,
  stripe: [0, 0, 0],
  number: 0,
  left: 0,
  right: 0,
  going: { x: -Math.sin(heading) * speed, y: 0, z: -Math.cos(heading) * speed },
  pose: {
    position: { x, y, z },
    orientation: { x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) },
    slope: { x: 0, y: 1, z: 0 },
    brake: 0,
    wheels: [0, 1, 2, 3].map(() => ({ steer: 0, spin: 0, travel: 0 })),
  },
});

/** Where each car of a mesh stands, as the graphics card is told. */
function places(mesh: Mesh): Matrix4[] {
  const count = (mesh.geometry as unknown as { instanceCount: number }).instanceCount;
  const rows = ['row0', 'row1', 'row2'].map((name) => mesh.geometry.getAttribute(name) as unknown as InterleavedBufferAttribute);
  return Array.from({ length: count }, (_, i) => {
    const [a, b, c] = rows.map((row) => [row.getX(i), row.getY(i), row.getZ(i), row.getW(i)] as const) as [Row, Row, Row];
    return new Matrix4().set(...a, ...b, ...c, 0, 0, 0, 1);
  });
}
type Row = readonly [number, number, number, number];

describe('the other cars', () => {
  let view: FleetView;
  const origin = new WorldOrigin();

  beforeAll(async () => {
    vi.stubGlobal('document', { createElement: canvas });
    view = new FleetView(await unpackFleet(readFileSync('models/fleet.bin')), new Texture(), new NightLights());
  });

  const meshes = () => view.group.children.filter((child): child is Mesh => child instanceof Mesh && child.visible);

  test('have their shade right below them, and their wheels at their corners', () => {
    const cars = [stranger(12, 3, -20, 0.7), stranger(-31, 4, 8, 2.9)];
    view.update(cars, { x: 0, y: 2, z: 0 }, origin, 0);
    const all = meshes().map((mesh) => places(mesh));
    const shades = places((view as unknown as { shades: { mesh: Mesh } }).shades.mesh);
    expect(shades.length).toBe(2);
    shades.forEach((shade, i) => {
      const { x, y, z } = cars[i]!.pose.position;
      const at = new Vector3().setFromMatrixPosition(shade);
      expect(at.distanceTo(new Vector3(x - origin.x, y + 0.012, z - origin.z))).toBeLessThan(1e-3);
      // It lies along the car.
      const long = new Vector3(0, 0, -1).transformDirection(shade);
      const heading = [0.7, 2.9][i]!;
      expect(long.dot(new Vector3(-Math.sin(heading), 0, -Math.cos(heading)))).toBeCloseTo(1, 3);
    });
    // Both are about as far away, so one mesh has all their wheels.
    const wheels = all.find((some) => some.length === 8) ?? [];
    expect(wheels.length).toBe(8);
    for (const wheel of wheels) {
      const at = new Vector3().setFromMatrixPosition(wheel);
      const near = Math.min(...cars.map(({ pose: { position: p } }) => Math.hypot(at.x + origin.x - p.x, at.z + origin.z - p.z)));
      expect(near).toBeGreaterThan(1);
      expect(near).toBeLessThan(2.2);
    }
  });

  test('have spokes that turn into a haze when they drive, but not while a shutter catches them', () => {
    const count = (speed: number, smears: boolean) => {
      view.update([stranger(3, 0, -4, 0, speed)], { x: 0, y: 1, z: 0 }, origin, 0, smears);
      return meshes().filter((mesh) => mesh.renderOrder === 2 && (mesh.geometry as unknown as { instanceCount: number }).instanceCount === 4 && mesh.geometry.getAttribute('room')).length;
    };
    expect([count(0, true), count(25, true), count(25, false)]).toEqual([0, 1, 0]);
  });
});
