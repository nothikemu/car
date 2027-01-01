import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so a build runs from any folder or host.
  base: './',
  assetsInclude: ['**/*.glb', '**/*.bin', '**/*.car'],
  build: {
    target: 'es2023',
    // The models travel as scripts, see src/render/assets.ts.
    chunkSizeWarningLimit: 16000,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    isolate: false,
  },
});
