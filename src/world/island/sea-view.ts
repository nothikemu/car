import { BufferAttribute, BufferGeometry, Mesh, MeshStandardNodeMaterial, type Node, type Texture } from 'three/webgpu';
import { exp, float, max, mix, normalize, positionGeometry, positionWorld, smoothstep, texture, textureLevel, transformNormalToView, vec2, vec3 } from 'three/tsl';
import { uniform } from '../../render/uniforms';
import { eyePlace, mapUv, type LandTextures } from '../../render/materials/land';
import { groundPosition } from '../../render/materials/surface';
import type { NightLights } from '../../render/night';

const FIRST_RING = 2.5;
const RING_GROWTH = 1.16;
const RADIUS = 16000;
const SPOKES = 120;

/** Trains of waves: how long they are in meters, where they head, how fast, and how steep. */
const TRAINS = [
  { size: 60, x: 0.021, y: 0.011, steep: 0.55 },
  { size: 24, x: 0.034, y: -0.022, steep: 0.6 },
  { size: 7.5, x: -0.052, y: 0.061, steep: 0.65 },
  { size: 2.4, x: 0.13, y: 0.092, steep: 0.5 },
] as const;

/** The sea around the island. Stays centered under the camera, as its pattern comes from the map. */
export class SeaView {
  readonly mesh: Mesh;
  private readonly time = uniform(0);
  /** Height of the waves, 1 being a breezy day. */
  readonly rough = uniform(1);

  constructor(waves: Texture, maps: LandTextures, night: NightLights) {
    this.mesh = new Mesh(rings(), this.createMaterial(waves, maps, night));
    this.mesh.name = 'sea';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    // After the land, which shows through where it is shallow.
    this.mesh.renderOrder = 3;
  }

  update(x: number, z: number, dt: number): void {
    this.mesh.position.set(x, 0, z);
    this.time.value += dt;
  }

  private createMaterial(waves: Texture, maps: LandTextures, night: NightLights): MeshStandardNodeMaterial {
    const { time, rough } = this;
    const material = new MeshStandardNodeMaterial({ transparent: true });
    material.name = 'sea';
    const place = (train: (typeof TRAINS)[number]) => groundPosition.div(train.size).add(vec2(train.x, train.y).mul(time)) as unknown as Node<'vec2'>;

    const swell = textureLevel(waves, place(TRAINS[0]), float(0)).b.sub(0.42).mul(0.85).add(textureLevel(waves, place(TRAINS[1]), float(1)).b.sub(0.42).mul(0.32));
    const near = smoothstep(420, 60, positionGeometry.xz.length());
    material.positionNode = positionGeometry.add(vec3(0, swell.mul(near).mul(rough), 0));

    const away = positionWorld.sub(eyePlace).length();
    const inside = mapUv(maps);
    const onMap = smoothstep(0.5, 0.485, inside.sub(0.5).abs().x.max(inside.sub(0.5).abs().y));
    const deep = mix(float(25), texture(maps.lean, inside).b.mul(25), onMap).toVar();

    let slope: Node<'vec2'> = vec2(0) as unknown as Node<'vec2'>;
    for (const train of TRAINS) slope = slope.add(texture(waves, place(train)).rg.mul(2).sub(1).mul(train.steep)) as unknown as Node<'vec2'>;
    // Calmer in the shallows. From far away single waves melt into a dull shine.
    const calm = smoothstep(0, 5, deep).mul(0.6).add(0.4).mul(mix(1, 0.45, smoothstep(300, 5000, away))).mul(rough.min(1.5));
    material.normalNode = transformNormalToView(normalize(vec3(slope.x.mul(calm), 1, slope.y.negate().mul(calm))));
    material.roughnessNode = mix(float(0.075), float(0.3), smoothstep(60, 4000, away));

    // Red light is lost first, so sand under a few meters of water turns turquoise and then deep blue.
    const through = exp(vec3(0.5, 0.115, 0.095).mul(deep).negate());
    const floor = vec3(0.4, 0.34, 0.24).mul(through).mul(0.75);
    const body = mix(vec3(0.004, 0.022, 0.034), floor, exp(deep.mul(-0.16)));
    const crest = texture(waves, place(TRAINS[1])).b.add(texture(waves, place(TRAINS[2])).b.mul(0.55));

    // Foam: lines that run up the beach, and here and there a crest that breaks.
    const lace = texture(maps.noise, groundPosition.div(6).add(vec2(0.012, -0.017).mul(time))).g.mul(0.65).add(texture(maps.noise, groundPosition.div(1.6)).g.mul(0.35));
    const surge = deep.sub(texture(maps.noise, groundPosition.div(30)).r.mul(0.9)).add(time.mul(0.35).add(texture(maps.noise, groundPosition.div(96)).r.mul(9)).sin().mul(0.32));
    const line = smoothstep(0.62, 0.1, surge).mul(smoothstep(0.42, 0.62, lace.add(smoothstep(0.45, 0, surge).mul(0.25))));
    // White horses, more of them the harder it blows.
    const caps = smoothstep(1.06, 1.22, crest.add(rough.sub(1).mul(0.34))).mul(smoothstep(0.42, 0.6, lace)).mul(smoothstep(3, 14, deep)).mul(0.55).mul(smoothstep(1500, 300, away));
    const foam = max(line, caps).clamp(0, 1);
    const seen = mix(body, vec3(0.72, 0.75, 0.75), foam).toVar();
    material.colorNode = seen;
    material.emissiveNode = night.shine(seen as unknown as Node<'vec3'>, { gloss: 1, toCar: 0.02 });
    material.opacityNode = max(smoothstep(0.02, 1.1, deep), foam.mul(0.9));
    return material;
  }
}

function rings(): BufferGeometry {
  const radii = [0];
  for (let r = FIRST_RING; r < RADIUS; r *= RING_GROWTH) radii.push(r);
  radii.push(RADIUS);
  const positions = new Float32Array(radii.length * SPOKES * 3);
  const normals = new Float32Array(positions.length);
  const index: number[] = [];
  radii.forEach((r, ring) => {
    for (let k = 0; k < SPOKES; k++) {
      const angle = ((k + (ring % 2) / 2) / SPOKES) * 2 * Math.PI;
      const v = ring * SPOKES + k;
      positions.set([Math.cos(angle) * r, 0, Math.sin(angle) * r], v * 3);
      normals[v * 3 + 1] = 1;
      if (ring > 0) {
        const next = ring * SPOKES + ((k + 1) % SPOKES);
        index.push(v - SPOKES, next, v, v - SPOKES, next - SPOKES, next);
      }
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}
