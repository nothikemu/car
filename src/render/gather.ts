import { BufferAttribute, BufferGeometry, Mesh, type Group, type Material, type TypedArray } from 'three/webgpu';

/** One mesh that stands still, neither turned nor scaled, with nothing of its own but its shape. */
const isPlain = (object: unknown): object is Mesh<BufferGeometry, Material> => {
  if (!(object instanceof Mesh) || object.constructor !== Mesh || object.children.length > 0 || Array.isArray(object.material)) return false;
  const { rotation: r, scale: s, geometry } = object;
  return r.x === 0 && r.y === 0 && r.z === 0 && s.x === 1 && s.y === 1 && s.z === 1 && geometry.index !== null && geometry.constructor === BufferGeometry;
};

/**
 * Joins the meshes of a group that share a material and lie in the same square of the map. Each one costs the processor as
 * much as any other in every picture, however small it is, while the graphics card hardly notices a few more triangles.
 * `square` is the size of the squares in meters.
 */
export function gather(group: Group, square: number): void {
  const piles = new Map<string, Mesh<BufferGeometry, Material>[]>();
  for (const child of group.children) {
    if (!isPlain(child)) continue;
    const { geometry, material, position, renderOrder, castShadow, receiveShadow, layers } = child;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const { x, z } = geometry.boundingSphere!.center;
    const shape = Object.entries(geometry.attributes).map(([name, { itemSize, array, normalized }]) => name + itemSize + array.constructor.name + normalized).sort();
    const key = [material.id, renderOrder, castShadow, receiveShadow, layers.mask, Math.floor((position.x + x) / square), Math.floor((position.z + z) / square), ...shape].join('/');
    const pile = piles.get(key);
    if (pile) pile.push(child);
    else piles.set(key, [child]);
  }
  const gone = new Set<unknown>();
  const made: Mesh[] = [];
  for (const pile of piles.values()) {
    if (pile.length < 2) continue;
    made.push(joined(pile));
    for (const mesh of pile) {
      gone.add(mesh);
      mesh.parent = null;
    }
  }
  group.children = group.children.filter((child) => !gone.has(child));
  if (made.length) group.add(...made);
}

function joined(pile: readonly Mesh<BufferGeometry, Material>[]): Mesh {
  const [first] = pile as [Mesh<BufferGeometry, Material>];
  const { position: origin } = first;
  const count = pile.reduce((sum, { geometry }) => sum + geometry.getAttribute('position').count, 0);
  const geometry = new BufferGeometry();
  for (const [name, { itemSize, array, normalized }] of Object.entries(first.geometry.attributes)) {
    const all = new (array.constructor as new (length: number) => TypedArray)(count * itemSize);
    let at = 0;
    for (const { geometry: part, position: p } of pile) {
      const from = part.getAttribute(name).array as TypedArray;
      all.set(from, at);
      if (name === 'position') {
        for (let i = at; i < at + from.length; i += 3) {
          all[i]! += p.x - origin.x;
          all[i + 1]! += p.y - origin.y;
          all[i + 2]! += p.z - origin.z;
        }
      }
      at += from.length;
    }
    geometry.setAttribute(name, new BufferAttribute(all, itemSize, normalized));
  }
  const corners = new (count > 65535 ? Uint32Array : Uint16Array)(pile.reduce((sum, { geometry: part }) => sum + part.index!.count, 0));
  let [at, before] = [0, 0];
  for (const { geometry: part } of pile) {
    const from = part.index!.array;
    for (let i = 0; i < from.length; i++) corners[at++] = from[i]! + before;
    before += part.getAttribute('position').count;
  }
  geometry.setIndex(new BufferAttribute(corners, 1));
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, first.material);
  mesh.position.copy(origin);
  mesh.renderOrder = first.renderOrder;
  mesh.castShadow = first.castShadow;
  mesh.receiveShadow = first.receiveShadow;
  mesh.layers.mask = first.layers.mask;
  return mesh;
}
