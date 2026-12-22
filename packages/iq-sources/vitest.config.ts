import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Not linked by a pnpm workspace yet (the root installs with --ignore-workspace): resolve siblings by path.
export default defineConfig({
  resolve: {
    alias: {
      '@rftk/dsp-types': fileURLToPath(new URL('../dsp-types/src/index.ts', import.meta.url)),
      '@rftk/dsp': fileURLToPath(new URL('../dsp/src/index.ts', import.meta.url)),
      '@rftk/dsp-wasm': fileURLToPath(new URL('../dsp-wasm/src/index.ts', import.meta.url)),
    },
  },
  test: { include: ['test/**/*.test.ts'], testTimeout: 60000 },
});
