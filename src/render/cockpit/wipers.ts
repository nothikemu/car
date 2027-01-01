import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, Mesh, MeshStandardNodeMaterial, Vector3 } from 'three/webgpu';
import { CABIN_LAYER } from './light';
import { GLASS_HEIGHT, GLASS_WIDTH } from './glass';
import type { CockpitPart } from './model';
import { PIVOT_BELOW, WIPERS, type Wiper } from './wiper-motion';

/** Outline of a blade and of an arm, across and away from the glass, in meters. */
const BLADE = [[-0.0009, 0], [0.0009, 0], [0.0052, 0.0055], [0.0036, 0.0105], [-0.0036, 0.0105], [-0.0052, 0.0055]] as const;
const ARM = [[-0.0085, 0], [0.0085, 0], [0.006, 0.006], [-0.006, 0.006]] as const;
const BLADE_STEPS = 20;
const ARM_STEPS = 14;

/** The inside of the windshield as a surface to ask for points. */
class Pane {
  private readonly points: Vector3[][] = [];

  constructor({ position, uv }: CockpitPart) {
    const steps = (k: 0 | 1) => [...new Set(Array.from({ length: uv.length / 2 }, (_, i) => Math.round(uv[i * 2 + k]! * 2000)))].sort((a, b) => a - b);
    // Rounded numbers can differ by a step, so what is nearly the same counts as the same.
    const distinct = (all: number[]) => all.filter((v, i) => i === 0 || v - all[i - 1]! > 8);
    const [us, vs] = [distinct(steps(0)), distinct(steps(1))];
    const nearest = (all: number[], v: number) => all.reduce((best, a, i) => (Math.abs(a - v) < Math.abs(all[best]! - v) ? i : best), 0);
    for (let i = 0; i < uv.length / 2; i++) {
      const [a, b] = [nearest(us, uv[i * 2]! * 2000), nearest(vs, uv[i * 2 + 1]! * 2000)];
      (this.points[b] ??= [])[a] = new Vector3().fromArray(position, i * 3);
    }
  }

  /** The point at a place on the glass, in meters across from the middle and up from the lower edge. Goes on straight beyond the edges. */
  at(x: number, y: number, out: Vector3): Vector3 {
    const rows = this.points.length - 1;
    const columns = this.points[0]!.length - 1;
    const [u, v] = [(x / GLASS_WIDTH + 0.5) * columns, (y / GLASS_HEIGHT) * rows];
    const [i, j] = [Math.min(Math.max(Math.floor(u), 0), columns - 1), Math.min(Math.max(Math.floor(v), 0), rows - 1)];
    const [s, t] = [u - i, v - j];
    const [a, b, c, d] = [this.points[j]![i]!, this.points[j]![i + 1]!, this.points[j + 1]![i]!, this.points[j + 1]![i + 1]!];
    return out.set(0, 0, 0).addScaledVector(a, (1 - s) * (1 - t)).addScaledVector(b, s * (1 - t)).addScaledVector(c, (1 - s) * t).addScaledVector(d, s * t);
  }

  /** The way out of the glass there. */
  outward(x: number, y: number, out: Vector3): Vector3 {
    const [across, up, here] = [new Vector3(), new Vector3(), new Vector3()];
    this.at(x, y, here);
    this.at(x + 0.01, y, across).sub(here);
    this.at(x, y + 0.01, up).sub(here);
    return out.crossVectors(across, up).normalize();
  }
}

/** A rod along a line on the glass whose shape is made anew whenever it moves. */
class Rod {
  readonly mesh: Mesh;
  private readonly position: BufferAttribute;
  private readonly normal: BufferAttribute;

  constructor(
    private readonly outline: readonly (readonly [number, number])[],
    private readonly steps: number,
    material: MeshStandardNodeMaterial,
  ) {
    const n = outline.length;
    const geometry = new BufferGeometry();
    this.position = new BufferAttribute(new Float32Array((steps + 1) * n * 3), 3).setUsage(DynamicDrawUsage);
    this.normal = new BufferAttribute(new Float32Array((steps + 1) * n * 3), 3).setUsage(DynamicDrawUsage);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('normal', this.normal);
    const index: number[] = [];
    for (let i = 0; i < steps; i++) {
      for (let k = 0; k < n; k++) {
        const [a, b] = [i * n + k, i * n + ((k + 1) % n)];
        index.push(a, b, a + n, b, b + n, a + n);
      }
    }
    geometry.setIndex(index);
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(CABIN_LAYER);
  }

  /** `line` gives for a share of the length: a place on the glass, the distance from it, and the size there. */
  lay(pane: Pane, line: (t: number) => [x: number, y: number, off: number, size: number]): void {
    const { outline, steps } = this;
    const [here, next, away, along, side, point] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i <= steps; i++) {
      const [x, y, off, size] = line(i / steps);
      const [x1, y1] = line(i / steps + 0.02);
      pane.at(x, y, here);
      pane.outward(x, y, away);
      along.copy(pane.at(x1, y1, next)).sub(here).normalize();
      side.crossVectors(away, along).normalize();
      outline.forEach(([across, high], k) => {
        point.copy(here).addScaledVector(side, across * size).addScaledVector(away, off + high * size);
        this.position.setXYZ(i * outline.length + k, point.x, point.y, point.z);
        // Rounded: every corner faces away from the middle of the outline.
        point.set(0, 0, 0).addScaledVector(side, across).addScaledVector(away, high - 0.005).normalize();
        this.normal.setXYZ(i * outline.length + k, point.x, point.y, point.z);
      });
    }
    this.position.needsUpdate = this.normal.needsUpdate = true;
  }
}

/** Two wipers that bend to the glass as they sweep over it. */
export class Wipers {
  readonly root = new Group();
  private readonly pane: Pane;
  private readonly pairs: { wiper: Wiper; blade: Rod; arm: Rod }[];
  private shown = -1;

  constructor(windshield: CockpitPart) {
    this.pane = new Pane(windshield);
    const black = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.014, 0.014, 0.0145), roughness: 0.5 });
    this.pairs = WIPERS.map((wiper) => ({ wiper, blade: new Rod(BLADE, BLADE_STEPS, black), arm: new Rod(ARM, ARM_STEPS, black) }));
    for (const { blade, arm } of this.pairs) this.root.add(blade.mesh, arm.mesh);
    this.set(0);
  }

  /** Turns them that share of the way from rest to the far end. */
  set(share: number): void {
    if (share === this.shown) return;
    this.shown = share;
    for (const { wiper, blade, arm } of this.pairs) {
      const { x, inner, outer, rest, far } = wiper;
      const angle = rest + (far - rest) * share;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const at = (r: number): [number, number] => [x + r * c, r * s - PIVOT_BELOW];
      // Thinner toward both ends.
      blade.lay(this.pane, (t) => [...at(inner + (outer - inner) * t), 0.003, 0.62 + 0.45 * Math.sin(Math.PI * Math.min(Math.max(t, 0), 1)) ** 0.6]);
      const middle = (inner + outer) / 2 + 0.03;
      arm.lay(this.pane, (t) => [...at(-0.02 + (middle + 0.02) * t), 0.012 + 0.022 * Math.sin(Math.PI * Math.min(t, 1)) ** 0.7, 1.15 - 0.45 * t]);
    }
  }
}
