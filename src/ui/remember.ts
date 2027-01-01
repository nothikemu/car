/** Keeps things between visits where the browser allows it. Embedded pages often may not, and then nothing is kept. */
export function recall<T extends object>(key: string, usual: T): T {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (kept && typeof kept === 'object') {
      // What is new since the last visit gets its usual value, one level down as well.
      const plain = (value: unknown): value is object => typeof value === 'object' && value !== null && !Array.isArray(value);
      const filled = Object.entries(kept).map(([name, value]) => [name, plain(value) && plain((usual as Record<string, unknown>)[name]) ? { ...(usual as Record<string, object>)[name], ...value } : value]);
      return { ...usual, ...Object.fromEntries(filled) };
    }
  } catch {
    // No storage, or something in it that is not ours.
  }
  return usual;
}

export function remember(key: string, value: object): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Then it is forgotten when the page closes.
  }
}
