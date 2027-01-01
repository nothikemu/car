import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Keyboard } from '../../src/input/keyboard';

let page: EventTarget;
let keyboard: Keyboard;

const key = (type: 'keydown' | 'keyup', code: string, more: Partial<KeyboardEvent> = {}) => {
  const event = Object.assign(new Event(type, { cancelable: true }), { code, repeat: false, ...more });
  page.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  page = new EventTarget();
  keyboard = new Keyboard(page);
});

describe('Keyboard', () => {
  test('knows which keys are held', () => {
    key('keydown', 'KeyW');
    expect(keyboard.isDown('KeyW')).toBe(true);
    expect(keyboard.isDown('ArrowUp', 'KeyW')).toBe(true);
    expect(keyboard.isDown('KeyS')).toBe(false);
    key('keyup', 'KeyW');
    expect(keyboard.isDown('KeyW')).toBe(false);
  });

  test.each(['blur', 'visibilitychange'])('lets go of everything on %s', (type) => {
    key('keydown', 'KeyW');
    key('keydown', 'KeyA');
    page.dispatchEvent(new Event(type));
    expect(keyboard.isDown('KeyW', 'KeyA')).toBe(false);
  });

  test('a held key acts once, however often it repeats', () => {
    const reset = vi.fn();
    keyboard.onPress('KeyR', reset);
    key('keydown', 'KeyR');
    key('keydown', 'KeyR', { repeat: true });
    key('keydown', 'KeyR', { repeat: true });
    expect(reset).toHaveBeenCalledTimes(1);
    key('keyup', 'KeyR');
    key('keydown', 'KeyR');
    expect(reset).toHaveBeenCalledTimes(2);
  });

  test.each(['ctrlKey', 'metaKey', 'altKey'])('leaves %s shortcuts to the browser', (modifier) => {
    const reset = vi.fn();
    keyboard.onPress('KeyR', reset);
    const event = key('keydown', 'KeyR', { [modifier]: true });
    expect(reset).not.toHaveBeenCalled();
    expect(keyboard.isDown('KeyR')).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });

  test('stops arrow keys and space from scrolling the page', () => {
    expect(key('keydown', 'ArrowUp').defaultPrevented).toBe(true);
    expect(key('keydown', 'Space').defaultPrevented).toBe(true);
    expect(key('keydown', 'Tab').defaultPrevented).toBe(false);
  });

  test.each([
    ['Space', 'button'],
    ['ArrowLeft', 'input'],
  ])('leaves %s to a focused %s', (code, element) => {
    const button = { closest: (selector: string) => (selector.split(', ').includes(element) ? {} : null) };
    const event = Object.assign(new Event('keydown', { cancelable: true }), { code, repeat: false });
    Object.defineProperty(event, 'target', { value: button });
    page.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  test('stops listening once disposed', () => {
    keyboard.dispose();
    key('keydown', 'KeyW');
    expect(keyboard.isDown('KeyW')).toBe(false);
  });

  test('a question gets the next key, and nothing else hears of it', () => {
    const [map, any, answer] = [vi.fn(), vi.fn(), vi.fn()];
    keyboard.onPress('KeyM', map);
    keyboard.onAny = any;
    keyboard.ask(answer);
    expect(key('keydown', 'KeyM').defaultPrevented).toBe(true);
    expect(answer).toHaveBeenCalledWith('KeyM');
    expect([map.mock.calls.length, any.mock.calls.length, keyboard.isDown('KeyM')]).toEqual([0, 0, false]);
    key('keyup', 'KeyM');
    key('keydown', 'KeyM');
    expect([map.mock.calls.length, any.mock.calls.length]).toEqual([1, 1]);
  });
});
