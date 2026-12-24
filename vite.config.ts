import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so a build runs from any folder or host.
  base: './',
  assetsInclude: ['**/*.glb'],
  build: {
    target: 'es2023',
    // The car model travels as a script, see src/render/assets.ts.
    chunkSizeWarningLimit: 5000,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    isolate: false,
  },
});
