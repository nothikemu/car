import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ACTIONS, ALL, canBind, Keys, type Bindings } from '../../src/input/bindings';

let own: Bindings;
let held: Set<string>;
let keyboard: { isDown(...codes: string[]): boolean; onAny: ((code: string) => void) | null };
let keys: Keys;

beforeEach(() => {
  own = {};
  held = new Set();
  keyboard = { isDown: (...codes) => codes.some((code) => held.has(code)), onAny: null };
  keys = new Keys(keyboard, () => own);
});

describe('Keys', () => {
  test('nothing is on two keys at once from the start', () => {
    const all = ALL.flatMap((action) => [...ACTIONS[action].keys]);
    expect(new Set(all).size).toBe(all.length);
    expect(all.every(canBind)).toBe(true);
  });

  test('an action works on all of its usual keys', () => {
    held.add('ArrowUp');
    expect(keys.isDown('go')).toBe(true);
    expect(keys.isDown('brake')).toBe(false);
  });

  test('a new key replaces the letter, and the arrow keeps working', () => {
    keys.bind('go', 'KeyI');
    for (const [code, works] of [['KeyI', true], ['ArrowUp', true], ['KeyW', false]] as const) {
      held.clear();
      held.add(code);
      expect(keys.isDown('go'), code).toBe(works);
    }
  });

  test('two actions trade keys, so that none is left without', () => {
    expect(keys.bind('rewind', 'KeyC')).toBe('view');
    expect([keys.label('rewind'), keys.label('view')]).toEqual(['C', 'B']);
    expect(keys.bind('rewind', 'KeyJ')).toBeNull();
    expect([keys.label('rewind'), keys.label('view')]).toEqual(['J', 'B']);
  });

  test('a second key that is given to something else stops doing its old job', () => {
    expect(keys.bind('handbrake', 'ArrowUp')).toBeNull();
    held.add('ArrowUp');
    expect([keys.isDown('handbrake'), keys.isDown('go')]).toEqual([true, false]);
    held.clear();
    held.add('KeyW');
    expect(keys.isDown('go')).toBe(true);
  });

  test('whatever gets changed, every action keeps a key of its own', () => {
    const codes = ['KeyW', 'KeyS', 'KeyQ', 'Space', 'Enter', 'ArrowUp', 'KeyL', 'ShiftLeft', 'ShiftRight', 'KeyN'];
    for (let i = 0; i < 400; i++) keys.bind(ALL[(i * 7) % ALL.length]!, codes[(i * 13 + (i >> 3)) % codes.length]!);
    const first = ALL.map((action) => keys.codes(action)[0]);
    expect(new Set(first).size).toBe(ALL.length);
    const all = ALL.flatMap((action) => [...keys.codes(action)]);
    expect(new Set(all).size).toBe(all.length);
  });

  test('Escape and the numbers for the gears cannot be given away', () => {
    for (const code of ['Escape', 'Digit3', 'F5', 'Tab']) expect(keys.bind('go', code)).toBeNull();
    expect(own).toEqual({});
  });

  test('only what differs from the usual is kept', () => {
    keys.bind('view', 'KeyV');
    expect(own).toEqual({ view: 'KeyV' });
    keys.bind('view', 'KeyC');
    expect(own).toEqual({});
    keys.bind('map', 'KeyJ');
    keys.reset();
    expect(own).toEqual({});
  });

  test('presses reach what the key means now', () => {
    const [map, radio] = [vi.fn(), vi.fn()];
    keys.onPress('map', map);
    keys.onPress('radio', radio);
    keyboard.onAny!('KeyM');
    keys.bind('radio', 'KeyM');
    keyboard.onAny!('KeyM');
    keyboard.onAny!('KeyN');
    expect([map.mock.calls.length, radio.mock.calls.length]).toEqual([2, 1]);
  });

  test('keys have names that people know', () => {
    expect(['Space', 'ArrowUp', 'ShiftLeft', 'KeyW', 'Numpad4', 'Comma'].map((code) => keys.nameOf(code))).toEqual(['Space', 'Up', 'Shift', 'W', '4', ',']);
  });
});
