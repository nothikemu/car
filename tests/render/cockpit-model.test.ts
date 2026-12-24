import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { unpackCockpit, type CockpitModel } from '../../src/render/cockpit/model';

let model: CockpitModel;
beforeAll(async () => {
  model = await unpackCockpit(new Uint8Array(readFileSync(new URL('../../models/cockpit.bin', import.meta.url))));
});
const object = (name: string) => model.objects.find((o) => o.name === name)!;

describe('the cockpit file', () => {
  test('holds every part the game animates', () => {
    const names = model.objects.map((o) => o.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'cabin', 'handbrake', 'lever', 'paddle_left', 'paddle_right', 'steering_wheel', 'windows', 'windshield',
        'leg_left', 'leg_right', 'pedal_throttle', 'pedal_brake', 'pedal_clutch',
        'needle_boost', 'needle_fuel', 'needle_oil', 'needle_pressure', 'needle_speed', 'needle_tach', 'needle_water',
      ]),
    );
  });

  test('every corner points at a real vertex, with a normal of length one', () => {
    for (const { parts } of model.objects) {
      for (const { position, normal, uv, index, light } of parts) {
        const count = position.length / 3;
        expect([normal.length / 3, uv.length / 2, light.length / 16]).toEqual([count, count, count]);
        expect(index.reduce((a, b) => Math.max(a, b), 0)).toBe(count - 1);
        for (let i = 0; i < count; i += 97) {
          expect(Math.hypot(normal[i * 3]!, normal[i * 3 + 1]!, normal[i * 3 + 2]!)).toBeCloseTo(1, 2);
        }
      }
    }
  });

  test('sits where the driver is: the wheel ahead of the left seat, the tach behind it', () => {
    const [wheel, tach] = [object('steering_wheel').origin, object('needle_tach').origin];
    expect(wheel[0]).toBeCloseTo(-0.37, 2);
    expect(model.eye.z - wheel[2]).toBeGreaterThan(0.35);
    expect(wheel[2]).toBeGreaterThan(tach[2]);
    expect(model.eye.y).toBeGreaterThan(wheel[1]);
  });

  test('is darker in the footwell than on top of the dash', () => {
    const light = (where: (y: number, z: number) => boolean) => {
      let [sum, count] = [0, 0];
      for (const { position, light } of object('cabin').parts) {
        for (let i = 0; i < position.length / 3; i++) {
          if (!where(position[i * 3 + 1]!, position[i * 3 + 2]!)) continue;
          sum += (light[i * 16 + 1]! / 255) ** 2;
          count++;
        }
      }
      return sum / count;
    };
    const dashTop = light((y, z) => y > 0.895 && z < -0.4);
    const footwell = light((y, z) => y < 0.35 && z < -0.4);
    expect(dashTop).toBeGreaterThan(0.25);
    expect(footwell).toBeLessThan(dashTop / 5);
  });
});
