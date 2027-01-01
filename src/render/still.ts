import { InstancedMesh, Matrix4, Mesh, NodeMaterial, NodeMaterialObserver, RenderObjectRefreshType, type NodeBuilder, type Object3D } from 'three/webgpu';

/**
 * Before it draws an object, three.js compares everything about it with what the graphics card already has. For a material
 * with nodes of its own it does so in every picture, for every object. Most of the island never changes, so for what is
 * marked here only the numbers that all share are brought up to date, once for each picture, and everything else when it has
 * moved, when `stir` was called, or when its turn comes.
 */
const { NONE, SHARED, FULL } = RenderObjectRefreshType;

/** Pictures until everything still has had its turn. */
const ROUND = 90;

/** One object in one kind of picture. */
interface Thing {
  object: Object3D;
  getIndex(): unknown;
  getVertexBuffers(): unknown[];
  _geometries: { attributes: { disposeVersion: number; has(buffer: unknown): boolean } };
}
interface Frame {
  /** Counts pictures, and the frames of the browser, in which there can be several. */
  renderId: number;
  frameId: number;
}
/** What the observer has, beyond what its types tell. */
interface Inner {
  needsRefresh(thing: Thing, frame: Frame): RenderObjectRefreshType;
}
const Observer = NodeMaterialObserver as unknown as new (builder: NodeBuilder) => NodeMaterialObserver & Inner;

interface Seen {
  era: number;
  turn: number;
  copies: number;
  disposed: number;
  readonly matrix: Matrix4;
}

let era = 0;

/** Call after something was replaced that still things are drawn with, such as a texture or the size of the picture. */
export function stir(): void {
  era++;
}

/** Marks meshes as standing still, with everything below them. */
export function still<T extends Object3D>(object: T): T {
  object.traverse((part) => void (part instanceof Mesh && (part.static = true)));
  return object;
}

/** Whether a buffer of this thing is gone, because something else that used it too was thrown away. */
function lost(thing: Thing, last: Seen): boolean {
  const { attributes } = thing._geometries;
  if (last.disposed === attributes.disposeVersion) return false;
  last.disposed = attributes.disposeVersion;
  const index = thing.getIndex();
  return (index !== null && !attributes.has(index)) || thing.getVertexBuffers().some((buffer) => !attributes.has(buffer));
}

export class Watcher extends Observer {
  private readonly seen = new WeakMap<object, Seen>();
  /** The picture for which shared numbers were last brought up to date. */
  private picture = -1;

  override needsRefresh(thing: Thing, frame: Frame): RenderObjectRefreshType {
    const { object } = thing;
    if (object.static !== true) return super.needsRefresh(thing, frame);
    const picture = frame.renderId;
    const copies = object instanceof InstancedMesh ? object.instanceMatrix.version : 0;
    const turn = Math.floor((frame.frameId + object.id) / ROUND);
    const last = this.seen.get(thing);
    if (last && last.era === era && last.turn === turn && last.copies === copies && last.matrix.equals(object.matrixWorld) && !lost(thing, last)) {
      if (this.picture === picture) return NONE;
      this.picture = picture;
      return SHARED;
    }
    const now = { era, turn, copies, disposed: thing._geometries.attributes.disposeVersion };
    if (last) {
      Object.assign(last, now);
      last.matrix.copy(object.matrixWorld);
    } else this.seen.set(thing, { ...now, matrix: object.matrixWorld.clone() });
    this.picture = picture;
    return FULL;
  }
}

NodeMaterial.prototype.setupObserver = (builder: NodeBuilder) => new Watcher(builder);
