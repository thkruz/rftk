// Usage: tsx conformance-node.ts <fixture.json> <native-result.json> <out-dir>
import { readFileSync, writeFileSync } from 'node:fs';
import { compareToReference, runConformance } from '@rftk/dsp-wasm';
import { loadNativeBackend } from '../src/index.js';

const [fixturePath, nativePath, outDir] = process.argv.slice(2);
if (!fixturePath || !nativePath || !outDir) throw new Error('usage: conformance-node.ts <fixture.json> <native-result.json> <out-dir>');
const be = loadNativeBackend();
const r = runConformance(be, JSON.parse(readFileSync(fixturePath, 'utf8')));
const cmp = compareToReference(r, JSON.parse(readFileSync(nativePath, 'utf8')));
writeFileSync(`${outDir}/napi-node.json`, `${JSON.stringify({ ...r, runtime: `node ${process.version}`, comparison: cmp })}\n`);
console.log(
  `napi addon (node ${process.version}): passed ${cmp.passed} failed ${cmp.failed} missing ${cmp.missing} total ${cmp.total} extra ${cmp.extra} sha256 ${be.sha256}`,
);
process.exit(cmp.failed || cmp.missing ? 1 : 0);
