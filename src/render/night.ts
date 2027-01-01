import { Color, Vector2, Vector3, Vector4, type Node, type Object3D } from 'three/webgpu';
import { Fn, If, Loop, abs, cameraPosition, clamp, cross, dot, exp, float, max, min, mix, normalWorld, positionWorld, pow, smoothstep, vec3 } from 'three/tsl';
import { uniform, uniformArray } from './uniforms';
import { LAMP_HEIGHT, LAMP_LIGHT, type Lamp } from '../world/island/lamps';
import type { WorldOrigin } from './world-origin';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/** Lamps that light the road at once, and how far from the car the last of them fade out, in meters. */
export const LAMPS = 10;
export const LAMPS_REACH = 420;

/** Warm street light and cool headlights. */
export const LAMP_COLOR = new Color().setRGB(1, 0.62, 0.3);
const BEAM_COLOR = new Color().setRGB(0.94, 0.97, 1);
/** Strength of the headlights' hot spot times distance squared: about two lamps' worth at 25 m. */
const BEAM = 1250;
/** Other cars whose headlights light up the road at the same time. */
export const STRANGERS = 4;
/** Brightness of a lamp's lens as a mirror shows it. */
const LENS = 26;

/**
 * Everything that lights the outside world after dark, as shader pieces the materials add to themselves: a row of
 * street lamps that moves along with the car, and the car's own headlights. By day they cost one comparison.
 */
export class NightLights {
  /** Share of the lamps that burn: 1 at night, 0 by day, and between while it gets dark. */
  readonly on = uniform(0);
  readonly headlights = uniform(1);
  /** What is left of the car's own two: left and right, 0 for a broken one. */
  readonly sides = new Vector2(1, 1);
  private readonly whole = uniform(1);
  /** Middle of the car's headlights, in its own frame. */
  readonly lampsAt = new Vector3(0, 0.64, -2.1);
  private readonly lamps = uniformArray<'vec4'>(Array.from({ length: LAMPS }, () => new Vector4(0, -1000, 0, 0)), 'vec4');
  private readonly beamFrom = uniform(new Vector3());
  private readonly ahead = uniform(new Vector3(0, 0, -1));
  private readonly right = uniform(new Vector3(1, 0, 0));
  /** Where the nearest other cars have their headlights, with their strength, and which way they shine. */
  private readonly beamsFrom = uniformArray<'vec4'>(Array.from({ length: STRANGERS }, () => new Vector4()), 'vec4');
  private readonly beamsAhead = uniformArray<'vec4'>(Array.from({ length: STRANGERS }, () => new Vector4(0, 0, -1, 0)), 'vec4');

  /** Call each frame with the lamps around the car. */
  update(lamps: readonly Lamp[], origin: WorldOrigin, car: Object3D, carX: number, carZ: number): void {
    const places = this.lamps.array as Vector4[];
    const away = (lamp: Lamp | undefined) => (lamp ? Math.hypot(lamp.x - carX, lamp.z - carZ) : LAMPS_REACH);
    // The farthest ones come and go. At that distance their light is small, and it eases in.
    const last = Math.min(away(lamps[LAMPS - 1]), LAMPS_REACH);
    for (let i = 0; i < LAMPS; i++) {
      const lamp = lamps[i];
      if (!lamp) {
        places[i]!.set(0, -1000, 0, 0);
        continue;
      }
      // Smaller lamps hang lower and shine less, so that the ground below is as bright.
      const share = Math.min(Math.max((last - away(lamp)) / (last * 0.18), 0), 1) * lamp.scale ** 2;
      places[i]!.set(lamp.x - origin.x, lamp.y, lamp.z - origin.z, share);
    }
    const { elements } = car.matrixWorld;
    this.right.value.set(elements[0], elements[1], elements[2]);
    this.ahead.value.set(-elements[8], -elements[9], -elements[10]);
    // With one of them broken the light comes from the other's side.
    const { x: left, y: rightSide } = this.sides;
    this.whole.value = (left + rightSide) / 2;
    this.beamFrom.value.copy(this.lampsAt).setX(this.lampsAt.x + (rightSide - left) * 0.6).applyMatrix4(car.matrixWorld);
  }

  /** Sets the headlights of other cars, the ones that matter most first. Places are in the renderer's coordinates. */
  setStrangers(cars: readonly { at: Vector3; ahead: Vector3; strength: number }[]): void {
    const [from, ahead] = [this.beamsFrom.array as Vector4[], this.beamsAhead.array as Vector4[]];
    for (let i = 0; i < STRANGERS; i++) {
      const car = cars[i];
      if (!car) {
        from[i]!.w = 0;
        continue;
      }
      from[i]!.set(car.at.x, car.at.y, car.at.z, car.strength);
      ahead[i]!.set(car.ahead.x, car.ahead.y, car.ahead.z, 0);
    }
  }

  /**
   * Street light leaving a surface toward the eye. `gloss` adds the long bright patch that a lamp ahead leaves on a
   * road: tiny facets of the stones, all tipped the right way, seen at a low angle.
   */
  private lampLight(albedo: Vec3Node, normal: Vec3Node, gloss: number, smooth: FloatNode): Vec3Node {
    return Fn(() => {
      const sum = vec3(0).toVar();
      const view = cameraPosition.sub(positionWorld).normalize().toConst();
      Loop(LAMPS, ({ i }: { i: Node<'int'> }) => {
        const lamp = this.lamps.element(i) as unknown as Node<'vec4'>;
        const to = lamp.xyz.sub(positionWorld).toConst();
        const near = dot(to, to).toConst();
        const toward = to.div(near.sqrt()).toConst();
        const cosine = toward.y;
        const cut = smoothstep(0.17, 0.37, cosine);
        const strength = cosine.mul(cosine).oneMinus().mul(1.5).add(1).mul(cut).mul(LAMP_HEIGHT * LAMP_HEIGHT).div(near).mul(lamp.w);
        const facing = max(dot(normal, toward), 0);
        const half = toward.add(view).normalize();
        const alike = max(dot(normal, half), 0);
        // Trowbridge-Reitz facets at a roughness of about 0.62 on dry ground, seen and lit at low angles. Water fills the
        // gaps between the stones, and the lamps become long streaks.
        const a2 = mix(float(0.148), float(0.0045), smooth);
        const d = alike.mul(alike).mul(a2.sub(1)).add(1);
        const facets = a2.div(Math.PI).div(d.mul(d));
        const fresnel = pow(max(dot(view, half), 0).oneMinus(), 5).mul(0.96).add(0.04);
        const sheen = facets.mul(fresnel).div(max(dot(normal, view).mul(facing).mul(4), 0.05)).mul(gloss);
        sum.addAssign(albedo.div(Math.PI).add(sheen).mul(facing).mul(strength));
      });
      return sum.mul(vec3(LAMP_COLOR.r, LAMP_COLOR.g, LAMP_COLOR.b)).mul(LAMP_LIGHT);
    })() as unknown as Vec3Node;
  }

  /** Light from the headlights on a surface that faces them: a hot spot below a sharp edge that kicks up to the right. */
  private beam(): Vec3Node {
    return this.beamOf(this.beamFrom as unknown as Vec3Node, this.ahead as unknown as Vec3Node, this.right as unknown as Vec3Node).mul(this.headlights).mul(this.whole) as unknown as Vec3Node;
  }

  private beamOf(source: Vec3Node, ahead: Vec3Node, right: Vec3Node): Vec3Node {
    return Fn(() => {
      const from = positionWorld.sub(source).toConst();
      const distance = max(dot(from, ahead), 0.5).toConst();
      const aside = dot(from, right).div(distance).toConst();
      const rise = dot(from, cross(right, ahead)).div(distance).toConst();
      const edge = clamp(aside.mul(0.16), 0, 0.034).sub(0.0105).toConst();
      const below = edge.sub(rise).toConst();
      const spot = exp(pow(aside.div(0.17), 2).negate()).mul(exp(pow(below.div(0.034), 2).negate()));
      const spread = exp(pow(aside.div(0.6), 2).negate()).mul(exp(max(below, 0).div(-0.11))).mul(0.17);
      const shape = spot.add(spread).mul(smoothstep(-0.004, 0.0045, below)).add(exp(abs(rise).mul(-9)).mul(exp(pow(aside.div(0.5), 2).negate())).mul(0.0035));
      const forward = smoothstep(0.4, 2.5, dot(from, ahead));
      return vec3(BEAM_COLOR.r, BEAM_COLOR.g, BEAM_COLOR.b).mul(shape).mul(forward).mul(BEAM).div(max(dot(from, from), 16));
    })() as unknown as Vec3Node;
  }

  /** What the headlights of other cars leave on a surface. */
  private strangers(albedo: Vec3Node, normal: Vec3Node): Vec3Node {
    return Fn(() => {
      const sum = vec3(0).toVar();
      Loop(STRANGERS, ({ i }: { i: Node<'int'> }) => {
        const source = this.beamsFrom.element(i) as unknown as Node<'vec4'>;
        If(source.w.greaterThan(0.01), () => {
          const ahead = (this.beamsAhead.element(i) as unknown as Node<'vec4'>).xyz.toConst();
          const right = cross(ahead, vec3(0, 1, 0)).normalize().toConst();
          const facing = max(dot(normal, source.xyz.sub(positionWorld).normalize()), 0);
          sum.addAssign(this.beamOf(source.xyz as unknown as Vec3Node, ahead as unknown as Vec3Node, right as unknown as Vec3Node).mul(facing.add(0.06)).mul(source.w));
        });
      });
      return sum.mul(albedo).div(Math.PI);
    })() as unknown as Vec3Node;
  }

  /**
   * What a surface adds to the picture at night. `toCar` is the share of headlight it sends straight back whatever
   * way it faces: rough stone some, paint with glass beads a lot, a reflector nearly all. `smooth` is 1 under water.
   */
  shine(albedo: Vec3Node, { gloss = 0, toCar = 0.28, normal = normalWorld as Vec3Node, smooth = float(0) as unknown as FloatNode }: { gloss?: number; toCar?: number | FloatNode; normal?: Vec3Node; smooth?: FloatNode } = {}): Vec3Node {
    return Fn(() => {
      const out = vec3(0).toVar();
      If(this.on.greaterThan(0.004), () => {
        const facing = max(dot(normal, this.beamFrom.sub(positionWorld).normalize()), 0);
        // A wet road throws the car's own light onward, away from the driver.
        const back = this.beam().mul(albedo).div(Math.PI).mul(facing.add(toCar)).mul(smooth.mul(0.45).oneMinus());
        out.assign(this.lampLight(albedo, normal, gloss, smooth).add(back).add(this.strangers(albedo, normal)).mul(this.on));
      });
      return out;
    })() as unknown as Vec3Node;
  }

  /** Lamps mirrored in lacquer: small warm glints that run along the hood as the car passes below. */
  glints(normal: Vec3Node): Vec3Node {
    return Fn(() => {
      const out = vec3(0).toVar();
      If(this.on.greaterThan(0.004), () => {
        const view = positionWorld.sub(cameraPosition).normalize().toConst();
        const ray = view.reflect(normal).normalize().toConst();
        const fresnel = pow(max(dot(view.negate(), normal), 0).oneMinus(), 5).mul(0.96).add(0.04);
        const sum = float(0).toVar();
        Loop(LAMPS, ({ i }: { i: Node<'int'> }) => {
          const lamp = this.lamps.element(i) as unknown as Node<'vec4'>;
          const toward = lamp.xyz.sub(positionWorld).normalize();
          const near = max(dot(ray, toward), 0).toConst();
          // A tight glint, and the haze that wax and dust spread around it.
          sum.addAssign(exp(near.sub(1).mul(2600)).add(exp(near.sub(1).mul(130)).mul(0.012)).mul(lamp.w));
        });
        out.assign(vec3(LAMP_COLOR.r, LAMP_COLOR.g, LAMP_COLOR.b).mul(min(sum.mul(fresnel).mul(LENS), 8)).mul(this.on));
      });
      return out;
    })() as unknown as Vec3Node;
  }
}
