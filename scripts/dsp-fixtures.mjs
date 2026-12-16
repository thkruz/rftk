// pnpm fixtures:dsp [--out <dir>]
// Runs every built production backend (ts, wasm, wasm-simd, native addon) over the reference fixtures, writes one result JSON per
// backend and checks it with the pinned-python check.py twice: default tolerances and --tight. Metrics the kernels do not cover are
// reported as missing by design (see examples/dsp/fixture-results.ts); the third run, --tight --require-all, counts them as failures.
// --rebuild rebuilds the wasm and addon artifacts first; a stale or missing artifact otherwise exits 2 without scoring.
// Needs RFTK_PY (path to python with numpy) only for the check step; without it the JSON files are still written.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { emitResults } from '../examples/dsp/fixture-results.js';
import { registerNative } from '../packages/dsp/src/backends/native.js';
import { loadWasmBackend } from '../packages/dsp/src/backends/wasm.js';
import { loadNativeBackend } from '../packages/dsp-node/src/index.js';
import { distDir, readManifest } from '../packages/dsp-wasm/src/node.js';
import { findStaleArtifacts, fixtureArtifacts } from './dsp-stale-guard.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const fx = `${root}research/dsp-engine/reference/fixtures`;
const outDir = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : `${root}reports/dsp`;
const py = process.env.RFTK_PY;
mkdirSync(outDir, { recursive: true });
// Paths recorded in the summary are repo-relative (or just the file name when outside the repo), never absolute.
const shown = (p) => {
  const n = p.replaceAll('\\', '/');
  const r = root.replaceAll('\\', '/');
  return n.startsWith(r) ? n.slice(r.length) : n.split('/').pop();
};

// Stale-artifact guard: --rebuild rebuilds the wasm and addon first; otherwise a missing or older-than-source artifact is fatal.
// Nothing is scored from a stale build (exit 2), so missing metrics can never show up as a score.
if (process.argv.includes('--rebuild')) {
  for (const s of ['packages/dsp-wasm/scripts/build.mjs', 'packages/dsp-node/scripts/build.mjs']) {
    const r = spawnSync(process.execPath, [`${root}${s}`], { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) {
      console.error(`fixtures:dsp: rebuild failed (${s})`);
      process.exit(2);
    }
  }
}
const stale = findStaleArtifacts(fixtureArtifacts(process.env.RFTK_GUARD_ROOT ?? root)); // env override: guard test only
if (stale.length) {
  console.error('fixtures:dsp: refusing to score stale or missing artifacts, no result files written:');
  for (const p of stale) console.error(`  ${p}`);
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(`${fx}/manifest.json`, 'utf8'));

const ready = ['ts'];
const notRun = new Map();
for (const variant of ['wasm', 'wasm-simd']) {
  try {
    const a = readManifest().artifacts[variant];
    if (!a) throw new Error(`manifest has no ${variant} artifact`);
    await loadWasmBackend(
      variant,
      { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 },
      { force: true },
    );
    ready.push(variant);
  } catch (e) {
    notRun.set(variant, e.message);
  }
}
try {
  if (!registerNative(() => loadNativeBackend())) throw new Error('addon not available');
  ready.push('native');
} catch (e) {
  notRun.set('native', e.message);
}
// The Rust binary measures every fixture itself (crates/rftk-dsp/src/fixtures.rs); nothing is shared with the TS emitter.
const nativeBinaryFile = `${outDir}/fixtures-native-binary.json`;
{
  const r = spawnSync('cargo', ['run', '--release', '-q', '--bin', 'rftk-fixtures', '--', fx, '--out', nativeBinaryFile], {
    cwd: `${root}crates/rftk-dsp`,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (r.status === 0) ready.push('native-binary');
  else notRun.set('native-binary', `rftk-fixtures failed: ${`${r.stdout}${r.stderr}`.slice(-300)}`);
}
for (const [b, why] of notRun) console.log(`  ${b}: NOT RUN. Reason: ${why}`);

const summary = [];
let bad = 0;
for (const backend of ready) {
  const file = `${outDir}/fixtures-${backend}.json`;
  let errors = [];
  if (backend !== 'native-binary') {
    const emitted = emitResults(backend, `${fx}/data`, manifest);
    errors = emitted.errors;
    writeFileSync(file, JSON.stringify(emitted.doc));
  }
  for (const e of errors) console.log(`  ${backend}: emit error ${e}`);
  const row = { backend, file: shown(file), emitErrors: errors.length };
  if (py) {
    for (const [label, flags] of [
      ['normal', []],
      ['tight', ['--tight']],
      ['tight-require-all', ['--tight', '--require-all']],
    ]) {
      const r = spawnSync(py, ['-I', 'check.py', file, ...flags], { cwd: fx, encoding: 'utf8' });
      const m = /checked=(\d+) fail=(\d+) missing=(\d+)/.exec(`${r.stdout}${r.stderr}`);
      // check.py: checked = rows with a tolerance (the 106th expectation is informational); missing rows count as failures only
      // with --require-all, in which case `fail` already includes them.
      const rows = m ? +m[1] : 0;
      const failedOnly = label === 'tight-require-all' ? (m ? +m[2] - +m[3] : 0) : m ? +m[2] : 0;
      row[label] = m
        ? { passed: rows - failedOnly - +m[3], failed: failedOnly, missing: +m[3], total: rows }
        : { error: `${r.stdout}${r.stderr}`.slice(-300) };
      writeFileSync(`${outDir}/fixtures-${backend}-${label}.txt`, `${r.stdout}${r.stderr}`);
      if (label === 'tight') {
        // Exact BER reference (deterministic-ber.json), reported apart from the analytical checks.
        const d = /deterministic: n=(\d+) failed=(\d+)/.exec(`${r.stdout}${r.stderr}`);
        row.deterministic = d ? { total: +d[1], failed: +d[2] } : { error: 'no deterministic line from check.py' };
      }
    }
    if (row.tight?.failed || row.deterministic?.failed || row.deterministic?.error) bad++;
  }
  console.log(
    `  ${backend}: ${JSON.stringify({ normal: row.normal, tight: row.tight, tightRequireAll: row['tight-require-all'], deterministic: row.deterministic })}`,
  );
  summary.push(row);
}
writeFileSync(
  `${outDir}/fixtures-summary.json`,
  JSON.stringify({ schema: 'rftk-dsp-fixture-summary/1', notRun: Object.fromEntries(notRun), rows: summary }, null, 1),
);
process.exit(bad ? 1 : 0);
