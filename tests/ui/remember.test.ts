import { afterEach, describe, expect, test, vi } from 'vitest';
import { recall, remember } from '../../src/ui/remember';

const shelf = () => {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
};
afterEach(() => vi.unstubAllGlobals());

describe('what the browser remembers', () => {
  test('comes back, and what is new since then has its usual value', () => {
    vi.stubGlobal('localStorage', shelf());
    remember('x', { hour: 5, volume: { all: 0.2 }, keys: { go: 'KeyI' }, wheel: null });
    expect(recall('x', { hour: 15, blur: true, volume: { all: 0.8, music: 0.7 }, keys: {}, wheel: null })).toEqual({ hour: 5, blur: true, volume: { all: 0.2, music: 0.7 }, keys: { go: 'KeyI' }, wheel: null });
  });

  test('a page without storage starts with the usual settings', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('not allowed'); }, setItem: () => { throw new Error('not allowed'); } });
    remember('x', { a: 1 });
    expect(recall('x', { a: 2 })).toEqual({ a: 2 });
  });
});
