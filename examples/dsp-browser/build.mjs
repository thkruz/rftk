// Bundles the page and the two Workers with esbuild (from the root install) and copies the WASM artifacts and the fixture.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(`${root}package.json`);
const tsup = require.resolve('tsup');
const esbuild = await import(pathToFileURL(createRequire(tsup).resolve('esbuild')).href);
const dist = `${here}dist/`;
mkdirSync(dist, { recursive: true });
const wasmDist = `${root}packages/dsp-wasm/dist/`;
if (!existsSync(`${wasmDist}manifest.json`)) throw new Error('build the WASM first: node packages/dsp-wasm/scripts/build.mjs');
for (const f of ['manifest.json', 'rftk-dsp.wasm', 'rftk-dsp-simd.wasm']) copyFileSync(`${wasmDist}${f}`, `${dist}${f}`);
copyFileSync(`${root}conformance/dsp/phase1-cases.json`, `${dist}phase1-cases.json`);
copyFileSync(`${here}index.html`, `${dist}index.html`);
await esbuild.build({
  entryPoints: { page: `${here}page.ts`, worker: `${here}worker.ts`, 'conf-worker': `${here}conf-worker.ts` },
  outdir: dist,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'browser',
  sourcemap: false,
  logLevel: 'warning',
  alias: { '@rftk/dsp-types': `${root}packages/dsp-types/src/index.ts`, '@rftk/dsp-wasm': `${root}packages/dsp-wasm/src/index.ts` },
});
console.log('built', dist);
