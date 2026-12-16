// pnpm demo:dsp
// One command, one verdict: feed a deterministic IQ recording through the TypeScript receiver API and compare the result with
// expectations written independently by conformance/dsp/generate.py (numpy float64). Exits non-zero on any mismatch.
//   --no-native      skip the Rust rftk-conformance run
//   RFTK_DEMO_PERTURB=1   shifts every expected level by 1 dB to prove that a mismatch makes the command fail
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildGraph, CONFORMANCE_DIR, compareSpectra, flatSpectra, loadExpect, loadRawCs16, tonesOf } from '../examples/dsp/demo-lib.js';
import { runMatrix } from '../examples/dsp/discontinuity-matrix.js';
import { registerNative } from '../packages/dsp/src/backends/native.js';
import { loadWasmBackend } from '../packages/dsp/src/backends/wasm.js';
import { compileReceiver, MemorySource, syntheticToneSource } from '../packages/dsp/src/index.js';
import { FixtureSource } from '../packages/dsp/src/sources/fixture.js';
import { loadNativeBackend } from '../packages/dsp-node/src/index.js';
import { distDir, readManifest } from '../packages/dsp-wasm/src/node.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const e = loadExpect();
if (process.env.RFTK_DEMO_PERTURB) {
  const bump = (s) => {
    s.peakDbfs += 1;
    s.dbfs = s.dbfs.map((v) => v + 1);
  };
  for (const s of flatSpectra(e.clean.segments)) bump(s);
}
const graph = buildGraph(e);
const BASE = BigInt(e.recording.startSample);
const info = { format: e.graph.format, sampleRateHz: e.graph.sampleRateHz, centerFrequencyHz: null };
const rows = [];
let failures = 0;
const verdict = (name, problems) => {
  const ok = problems.length === 0;
  if (!ok) failures++;
  rows.push([ok ? 'PASS' : 'FAIL', name]);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  for (const p of problems) console.log(`        - ${p}`);
};
const section = (t) => console.log(`\n== ${t}`);

function describeOutputs(outputs) {
  const binHz = e.graph.sampleRateHz / e.graph.decimation / e.graph.fftSize;
  for (const o of outputs) {
    let pk = 0;
    for (let k = 1; k < o.values.length; k++) if (o.values[k] > o.values[pk]) pk = k;
    const f = (pk < o.values.length / 2 ? pk : pk - o.values.length) * binHz;
    const v = o.validity;
    console.log(
      `    spectrum ${o.sequence}: peak ${f} Hz from the tuned centre (input offset ${f - e.graph.mixHz} Hz), ${o.values[pk].toFixed(3)} dBFS, ` +
        `samples ${o.frame.firstSample}..${o.frame.lastSample}, valid: coherent segment ${v.segment}${v.firstInSegment ? ' (first in segment)' : ''}, ${o.calibration.state}`,
    );
  }
}
function describeResult(result) {
  const c = result.counters;
  console.log(
    `    counters: in ${c.samplesIn}, out ${c.samplesOut}, discarded ${c.samplesDiscarded} (${c.framesDiscarded} frames), tail ${c.tailSamples}, ` +
      `spectra ${c.spectraEmitted}, discontinuities ${c.discontinuities}`,
  );
  for (const d of result.discontinuities)
    console.log(
      `    DISCONTINUITY at sample ${d.atStreamSample}: ${d.cause}, reported loss ${d.lostSamples ?? 'none reported'}, stream jump ${d.jumpSamples}, ` +
        `discarded ${d.samplesDiscarded} samples; first valid output starts at sample ${d.firstValidOutputSample ?? 'n/a'}`,
    );
}
const provenanceLine = (p) =>
  `    ran on: ${p.backend.id} (${p.backend.selectionReason}), fft ${p.fft.implementation}, build ${p.build.package} ${p.build.implementation} ${p.build.version}, transport ${p.transport}, ` +
  `input ${p.inputSha256 ? p.inputSha256.slice(0, 12) : 'unknown'}, graph ${p.graphSha256.slice(0, 12)}`;

// ---- 1. the recording ---------------------------------------------------------------------------------------------------
section('Recording');
const recPath = `${CONFORMANCE_DIR}${e.recording.file}`;
const fileSha = createHash('sha256').update(readFileSync(recPath)).digest('hex');
console.log(`  ${e.recording.file}: ${e.recording.samples} cs16 samples at ${e.graph.sampleRateHz} Hz, stream starts at sample ${BASE}`);
console.log(
  `  tones: ${e.tones.toneHz} Hz amp ${e.tones.toneAmp}, decoy ${e.tones.decoyHz} Hz amp ${e.tones.decoyAmp}; mixer ${e.graph.mixHz} Hz; RF centre unknown`,
);
verdict('recording hash equals the hash Python wrote', fileSha === e.recording.sha256 ? [] : [`${fileSha} != ${e.recording.sha256}`]);

// ---- 2. file source, then the synthetic source on the same graph -------------------------------------------------------
const file = await FixtureSource.open(recPath);
const synthetic = syntheticToneSource({
  format: e.graph.format,
  sampleRateHz: e.graph.sampleRateHz,
  samples: e.recording.samples,
  tones: tonesOf(e),
  startSample: BASE,
});
const rxFile = compileReceiver(graph, file.info);
const rxSyn = compileReceiver(graph, synthetic.info);
const expectClean = flatSpectra(e.clean.segments);

section('Run 1: recorded file source');
const a = await rxFile.run(file);
describeOutputs(a.outputs);
describeResult(a.result);
console.log(provenanceLine(a.result.provenance));
verdict(
  `peak frequency, level, sample range and count match Python (${expectClean.length} spectra)`,
  compareSpectra(a.outputs, expectClean, e),
);
verdict('validity: one coherent segment, no discontinuity, nothing discarded', [
  ...(a.result.discontinuities.length === 0 ? [] : ['unexpected discontinuity']),
  ...(a.outputs.every((o) => o.validity.coherent && o.validity.segment === 0 && !o.validity.spansDiscontinuity)
    ? []
    : ['validity flags wrong']),
  ...(a.result.counters.samplesOut === BigInt(e.clean.samplesOut) && a.result.counters.samplesDiscarded === 0n
    ? []
    : ['counters differ from Python']),
]);
verdict(
  'no dBm without a calibration record',
  a.outputs.every((o) => o.calibration.state === 'uncalibrated' && !('dbm' in o)) ? [] : ['dBm present or calibration state wrong'],
);

section('Run 2: synthetic source, same graph');
const b = await rxSyn.run(synthetic);
describeOutputs(b.outputs);
console.log(provenanceLine(b.result.provenance));
verdict('synthetic source matches Python too', compareSpectra(b.outputs, expectClean, e));
verdict('serialised graph is byte-identical across the swap', rxFile.graphJson === rxSyn.graphJson ? [] : ['graph text differs']);
console.log(`    graph ${rxFile.graphSha256} (${rxFile.graphJson.length} bytes) for both sources`);

// ---- 3. gaps ------------------------------------------------------------------------------------------------------------
const rec = loadRawCs16(e.recording.file);
const variants = [
  ['known loss (777 samples reported)', 'known', e.gaps.known, 'known-loss', BigInt(e.gaps.known.drop)],
  ['unknown loss (reported, size unknown)', 'unknown', e.gaps.unknown, 'unknown-loss', null],
  ['unreported jump (receiver infers it)', 'none', e.gaps.inferred, 'inferred-gap', null],
];
for (const [label, announce, want, cause, lost] of variants) {
  section(`Gap: ${label}, at sample ${want.at}`);
  const src = new MemorySource(rec, info, { startSample: BASE, gaps: [{ atSample: want.at, dropSamples: want.drop, announce }] });
  const r = await compileReceiver(graph, info).run(src);
  describeOutputs(r.outputs);
  describeResult(r.result);
  const d = r.result.discontinuities[0];
  const problems = compareSpectra(r.outputs, flatSpectra(want.segments), e);
  if (r.result.discontinuities.length !== 1) problems.push(`${r.result.discontinuities.length} discontinuities, expected 1`);
  else {
    if (d.cause !== cause) problems.push(`cause ${d.cause}, expected ${cause}`);
    if (d.lostSamples !== lost) problems.push(`loss ${d.lostSamples}, expected ${lost}`);
    if (String(d.firstValidOutputSample) !== want.segments[1].spectra[0].firstSample) problems.push('first valid output sample differs');
    if (r.result.counters.samplesDiscarded !== BigInt(want.samplesDiscardedAtGap)) problems.push('discarded count differs from Python');
  }
  const gapPoint = BigInt(want.segments[1].startSample);
  if (r.outputs.some((o) => o.frame.firstSample < gapPoint && o.frame.lastSample >= gapPoint)) problems.push('a spectrum spans the gap');
  verdict(
    `flagged, ${e.clean.spectraEmitted - want.spectraEmitted} spanning spectrum discarded, none across the gap, first valid output reported`,
    problems,
  );
}
section('Gap recorded in the file (sidecar gap, cause file-gap)');
{
  const gf = await FixtureSource.open(`${CONFORMANCE_DIR}${e.gapRecording.file}`);
  const r = await compileReceiver(graph, gf.info).run(gf);
  describeOutputs(r.outputs);
  describeResult(r.result);
  const problems = compareSpectra(r.outputs, flatSpectra(e.gaps.known.segments), e);
  if (r.result.discontinuities.length !== 1 || r.result.discontinuities[0].lostSamples !== BigInt(e.gaps.known.drop))
    problems.push('discontinuity record wrong');
  verdict('file gap flagged and matches Python', problems);
}

// ---- 4. backends --------------------------------------------------------------------------------------------------------
section('Backends (each forced; a forced backend runs or throws, it never falls back)');
// Register every built backend first, so a backend is skipped only when its artifact is missing, never because nobody loaded it.
const notLoaded = new Map();
for (const variant of ['wasm', 'wasm-simd']) {
  try {
    const a = readManifest().artifacts[variant];
    if (!a) throw new Error(`manifest has no ${variant} artifact`);
    await loadWasmBackend(
      variant,
      { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 },
      { force: true },
    );
  } catch (err) {
    notLoaded.set(variant, `${err.message} (build with: node packages/dsp-wasm/scripts/build.mjs)`);
  }
}
try {
  if (!registerNative(() => loadNativeBackend())) throw new Error('addon not available');
} catch (err) {
  notLoaded.set('native', `${err.message} (build with: node packages/dsp-node/scripts/build.mjs)`);
}
const outDir = `${root}reports/dsp`;
mkdirSync(outDir, { recursive: true });
for (const id of ['ts', 'wasm-simd', 'wasm', 'native']) {
  if (notLoaded.has(id)) {
    console.log(`  ${id}: NOT RUN. Reason: ${notLoaded.get(id)}`);
    rows.push(['SKIP', `backend ${id} not loaded`]);
    continue;
  }
  try {
    const r = await compileReceiver(graph, file.info, { backend: id }).run(file);
    const problems = compareSpectra(r.outputs, expectClean, e);
    if (r.result.provenance.backend.id !== id) problems.push(`ran ${r.result.provenance.backend.id}, not ${id}`);
    console.log(`  ${id}: ran. ${provenanceLine(r.result.provenance).trim()}`);
    verdict(`backend ${id} matches Python`, problems);
    const m = runMatrix(id);
    writeFileSync(
      `${outDir}/discontinuity-${id}.json`,
      JSON.stringify(
        {
          schema: 'rftk-dsp-discontinuity-result/1',
          backend: id,
          passed: m.passed,
          failed: m.failed,
          missing: m.missing,
          total: m.total,
          missingIds: m.missingIds,
          failures: m.checks.filter((c) => !c.pass),
        },
        null,
        1,
      ),
    );
    console.log(`  ${id}: discontinuity matrix ${m.passed} passed, ${m.failed} failed, ${m.missing} missing of ${m.total}`);
    verdict(`backend ${id} discontinuity matrix`, m.failed === 0 && m.missing === 0 ? [] : [`${m.failed} failed, ${m.missing} missing`]);
  } catch (err) {
    console.log(`  ${id}: UNAVAILABLE, not run. Reason: ${err.message}`);
    rows.push(['SKIP', `backend ${id} unavailable`]);
    if (err.code !== 'BackendUnavailable') verdict(`backend ${id} fails with BackendUnavailable`, [`threw ${err.code ?? err.message}`]);
  }
}
{
  const auto = await compileReceiver(graph, file.info).run(file);
  console.log(
    `  auto: ran on ${auto.result.provenance.backend.id}; fallback reason: ${auto.result.provenance.backend.fallbackReason ?? 'none'}`,
  );
}

if (process.argv.includes('--no-native')) {
  console.log('  rftk-conformance (Rust native runner): skipped (--no-native)');
  rows.push(['SKIP', 'Rust native runner']);
} else {
  const r = spawnSync('cargo', ['run', '--release', '-q', '--bin', 'rftk-conformance', '--', `${CONFORMANCE_DIR}demo-cases.json`], {
    cwd: `${root}crates/rftk-dsp`,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const m = /(\d+) checks, (\d+) passed, (\d+) failed/.exec(text);
  if (r.error || (!m && /not recognized|not found|ENOENT/i.test(text))) {
    console.log('  rftk-conformance (Rust native runner): SKIPPED, cargo not found. Set RUSTUP_HOME, CARGO_HOME and PATH to run it.');
    rows.push(['SKIP', 'Rust native runner (no cargo)']);
  } else {
    console.log(
      '  rftk-conformance runs the first 8192 samples of the same recording through the Rust crate. It is not the napi backend; it checks the crate against the same Python expectations.',
    );
    console.log(`  ${text.trim().split('\n').slice(-3).join('\n  ')}`);
    verdict(
      'Rust crate matches Python on the demo case',
      m && r.status === 0 && m[3] === '0' ? [] : [`exit ${r.status}`, text.slice(-400)],
    );
  }
}

section('Summary');
const count = (k) => rows.filter((r) => r[0] === k).length;
console.log(`  ${count('PASS')} passed, ${failures} failed, ${count('SKIP')} skipped`);
console.log(failures === 0 ? 'DSP demo: OK' : 'DSP demo: MISMATCH');
process.exit(failures === 0 ? 0 : 1);
