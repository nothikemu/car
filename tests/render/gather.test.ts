import { BoxGeometry, BufferAttribute, BufferGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial, Vector3, type Material } from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { gather } from '../../src/render/gather';

/** A triangle at a place, with a number of its own in each corner. */
function triangle(material: Material, x: number, y: number, z: number, number: number): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 1]), 3));
  geometry.setAttribute('tag', new BufferAttribute(new Int8Array([number, number, number]), 1, true));
  geometry.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2]), 1));
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  return mesh;
}

/** Every triangle on the map with its number, sorted. */
function corners(group: Group): string[] {
  const out: string[] = [];
  for (const mesh of group.children as Mesh[]) {
    const { geometry, position } = mesh;
    const [at, tag] = [geometry.getAttribute('position'), geometry.getAttribute('tag')];
    if (!tag) continue;
    for (let t = 0; t < geometry.index!.count; t += 3) {
      const all = [0, 1, 2].map((k) => {
        const i = geometry.index!.getX(t + k);
        const p = new Vector3().fromBufferAttribute(at as BufferAttribute, i).add(position);
        return `${p.toArray().map((v) => v.toFixed(3))}:${tag.array[i]}`;
      });
      out.push(all.join(' '));
    }
  }
  return out.sort();
}

describe('gathering still meshes', () => {
  const [gray, red] = [new MeshBasicMaterial(), new MeshBasicMaterial()];

  test('keeps every triangle where it was, in fewer meshes', () => {
    const group = new Group();
    for (let i = 0; i < 40; i++) group.add(triangle(i % 4 ? gray : red, (i * 37) % 300, i % 7, (i * 91) % 300, i));
    const before = corners(group);
    gather(group, 150);
    expect(corners(group)).toEqual(before);
    expect(group.children.length).toBeLessThanOrEqual(8);
    for (const mesh of group.children as Mesh[]) {
      expect(mesh.parent).toBe(group);
      const { boundingSphere } = mesh.geometry;
      expect(boundingSphere!.radius).toBeLessThan(150);
    }
  });

  test('leaves alone what moves, is turned, or is unlike the others', () => {
    const group = new Group();
    const turned = triangle(gray, 5, 0, 5, 1);
    turned.rotation.y = 1;
    const shady = triangle(gray, 6, 0, 5, 2);
    shady.castShadow = true;
    const many = new InstancedMesh(new BoxGeometry(), gray, 3);
    const parent = new Group().add(triangle(gray, 7, 0, 5, 3));
    const plain = triangle(gray, 8, 0, 5, 4);
    group.add(turned, shady, many, parent, plain);
    gather(group, 150);
    expect(group.children).toEqual([turned, shady, many, parent, plain]);
  });

  test('counts on when there are more corners than 16 bits hold', () => {
    const group = new Group();
    const big = (number: number) => {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(40_000 * 3).map((_, i) => (i % 3 ? 0 : number)), 3));
      geometry.setIndex(new BufferAttribute(new Uint16Array([39_999, 0, 1]), 1));
      return new Mesh(geometry, gray);
    };
    group.add(big(1), big(2));
    gather(group, 150);
    const [one] = group.children as [Mesh];
    expect(group.children.length).toBe(1);
    expect([...one.geometry.index!.array]).toEqual([39_999, 0, 1, 79_999, 40_000, 40_001]);
    expect(one.geometry.getAttribute('position').getX(79_999)).toBe(2);
  });
});
