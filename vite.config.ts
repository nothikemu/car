import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so a build runs from any folder or host.
  base: './',
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 2000,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    isolate: false,
  },
});
