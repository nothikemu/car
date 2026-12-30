import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const allowed = ['src/core', 'src/sim', 'cars'].map((d) => join(root, d));

function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.ts'))
    .map((e) => join(e.parentPath, e.name));
}

describe('driving logic and road geometry never import the renderer', () => {
  const files = [...sources('src/core'), ...['autopilot', 'island/data', 'island/road', 'island/land', 'island/tiles', 'island/ribbons', 'island/spots', 'island/lamps', 'island/light-map', 'island/forest', 'island/grass'].map((f) => join(root, `src/world/${f}.ts`))];

  test.each(files.map((f) => [relative(root, f), f]))('%s', (_name, file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(/from\s+'(three|.*\/render\/|.*\/ui\/)/);
  });
});

describe('the simulation stays free of graphics and browser code', () => {
  const files = [...sources('src/sim'), ...sources('cars')];

  test('there are files to check', () => expect(files.length).toBeGreaterThan(3));

  test.each(files.map((f) => [relative(root, f), f]))('%s', (_name, file) => {
    const code = readFileSync(file, 'utf8');
    for (const [, target] of code.matchAll(/from\s+'([^']+)'/g)) {
      expect(target, 'imports only its own modules').toMatch(/^\./);
      const path = resolve(dirname(file), target!);
      expect(allowed.some((dir) => path.startsWith(dir)), `${target} is outside the simulation`).toBe(true);
    }
    const withoutComments = code.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    expect(withoutComments).not.toMatch(/\b(window|document|navigator|performance|requestAnimationFrame)\b/);
  });
});
