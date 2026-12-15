// pnpm discontinuity:dsp [--out <dir>]
// Runs the discontinuity matrix (examples/dsp/discontinuity-matrix.ts) through the production Pipeline on every backend that is
// built, one result JSON per backend (passed / failed / missing / total), and says why any backend did not run.
// The Rust rftk-conformance binary is the sixth row ("native-binary"); it is the crate, not the napi addon.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expectedIds, runMatrix } from '../examples/dsp/discontinuity-matrix.js';
import { registerNative } from '../packages/dsp/src/backends/native.js';
import { loadWasmBackend } from '../packages/dsp/src/backends/wasm.js';
import { loadNativeBackend } from '../packages/dsp-node/src/index.js';
import { distDir, readManifest } from '../packages/dsp-wasm/src/node.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : `${root}reports/dsp`;
mkdirSync(outDir, { recursive: true });
const rows = [];
const emit = (backend, r, extra = {}) => {
  const doc = {
    schema: 'rftk-dsp-discontinuity-result/1',
    backend,
    ...extra,
    passed: r.passed,
    failed: r.failed,
    missing: r.missing,
    total: r.total,
    missingIds: r.missingIds,
    failures: r.checks.filter((c) => !c.pass),
  };
  writeFileSync(`${outDir}/discontinuity-${backend}.json`, JSON.stringify(doc, null, 1));
  rows.push([backend, r.passed, r.failed, r.missing, r.total]);
  console.log(`  ${backend}: ${r.passed} passed, ${r.failed} failed, ${r.missing} missing of ${r.total}`);
  for (const f of r.checks.filter((c) => !c.pass).slice(0, 5)) console.log(`      FAIL ${f.id}: ${f.detail}`);
};
const skip = (backend, reason) => {
  console.log(`  ${backend}: NOT RUN. Reason: ${reason}`);
  writeFileSync(
    `${outDir}/discontinuity-${backend}.json`,
    JSON.stringify(
      {
        schema: 'rftk-dsp-discontinuity-result/1',
        backend,
        notRun: true,
        reason,
        passed: 0,
        failed: 0,
        missing: expectedIds().length,
        total: expectedIds().length,
      },
      null,
      1,
    ),
  );
  rows.push([backend, 0, 0, expectedIds().length, expectedIds().length, 'not run']);
};

console.log('Discontinuity matrix on every backend');
emit('ts', runMatrix('ts'));
for (const variant of ['wasm', 'wasm-simd']) {
  try {
    const a = readManifest().artifacts[variant];
    if (!a) throw new Error(`manifest has no ${variant} artifact`);
    await loadWasmBackend(
      variant,
      { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 },
      { force: true },
    );
    emit(variant, runMatrix(variant), { sha256: a.sha256 });
  } catch (e) {
    skip(variant, e.message);
  }
}
try {
  const n = registerNative(() => loadNativeBackend());
  if (!n) throw new Error('addon not available');
  emit('native', runMatrix('native'), { note: 'napi addon' });
} catch (e) {
  skip('native', e.message);
}
const cargo = spawnSync(
  'cargo',
  ['run', '--release', '-q', '--bin', 'rftk-conformance', '--', `${root}conformance/dsp/discontinuity-cases.json`],
  { cwd: `${root}crates/rftk-dsp`, encoding: 'utf8', shell: process.platform === 'win32' },
);
const text = `${cargo.stdout ?? ''}${cargo.stderr ?? ''}`;
const m = /passed (\d+), failed (\d+), missing (\d+), total (\d+)/.exec(text);
if (m) {
  const r = { passed: +m[1], failed: +m[2], missing: +m[3], total: +m[4], checks: [], missingIds: [] };
  emit('native-binary', r, { note: 'Rust crate through rftk-conformance (not the napi addon)' });
} else skip('native-binary', 'cargo not found or no result line; set RUSTUP_HOME, CARGO_HOME and PATH');
const bad = rows.filter((r) => r[2] > 0 || (r[3] > 0 && r[5] !== 'not run'));
process.exit(bad.length ? 1 : 0);
