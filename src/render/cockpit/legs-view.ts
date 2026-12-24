import { Bone, BufferAttribute, DetachedBindMode, Group, Matrix4, Skeleton, SkinnedMesh, type BufferGeometry, type Material } from 'three/webgpu';
import { LEGS, placeLeg, SWING, trouserShares, type Feet, type LegBones } from './feet';
import { CABIN_LAYER, SHADE_LAYER } from './light';

/** One piece of a leg in the car's frame, as the cockpit model has it. */
export interface LegPart {
  geometry: BufferGeometry;
  material: Material;
}

type Side = 'right' | 'left';

/**
 * The driver's legs. The graphics card bends them. The light on them is worked out for where they rest, which is near
 * enough: a foot moves by a hand's width at most.
 */
export class LegsView {
  readonly root = new Group();
  private readonly legs: { side: Side; bones: Bone[] }[];

  constructor(parts: Record<Side, LegPart[]>) {
    this.legs = (['right', 'left'] as const).map((side) => {
      const bones = [new Bone(), new Bone(), new Bone()];
      placeLeg(LEGS[side], { across: 0, lift: 0 }, 0, matrices(bones));
      const skeleton = new Skeleton(bones, bones.map((bone) => bone.matrixWorld.clone().invert()));
      for (const { geometry, material } of parts[side]) {
        weigh(geometry, side, /denim|jacket_thread/.test(material.name));
        const mesh = new SkinnedMesh(geometry, material);
        mesh.name = `leg ${side} ${material.name}`;
        mesh.bindMode = DetachedBindMode;
        mesh.bind(skeleton, new Matrix4());
        mesh.layers.set(CABIN_LAYER);
        if (!/thread/.test(material.name)) {
          mesh.layers.enable(SHADE_LAYER);
          mesh.castShadow = true;
        }
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.renderOrder = -1;
        this.root.add(mesh);
      }
      return { side, bones };
    });
  }

  update(feet: Feet): void {
    const { throttle, brake, clutch } = feet.pedals;
    for (const { side, bones } of this.legs) {
      const swing = side === 'left' ? SWING.clutch * clutch : SWING.throttle * throttle + SWING.brake * brake;
      placeLeg(LEGS[side], feet[side], swing, matrices(bones));
    }
  }
}

function matrices(bones: Bone[]): LegBones {
  const [thigh, shin, foot] = bones as [Bone, Bone, Bone];
  return [thigh.matrixWorld, shin.matrixWorld, foot.matrixWorld];
}

/** Ties each point to the bones: a shoe to the foot alone, trousers to all three. */
function weigh(geometry: BufferGeometry, side: Side, trousers: boolean): void {
  const position = geometry.getAttribute('position');
  const { count } = position;
  const [joint, share] = [new Uint16Array(count * 4), new Float32Array(count * 4)];
  for (let i = 0; i < count; i++) {
    joint.set([0, 1, 2], i * 4);
    share.set(trousers ? trouserShares(LEGS[side], position.getZ(i)) : [0, 0, 1], i * 4);
  }
  geometry.setAttribute('skinIndex', new BufferAttribute(joint, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(share, 4));
}
