/** Moves the focus to the next or the previous thing on the open sign that can have it. */
export function moveFocus(by: 1 | -1): void {
  const all = [...document.querySelectorAll<HTMLElement>('.sign button, .sign input')].filter((one) => one.offsetParent !== null && !(one as HTMLButtonElement).disabled);
  const at = all.indexOf(document.activeElement as HTMLElement);
  all[(at + by + all.length) % all.length]?.focus();
}

/** Finds an element that index.html is known to contain. */
export function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`index.html has no element with the id "${id}"`);
  return element as T;
}
