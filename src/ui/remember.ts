/** Keeps things between visits where the browser allows it. Embedded pages often may not, and then nothing is kept. */
export function recall<T extends object>(key: string, usual: T): T {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (kept && typeof kept === 'object') return { ...usual, ...kept };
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
