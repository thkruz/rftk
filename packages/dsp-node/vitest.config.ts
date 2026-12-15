import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@rftk/dsp': fileURLToPath(new URL('../dsp/src/index.ts', import.meta.url)),
      '@rftk/dsp-types': fileURLToPath(new URL('../dsp-types/src/index.ts', import.meta.url)),
      '@rftk/dsp-wasm': fileURLToPath(new URL('../dsp-wasm/src/index.ts', import.meta.url)),
    },
  },
  test: { include: ['test/**/*.test.ts'], testTimeout: 120000 },
});
