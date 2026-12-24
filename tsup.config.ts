import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', 'rx-frontend': 'packages/rx-frontend/src/index.ts', 'node/itu-maps-node': 'src/node/itu-maps-node.ts', 'node/itu-tables-node': 'src/node/itu-tables-node.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  target: 'es2022',
});
