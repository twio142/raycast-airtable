import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Provided by the host at runtime; tests use a small stand-in.
      '@raycast/api': fileURLToPath(new URL('./test/mocks/raycast-api.ts', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['test/setup.ts'],
    restoreMocks: false,
  },
});
