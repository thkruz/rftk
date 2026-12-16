// Usage: tsx conformance-node.ts <fixture.json> <native-result.json> <out-dir>
// Runs the fixture through both WASM builds in Node; writes <out-dir>/wasm-node-<variant>.json and prints passed/failed/missing/total.
import { readFileSync, writeFileSync } from 'node:fs';
import { compareToReference, runConformance } from '../src/index.js';
import { loadWasmNode } from '../src/node.js';

const [fixturePath, nativePath, outDir] = process.argv.slice(2);
if (!fixturePath || !nativePath || !outDir) throw new Error('usage: conformance-node.ts <fixture.json> <native-result.json> <out-dir>');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const native = JSON.parse(readFileSync(nativePath, 'utf8'));
let bad = 0;
for (const variant of ['wasm', 'wasm-simd'] as const) {
  const be = await loadWasmNode(variant);
  const r = runConformance(be, fixture);
  const cmp = compareToReference(r, native);
  writeFileSync(
    `${outDir}/wasm-node-${variant}.json`,
    `${JSON.stringify({ ...r, runtime: `node ${process.version}`, comparison: cmp })}\n`,
  );
  console.log(
    `${variant} (node ${process.version}): passed ${cmp.passed} failed ${cmp.failed} missing ${cmp.missing} total ${cmp.total} extra ${cmp.extra} sha256 ${be.sha256}`,
  );
  if (cmp.failed || cmp.missing || r.failed) bad++;
}
process.exit(bad ? 1 : 0);
