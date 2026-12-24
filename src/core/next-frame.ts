/** Waits for the browser's next frame, or a tenth of a second in a page that gets none because it is hidden. */
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
    setTimeout(resolve, 100);
  });
}
