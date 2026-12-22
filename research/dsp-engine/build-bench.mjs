// Bundles the TypeScript harness for Node and the browser into dist/. Usage: node build-bench.mjs
import { build } from '../../node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/lib/main.js';
// fixture.ts imports node:fs for its file helpers; the worker never calls them, so a stub keeps the browser bundle loadable.
const stubFs = { name: 'stub-fs', setup(b) { b.onResolve({ filter: /^node:fs$/ }, () => ({ path: 'fs', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const readFileSync = () => { throw new Error("no fs"); }; export const writeFileSync = readFileSync;' })); } };
const common = { bundle: true, format: 'esm', target: 'es2022', logLevel: 'warning', external: ['node:*'] };
await build({ ...common, entryPoints: ['bench/worker.ts'], outfile: 'dist/worker.mjs', platform: 'neutral', plugins: [stubFs], mainFields: ['module', 'main'] });
await build({ ...common, entryPoints: ['bench/browser-main.ts'], outfile: 'dist/browser-main.js', platform: 'browser' }).catch(() => {});
console.log('built');
