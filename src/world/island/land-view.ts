import { BufferAttribute, BufferGeometry, Group, Mesh, Sphere, Vector3, type Material } from 'three/webgpu';
import type { Vec3 } from '../../core/math';
import { still } from '../../render/still';
import type { Land } from './land';
import { buildTile, chooseTiles, LEVELS, rangeOf, sizeOf, tileIndex, type Wanted } from './tiles';

/** Patches kept after they were last seen, in case the car turns around. */
const SPARE = 60;

interface Patch {
  mesh: Mesh;
  seen: number;
}

const keyOf = ({ level, x, z }: Wanted) => `${level}/${x}/${z}`;

/** Draws the land around the camera, in patches that are made while driving. */
export class LandView {
  readonly group = new Group();
  private readonly patches = new Map<string, Patch>();
  private readonly index = new BufferAttribute(tileIndex(), 1);
  /** Lowest and highest point of every patch there can be, by level. */
  private readonly bounds: { across: number; low: Float32Array; high: Float32Array }[] = [];
  private readonly half: number;
  private frame = 0;

  constructor(
    private readonly land: Land,
    private readonly material: Material,
  ) {
    this.group.name = 'land';
    this.half = (land.data.land.n * land.data.land.cell) / 2;
    this.measure();
  }

  private measure(): void {
    const { n, cell, heights } = this.land.data.land;
    const step = sizeOf(0) / cell;
    let across = n / step;
    let [low, high] = [new Float32Array(across * across).fill(Infinity), new Float32Array(across * across).fill(-Infinity)];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = Math.floor(j / step) * across + Math.floor(i / step);
        const h = heights[j * n + i]!;
        if (h < low[k]!) low[k] = h;
        if (h > high[k]!) high[k] = h;
      }
    }
    this.bounds.push({ across, low, high });
    for (let level = 1; level < LEVELS; level++) {
      const [below, lowBelow, highBelow] = [across, low, high];
      across /= 2;
      [low, high] = [new Float32Array(across * across), new Float32Array(across * across)];
      for (let k = 0; k < across * across; k++) {
        const at = Math.floor(k / across) * 2 * below + (k % across) * 2;
        const parts = [at, at + 1, at + below, at + below + 1];
        low[k] = Math.min(...parts.map((p) => lowBelow[p]!));
        high[k] = Math.max(...parts.map((p) => highBelow[p]!));
      }
      this.bounds.push({ across, low, high });
    }
  }

  private readonly heightsOf = (level: number, x: number, z: number): readonly [number, number] => {
    const { across, low, high } = this.bounds[level]!;
    const k = Math.floor((z + this.half) / sizeOf(level)) * across + Math.floor((x + this.half) / sizeOf(level));
    return [low[k]! - 3, high[k]! + 3];
  };

  /**
   * Shows the right patches for a camera, and makes missing ones for up to `budget` milliseconds. Returns how many were
   * missing. Making them can bring up finer ones that are missing in turn.
   */
  update(camera: Vec3, budget: number): number {
    this.frame++;
    const missing: Wanted[] = [];
    const wanted = chooseTiles(camera, this.half, this.heightsOf, (tile) => this.patches.has(keyOf(tile)), missing);
    for (const tile of wanted) if (!this.patches.has(keyOf(tile))) missing.unshift(tile);

    for (const { mesh } of this.patches.values()) mesh.visible = false;
    for (const tile of wanted) {
      const patch = this.patches.get(keyOf(tile));
      if (!patch) continue;
      patch.mesh.visible = true;
      patch.seen = this.frame;
    }

    const started = performance.now();
    let made = 0;
    // The nearest matter most.
    missing.sort((a, b) => b.level - a.level || this.away(a, camera) - this.away(b, camera));
    for (const tile of missing) {
      if (made > 0 && performance.now() - started > budget) break;
      this.make(tile);
      made++;
    }
    if (made > 0) this.forget();
    return missing.length;
  }

  private away({ level, x, z }: Wanted, camera: Vec3): number {
    const half = sizeOf(level) / 2;
    return Math.hypot(x + half - camera.x, z + half - camera.z);
  }

  private make(wanted: Wanted): void {
    const tile = buildTile(this.land, wanted.level, wanted.x, wanted.z);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(tile.positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(tile.normals, 4, true));
    // How far each point moves toward the next level's shape, and where that shape takes over.
    const range = rangeOf(tile.level);
    const morph = new Float32Array(tile.coarse.length * 2);
    tile.coarse.forEach((off, v) => morph.set([off, range], v * 2));
    geometry.setAttribute('coarse', new BufferAttribute(morph, 2));
    geometry.setIndex(this.index);
    const middle = new Vector3(tile.size / 2, (tile.low + tile.high) / 2, tile.size / 2);
    geometry.boundingSphere = new Sphere(middle, Math.hypot(tile.size / 2, tile.size / 2, (tile.high - tile.low) / 2) + 1);
    const mesh = still(new Mesh(geometry, this.material));
    mesh.position.set(tile.x, 0, tile.z);
    mesh.receiveShadow = true;
    mesh.castShadow = tile.level === 0;
    mesh.visible = false;
    // Hidden behind most other things, so it goes after them.
    mesh.renderOrder = 1;
    this.group.add(mesh);
    mesh.updateMatrixWorld();
    this.patches.set(keyOf(wanted), { mesh, seen: this.frame });
  }

  /** Lets go of patches that were not seen for longest. */
  private forget(): void {
    const old = [...this.patches.entries()].filter(([, { seen }]) => seen < this.frame - 1);
    if (old.length <= SPARE) return;
    old.sort((a, b) => a[1].seen - b[1].seen);
    for (const [key, { mesh }] of old.slice(0, old.length - SPARE)) {
      this.group.remove(mesh);
      // All patches share their corners' order, which has to stay.
      mesh.geometry.setIndex(null);
      mesh.geometry.dispose();
      this.patches.delete(key);
    }
  }
}
