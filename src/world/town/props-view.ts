import { Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import { still } from '../../render/still';
import { uniform } from '../../render/uniforms';
import type { NightLights } from '../../render/night';
import type { Breakables, Place, Prop } from '../breakables';
import { createClothMaterial } from '../fair/cloth';
import type { Lamp } from '../island/lamps';
import { PIECES, type PieceName } from './furniture';
import type { Placed } from './quay';

const UP = new Vector3(0, 1, 0);
const ONE = new Vector3(1, 1, 1);

/** Draws everything that can be knocked over, and moves it in the picture when that happens. */
export class PropsView {
  readonly group = new Group();
  private readonly time = uniform(0);
  /** What a thing consists of in the picture: meshes with many copies, and which copy of each. `base` is where it stands. */
  private readonly parts = new Map<Prop, { mesh: InstancedMesh; index: number; base: Matrix4; glass: boolean }[]>();
  private readonly lamps = new Map<Prop, Lamp>();

  constructor(
    private readonly things: Breakables,
    private readonly night: NightLights,
  ) {
    this.group.name = 'props';
  }

  /** Sets furniture out. */
  furnish(placed: readonly Placed[]): void {
    const material = createClothMaterial(this.time, this.night);
    const kinds = new Map<PieceName, Placed[]>();
    for (const one of placed) kinds.set(one.name, [...(kinds.get(one.name) ?? []), one]);
    for (const [name, all] of kinds) {
      const { x: ox, z: oz } = all[0]!;
      const mesh = still(new InstancedMesh(PIECES[name].shape(), material, all.length));
      mesh.position.set(ox, 0, oz);
      const [matrix, turn] = [new Matrix4(), new Quaternion()];
      all.forEach((one, i) => {
        mesh.setMatrixAt(i, matrix.compose(new Vector3(one.x - ox, one.y, one.z - oz), turn.setFromAxisAngle(UP, one.heading), ONE));
        this.bind(this.things.add(one), mesh, i);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      // They may land anywhere.
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
  }

  /** Ties a thing to one copy of a mesh, which moves with it from now on. Glass breaks instead. */
  bind(prop: Prop, mesh: InstancedMesh, index: number, glass = false): void {
    const base = new Matrix4();
    mesh.getMatrixAt(index, base);
    const parts = this.parts.get(prop);
    if (parts) parts.push({ mesh, index, base, glass });
    else this.parts.set(prop, [{ mesh, index, base, glass }]);
  }

  /** Ties a light to what it hangs on. */
  light(prop: Prop, lamp: Lamp): void {
    this.lamps.set(prop, lamp);
  }

  update(dt: number, eye: { x: number; z: number }): void {
    this.time.value = (this.time.value + dt) % 3600;
    const { changed } = this.things;
    for (const prop of changed) {
      const place = this.things.where(prop);
      for (const { mesh, index, base, glass } of this.parts.get(prop) ?? []) {
        mesh.setMatrixAt(index, !place ? base : glass ? GONE : carried(prop, place, mesh).multiply(base));
        mesh.instanceMatrix.needsUpdate = true;
      }
      const lamp = this.lamps.get(prop);
      if (lamp) lamp.out = place !== null;
    }
    changed.clear();
    // Chairs are nothing to see from across the island.
    for (const mesh of this.group.children) mesh.visible = Math.hypot(mesh.position.x - eye.x, mesh.position.z - eye.z) < 900;
  }
}

/** Too small to see. */
const GONE = new Matrix4().makeScale(0, 0, 0);
const [now, before, turn, at] = [new Matrix4(), new Matrix4(), new Quaternion(), new Vector3()];

/** How a thing has moved since it stood where it belongs, for a mesh with an origin of its own. */
function carried({ x, y, z, heading, size }: Prop, { position: p, orientation: q }: Place, { position: o }: InstancedMesh): Matrix4 {
  const half = Math.max(size[1], 0.08) / 2;
  now.compose(at.set(p.x - o.x, p.y - o.y, p.z - o.z), turn.set(q.x, q.y, q.z, q.w), ONE).multiply(before.makeTranslation(0, -half, 0));
  before.compose(at.set(x - o.x, y - o.y, z - o.z), turn.setFromAxisAngle(UP, heading), ONE).invert();
  return new Matrix4().multiplyMatrices(now, before);
}
