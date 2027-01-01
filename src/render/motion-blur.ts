import { Matrix4, type Node, type PerspectiveCamera, type TextureNode } from 'three/webgpu';
import { Fn, If, Loop, clamp, float, getScreenPosition, getViewPosition, int, interleavedGradientNoise, mix, screenCoordinate, screenUV, smoothstep, vec2, vec3, vec4 } from 'three/tsl';
import { uniform } from './uniforms';

type Vec2Node = Node<'vec2'>;
type Vec4Node = Node<'vec4'>;

/** Seconds that the shutter is open for each picture. */
export const SHUTTER = 1 / 85;
/** The longest smear, as a share of the picture's width, and how many looks it is made of. */
const LONGEST = 0.035;
const LOOKS = 9;
/**
 * What things leave in the picture's fourth channel. The cabin moves along with the eyes and never smears. Other cars do not
 * either, because only the camera's own movement is known here. Everything else leaves 1.
 */
export const MOVES = 0.5;

/** Smears the world as it rushes past the camera. Works out how each point moved from how far away it is. */
export class MotionBlur {
  /** Switched on by the player. */
  wanted = true;
  private readonly share = uniform(0);
  private readonly unproject = uniform(new Matrix4());
  /** From what the camera sees now to where it was seen in the picture before. */
  private readonly back = uniform(new Matrix4());
  private readonly project = uniform(new Matrix4());
  private readonly last = new Matrix4();
  private readonly place = new Matrix4();
  private known = false;

  /** Forgets the picture before, after a cut. */
  cut(): void {
    this.known = false;
  }

  /** Call right before drawing, `dt` seconds after the picture before. `shiftX` and `shiftZ` are how far the origin hopped since then. */
  update(camera: PerspectiveCamera, dt: number, shiftX: number, shiftZ: number): void {
    camera.updateMatrixWorld();
    const { last, place } = this;
    place.copy(camera.matrixWorld);
    // The same place, as it was called before the origin hopped.
    place.elements[12]! += shiftX;
    place.elements[14]! += shiftZ;
    const moved = Math.hypot(place.elements[12]! - last.elements[12]!, place.elements[13]! - last.elements[13]!, place.elements[14]! - last.elements[14]!);
    const smooth = this.wanted && this.known && dt > 0 && moved < 7;
    this.share.value = smooth ? Math.min(SHUTTER / dt, 1) : 0;
    this.unproject.value.copy(camera.projectionMatrixInverse);
    this.project.value.copy(camera.projectionMatrix);
    this.back.value.copy(last).invert().multiply(place);
    last.copy(camera.matrixWorld);
    this.known = true;
  }

  apply(picture: TextureNode, depth: TextureNode): Vec4Node {
    return Fn(() => {
      const own = picture.sample(screenUV) as unknown as Vec4Node;
      const out = own.toVar();
      const still = smoothstep(0.74, 0.99, own.a).oneMinus();
      If(this.share.greaterThan(0).and(still.lessThan(0.99)), () => {
        const here = getViewPosition(screenUV, depth.sample(screenUV).r as never, this.unproject as never) as unknown as Node<'vec3'>;
        const before = this.back.mul(vec4(here, 1)).xyz;
        const was = getScreenPosition(before as never, this.project as never) as unknown as Vec2Node;
        const went = screenUV.sub(was).mul(this.share).toVar();
        const long = went.length();
        went.mulAssign(clamp(float(LONGEST).div(long.max(1e-6)), 0, 1));
        const jitter = interleavedGradientNoise(screenCoordinate.xy).sub(0.5);
        const [sum, weight] = [vec3(0).toVar(), float(0).toVar()];
        Loop({ start: int(0), end: int(LOOKS), type: 'int', condition: '<' }, ({ i }: { i: Node<'int'> }) => {
          const t = float(i).add(0.5).add(jitter).div(LOOKS).sub(0.5);
          const at = clamp(screenUV.add(went.mul(t)), vec2(0.001), vec2(0.999));
          const look = picture.sample(at) as unknown as Vec4Node;
          // What does not smear must not leak into what does.
          const counts = smoothstep(0.74, 0.99, look.a).add(1e-4);
          sum.addAssign(look.rgb.min(vec3(60)).mul(counts));
          weight.addAssign(counts);
        });
        out.rgb.assign(mix(sum.div(weight), own.rgb, still));
      });
      return out;
    })() as unknown as Vec4Node;
  }
}
