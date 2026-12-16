/**
 * Synthetic self-test of the hardware validation harness (pnpm hw:selftest, needs RFTK_PY).
 * 1. Baseline: synthetic cu8 files (and ci8 files in the HackRF convention) with known truth (white noise at a known power with DC offset and IQ imbalance; an FM carrier of
 *    known deviation plus noise) must pass every graded check on every available backend.
 * 2. Mutations: each injected error must make the named check group fail, and a check group that the error does not touch must stay
 *    green (backend agreement is separate from agreement with the reference).
 * 3. Recording fitness: a level change locked to 8192 samples must turn the verdict to "unfit" (fitness.ts), a shallow one must be
 *    called marginal and keep the verdict of its checks, and the same change at a period shorter than the Welch segment must be
 *    found and leave the recording fit.
 * Writes <out>/selftest-summary.json; exit 0 only when every expectation holds.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { type Group, type Inject, type Report, runHarness, type Truth } from './harness.js';
import { sigmfMeta, synthesize, writeRecording } from './synth.js';

const out = process.argv[2] ?? 'validation/hw/out/selftest';
const py = process.env.RFTK_PY;
if (!py) {
  console.log('RFTK_PY is not set: self-test skipped');
  process.exit(0);
}
mkdirSync(out, { recursive: true });
const FS = 2_048_000;

interface Rec {
  meta: string;
  truth: Truth;
}
function make(
  name: string,
  o: Parameters<typeof synthesize>[0],
  metaFs = FS,
  truthOverride: Partial<Truth> = {},
  /** Datatype written to the metadata; differs from the data only to inject an error. */
  metaDatatype: 'cu8' | 'ci8' = o.datatype ?? 'cu8',
): Rec {
  const { bytes, truth } = synthesize(o);
  const fm = o.kind === 'fm';
  const meta = sigmfMeta({
    fs: metaFs,
    centerHz: 99_750_000,
    kind: o.kind,
    gainDb: o.gainDb ?? 20,
    datatype: metaDatatype,
    ...(fm ? { channelHz: 100_000_000 } : {}),
  });
  const path = writeRecording(`${out}/data`, name, bytes, meta);
  return { meta: path, truth: { ...truth, ...truthOverride } as Truth };
}

const artefacts = { dcILsb: 3, dcQLsb: -2, iqGain: 1.05, iqPhaseRad: (2 * Math.PI) / 180 };
const noise = (name: string, extra: Partial<Parameters<typeof synthesize>[0]> = {}) => ({
  kind: 'noise' as const,
  seconds: 1,
  noiseSigmaLsb: 10,
  seed: 11,
  gainDb: 20,
  ...artefacts,
  ...extra,
  name,
});

const summary: Record<string, unknown> = {};
let ok = true;
const failedGroups = (r: Report) => {
  const g = new Set<string>();
  const ids: Record<string, string[]> = {};
  for (const m of r.metrics)
    for (const c of m.checks)
      if (c.status === 'fail') {
        g.add(c.group);
        ids[c.group] = [...(ids[c.group] ?? []), m.id];
      }
  return { groups: [...g] as Group[], ids };
};

async function scenario(
  name: string,
  rec: Rec,
  inject: Inject | undefined,
  expectFail: Group[],
  expectPass: Group[],
  expectMetrics: string[] = [],
) {
  const r = await runHarness({
    meta: rec.meta,
    truth: rec.truth,
    python: py,
    outDir: `${out}/reports/${name}`,
    ...(inject ? { inject } : {}),
  });
  const f = failedGroups(r);
  const failMetrics = Object.values(f.ids).flat();
  const good =
    expectFail.every((g) => f.groups.includes(g)) &&
    expectPass.every((g) => !f.groups.includes(g)) &&
    expectMetrics.every((m) => failMetrics.includes(m)) &&
    (expectFail.length > 0 ? r.summary.verdict === 'fail' : r.summary.verdict === 'pass');
  summary[name] = {
    ok: good,
    verdict: r.summary.verdict,
    failedGroups: f.groups,
    failedMetrics: f.ids,
    backends: r.backends.ran,
    pass: r.summary.pass,
    fail: r.summary.fail,
    na: r.summary.na,
  };
  console.log(`${good ? 'ok  ' : 'BAD '} ${name}: verdict ${r.summary.verdict}, failing groups [${f.groups.join(', ')}]`);
  if (!good) {
    ok = false;
    console.log(JSON.stringify(f.ids));
  }
  return r;
}

const nA = make('noise-g20', noise('noise-g20'));
const nB = make('noise-g30', noise('noise-g30', { noiseSigmaLsb: 20, gainDb: 30, seed: 12 }));
const fmBase = { kind: 'fm' as const, seconds: 1, noiseSigmaLsb: 10, seed: 21, ...artefacts };
const fmA = make('fm-clean', fmBase);

// Baseline: everything passes.
await scenario(
  'baseline-noise-g20',
  nA,
  undefined,
  [],
  ['backend-vs-ts', 'reference-matched', 'reference-independent', 'consistency', 'truth'],
);
await scenario(
  'baseline-noise-g30',
  nB,
  undefined,
  [],
  ['backend-vs-ts', 'reference-matched', 'reference-independent', 'consistency', 'truth'],
);
await scenario('baseline-fm', fmA, undefined, [], ['backend-vs-ts', 'reference-matched', 'reference-independent', 'consistency', 'truth']);

// Stereo multiplex (audio + 19 kHz pilot at 9.5 % + 38 kHz DSB-SC): the pilot metrics recover the known pilot, the swing matches its truth.
const mpxBase = { kind: 'fm' as const, seconds: 1, noiseSigmaLsb: 4, amplitude: 0.9, seed: 41, ...artefacts };
const mpx = (name: string, multiplex: NonNullable<Parameters<typeof synthesize>[0]['multiplex']>, truth: Partial<Truth> = {}) =>
  make(name, { ...mpxBase, multiplex }, FS, truth);
const mpxNominal = synthesize({ ...mpxBase, multiplex: {} }).truth;
const allGroups = ['backend-vs-ts', 'reference-matched', 'reference-independent', 'consistency', 'truth'] as Group[];
{
  const r = await scenario('baseline-fm-multiplex', mpx('fm-mpx', {}), undefined, [], allGroups);
  const rule = r.metrics.filter((m) => m.checks.some((c) => c.group === 'consistency' && c.status === 'pass')).map((m) => m.id);
  const ok2 = rule.includes('pilot_deviation_hz') && rule.includes('pilot_frequency_hz');
  summary['multiplex-rule-checks-graded'] = { ok: ok2, graded: rule };
  console.log(`${ok2 ? 'ok  ' : 'BAD '} multiplex: pilot rule checks graded and passing [${rule.join(', ')}]`);
  if (!ok2) ok = false;
  // The single-tone baseline has no pilot: the rule is not applicable there.
  const na = (await scenario('baseline-fm-no-pilot-na', fmA, undefined, [], allGroups)).metrics.find((m) => m.id === 'pilot_frequency_hz');
  const naOk = na?.status === 'na';
  summary['single-tone-pilot-rule-na'] = { ok: naOk };
  console.log(`${naOk ? 'ok  ' : 'BAD '} single tone: pilot rule is not applicable`);
  if (!naOk) ok = false;
}
// Mutations of the multiplex: pilot injection +10 % (9.5 % -> 10.45 %, outside the 8-10 % rule), pilot 5 Hz off, programme swing x1.25.
await scenario(
  'mutation-pilot-injection-plus-10pct',
  mpx('fm-mpx-inj', { pilotDevHz: 1.1 * 0.095 * 75_000 }, { pilotDevHz: mpxNominal.pilotDevHz as number }),
  undefined,
  ['truth', 'consistency'],
  ['backend-vs-ts', 'reference-matched'],
  ['pilot_deviation_hz'],
);
await scenario(
  'mutation-pilot-frequency-5Hz',
  mpx('fm-mpx-f', { pilotHz: 19_005 }, { pilotHz: 19_000 }),
  undefined,
  ['truth', 'consistency'],
  ['backend-vs-ts', 'reference-matched'],
  ['pilot_frequency_hz'],
);
await scenario(
  'mutation-multiplex-swing-x1.25',
  mpx('fm-mpx-swing', { programmeScale: 1.25 }, { peakSwingHz: mpxNominal.peakSwingHz as number }),
  undefined,
  ['truth'],
  ['backend-vs-ts', 'reference-matched', 'reference-independent'],
  ['peak_dev_empirical_hz'],
);

// Sample rate below the one the channel filter was tuned at. A broadcast-like swing (peak 90 kHz, 200 kHz plus channel) at 1.024 MS/s used to
// be decimated by a fixed 8 to 128 kHz, folding the channel filter pass band onto itself: the measured pilot deviation fell by 12 % here (4402
// Hz against 7252 Hz at 2.048 MS/s on the hardware) and the swing was clipped. The decimation now follows the sample rate, so the pilot
// metrics must pass at 1.024 MS/s exactly as at 2.048 MS/s. Only the metrics the multiplex truth defines are graded (the dominant-tone
// metrics of a limited multiplex are a synthetic artefact at every rate).
{
  const gradedIds = ['pilot_deviation_hz', 'pilot_frequency_hz', 'peak_dev_empirical_hz'];
  const rateCase = async (name: string, fsHz: number, expectNa: string[]) => {
    const o = { ...mpxBase, fs: fsHz, multiplex: { peakLimitHz: 90_000 } };
    const rec = make(name, o, fsHz);
    const r = await runHarness({ meta: rec.meta, truth: rec.truth, python: py, outDir: `${out}/reports/${name}` });
    const st = (id: string) => r.metrics.find((m) => m.id === id);
    const gradedOk = gradedIds.every((id) => st(id)?.status === 'pass' && st(id)?.checks.every((c) => c.status !== 'fail'));
    const naOk = expectNa.every((id) => st(id)?.status === 'na' && (st(id)?.naReason ?? '').length > 0);
    const good = gradedOk && naOk;
    summary[name] = { ok: good, gradedOk, naOk };
    console.log(`${good ? 'ok  ' : 'BAD '} ${name}: pilot and swing metrics graded and passing, not applicable [${expectNa.join(', ')}]`);
    if (!good) ok = false;
  };
  await rateCase('rate-1024000-broadcast-swing', 1_024_000, ['acr_upper_db', 'acr_lower_db']);
  await rateCase('rate-2048000-broadcast-swing', 2_048_000, []);
  // A rate that cannot hold the channel at all: every FM metric is not applicable with a reason, the noise metrics are still computed.
  const o = { ...mpxBase, fs: 512_000, multiplex: { peakLimitHz: 90_000 } };
  const rec = make('rate-512000-na', o, 512_000);
  const r = await runHarness({ meta: rec.meta, truth: rec.truth, python: py, outDir: `${out}/reports/rate-512000-na` });
  const fmIds = [
    'channel_power_dbfs',
    'acr_upper_db',
    'acr_lower_db',
    'cfo_hz',
    'mod_freq_hz',
    'pilot_deviation_hz',
    'pilot_frequency_hz',
    'peak_dev_empirical_hz',
  ];
  const naAll = fmIds.every(
    (id) => r.metrics.find((m) => m.id === id)?.status === 'na' && (r.metrics.find((m) => m.id === id)?.naReason ?? '').length > 0,
  );
  summary['rate-512000-na'] = { ok: naAll };
  console.log(
    `${naAll ? 'ok  ' : 'BAD '} rate-512000-na: every FM metric not applicable with a reason when the rate cannot hold the channel`,
  );
  if (!naAll) ok = false;
}

// Strong low-frequency programme (65 Hz, 30 kHz deviation) out-weighs the 7.1 kHz pilot as the dominant tone, as on a real 105.7 MHz capture
// where the single-tone estimator locked onto a 65.4 Hz programme tone. The pilot metrics are measured in a window about 19 kHz, so they
// must stay correct and graded, and the same pilot injection and frequency mutations must still fail them.
{
  const low = { lowToneHz: 65, lowToneDevHz: 30_000 };
  const r = await scenario('baseline-fm-multiplex-low-tone', mpx('fm-mpx-low', low), undefined, [], allGroups);
  const tone = r.metrics.find((m) => m.id === 'mod_freq_hz')!.values.ts as number;
  const rule = r.metrics.filter((m) => m.checks.some((c) => c.group === 'consistency' && c.status === 'pass')).map((m) => m.id);
  const okLow = Math.abs(tone - 65) < 5 && rule.includes('pilot_deviation_hz') && rule.includes('pilot_frequency_hz');
  summary['low-tone-dominates-pilot-rule-graded'] = { ok: okLow, dominantToneHz: tone, graded: rule };
  console.log(`${okLow ? 'ok  ' : 'BAD '} low tone dominates (${tone.toFixed(1)} Hz) and the pilot rule is still graded and passing`);
  if (!okLow) ok = false;
}
const lowNominal = synthesize({ ...mpxBase, multiplex: { lowToneHz: 65, lowToneDevHz: 30_000 } }).truth;
await scenario(
  'mutation-low-tone-pilot-injection-plus-10pct',
  mpx(
    'fm-mpx-low-inj',
    { lowToneHz: 65, lowToneDevHz: 30_000, pilotDevHz: 1.1 * 0.095 * 75_000 },
    { pilotDevHz: lowNominal.pilotDevHz as number },
  ),
  undefined,
  ['truth', 'consistency'],
  ['backend-vs-ts', 'reference-matched'],
  ['pilot_deviation_hz'],
);
await scenario(
  'mutation-low-tone-pilot-frequency-5Hz',
  mpx('fm-mpx-low-f', { lowToneHz: 65, lowToneDevHz: 30_000, pilotHz: 19_005 }, { pilotHz: 19_000 }),
  undefined,
  ['truth', 'consistency'],
  ['backend-vs-ts', 'reference-matched'],
  ['pilot_frequency_hz'],
);

// Chunked == one-shot: a small chunk size (non-multiple of the FIR block, odd frame count) must reproduce every value of the default run.
for (const [name, rec] of [
  ['noise-g20', nA],
  ['fm-clean', fmA],
] as const) {
  const a = await runHarness({ meta: rec.meta, truth: rec.truth, python: py, outDir: `${out}/reports/chunk-a-${name}` });
  const b = await runHarness({
    meta: rec.meta,
    truth: rec.truth,
    python: py,
    outDir: `${out}/reports/chunk-b-${name}`,
    chunkSamples: 12_288 + 5,
  });
  let maxRel = 0;
  let same = a.metrics.length === b.metrics.length;
  for (const [i, m] of a.metrics.entries()) {
    for (const [be, va] of Object.entries(m.values)) {
      const vb = b.metrics[i]!.values[be];
      if (va === null || vb === null || vb === undefined) same &&= va === vb;
      else maxRel = Math.max(maxRel, Math.abs(va - vb) / Math.max(Math.abs(va), 1e-300));
    }
  }
  const good = same && maxRel === 0 && a.summary.verdict === b.summary.verdict;
  summary[`chunked-equals-oneshot-${name}`] = { ok: good, maxRelDiff: maxRel, backends: a.backends.ran };
  console.log(`${good ? 'ok  ' : 'BAD '} chunked == one-shot ${name}: max relative difference ${maxRel}`);
  if (!good) ok = false;
}

// Full-length recordings (10 s at 2.048 MS/s = 20,480,000 samples, 40.96 MB): a single frame or a single backend allocation of the
// whole file exceeds the pipeline (32 MiB) and wasm (128 MiB one allocation) limits, so these only pass when everything is streamed.
{
  const longNoise = make('noise-10s', noise('noise-10s', { seconds: 10, seed: 31 }));
  const longFm = make('fm-10s', { ...fmBase, seconds: 10, seed: 32 });
  const all = ['backend-vs-ts', 'reference-matched', 'reference-independent', 'consistency', 'truth'] as Group[];
  const rn = await scenario('fulllength-noise-10s', longNoise, undefined, [], all);
  const rf = await scenario('fulllength-fm-10s', longFm, undefined, [], all);
  const lenOk = rn.recording.samples >= 20_480_000 && rf.recording.samples >= 20_480_000;
  (summary['fulllength-noise-10s'] as Record<string, unknown>).samples = rn.recording.samples;
  if (!lenOk) {
    ok = false;
    console.log('BAD  full-length recordings shorter than 20,480,000 samples');
  }
}

// Mutations against the truth: wrong sample rate in the metadata, scaled noise (+10 % power), deviation 10 % off.
await scenario(
  'mutation-wrong-sample-rate-noise',
  make('noise-fs', noise('noise-fs'), 2_000_000, { fs: FS }),
  undefined,
  ['truth'],
  [],
  ['noise_psd_dbfs_hz'],
);
await scenario('mutation-wrong-sample-rate-fm', make('fm-fs', fmBase, 2_000_000, {}), undefined, ['truth'], []);
await scenario(
  'mutation-noise-power-plus-10pct',
  make('noise-scaled', noise('noise-scaled', { noiseSigmaLsb: 10 * Math.sqrt(1.1) }), FS, {
    noiseVar: synthesize(noise('x')).truth.noiseVar,
    noisePsdDbfsHz: synthesize(noise('x')).truth.noisePsdDbfsHz,
  }),
  undefined,
  ['truth'],
  ['backend-vs-ts', 'reference-matched'],
  ['noise_psd_dbfs_hz'],
);
await scenario(
  'mutation-deviation-plus-10pct',
  make('fm-dev', { ...fmBase, devHz: 27_500 }, FS, { peakDevHz: 25_000 }),
  undefined,
  ['truth'],
  ['backend-vs-ts', 'reference-matched'],
  ['tone_deviation_hz'],
);
await scenario(
  'mutation-carrier-offset-1kHz',
  make('fm-cfo', { ...fmBase, cfoHz: 4200 }, FS, { cfoHz: 3200 }),
  undefined,
  ['truth'],
  ['backend-vs-ts'],
  ['cfo_hz'],
);

// Mutations of the production side only: the backends agree with each other, the reference does not (and the reverse).
await scenario('mutation-production-input-scaled', nA, { productionScale: 1.05 }, ['reference-matched', 'truth'], ['backend-vs-ts']);
await scenario('mutation-one-backend-biased', nA, { backendBiasDb: { wasm: 0.01 } }, ['backend-vs-ts'], ['consistency']);
await scenario('mutation-fm-one-backend-biased', fmA, { backendBiasDb: { native: 0.01 } }, ['backend-vs-ts'], []);

// HackRF style recordings (SigMF ci8, two's complement): the same checks must pass, and reading the bytes as the wrong
// datatype or scaling the production input must fail.
const hN = make('hackrf-noise', noise('hackrf-noise', { datatype: 'ci8', seed: 31 }));
const hF = make('hackrf-fm', { ...fmBase, datatype: 'ci8', seed: 32 });
await scenario(
  'baseline-hackrf-noise',
  hN,
  undefined,
  [],
  ['backend-vs-ts', 'reference-matched', 'reference-independent', 'consistency', 'truth'],
);
await scenario(
  'baseline-hackrf-fm',
  hF,
  undefined,
  [],
  ['backend-vs-ts', 'reference-matched', 'reference-independent', 'consistency', 'truth'],
);
await scenario(
  'mutation-hackrf-read-as-cu8',
  make('hackrf-noise-as-cu8', noise('hackrf-noise-as-cu8', { datatype: 'ci8', seed: 31 }), FS, {}, 'cu8'),
  undefined,
  ['truth'],
  ['backend-vs-ts'],
  ['noise_psd_dbfs_hz'],
);
await scenario('mutation-hackrf-production-input-scaled', hN, { productionScale: 1.05 }, ['reference-matched', 'truth'], ['backend-vs-ts']);

// Recording fitness. The first `on` samples of every `period` samples are scaled to `scale` of their amplitude, the way a front
// end gates a signal in step with its buffers. No baseline above may be called unfit (their verdict is required to be "pass").
function gated(name: string, o: Parameters<typeof synthesize>[0], period: number, on: number, scale: number): string {
  const { bytes } = synthesize(o);
  const signed = o.datatype === 'ci8';
  for (let i = 0; i < bytes.length / 2; i++)
    if (i % period < on)
      for (const k of [2 * i, 2 * i + 1])
        bytes[k] = signed
          ? Math.round(((bytes[k]! << 24) >> 24) * scale) & 0xff
          : Math.min(255, Math.max(0, Math.round(127.5 + (bytes[k]! - 127.5) * scale)));
  const meta = sigmfMeta({
    fs: FS,
    centerHz: 99_750_000,
    kind: o.kind,
    gainDb: o.gainDb ?? 20,
    datatype: o.datatype ?? 'cu8',
    ...(o.kind === 'fm' ? { channelHz: 100_000_000 } : {}),
  });
  return writeRecording(`${out}/data`, name, bytes, meta);
}
async function fitnessCase(name: string, meta: string, expect: 'fit' | 'marginal' | 'unfit', period: number) {
  const r = await runHarness({ meta, python: py, outDir: `${out}/reports/${name}` });
  const sig = r.fitness.bands.filter((b) => b.significant);
  const good =
    r.fitness.status === expect &&
    sig.length > 0 &&
    sig.every((b) => b.periodSamples === period) &&
    (expect === 'unfit' ? r.summary.verdict === 'unfit' : r.summary.verdict !== 'unfit') &&
    // A marginal recording keeps the verdict of its checks; here none of them may fail.
    (expect !== 'marginal' || r.summary.verdict === 'pass');
  summary[name] = { ok: good, verdict: r.summary.verdict, fitness: r.fitness.status, reason: r.fitness.reason, effects: r.fitness.effects };
  console.log(`${good ? 'ok  ' : 'BAD '} ${name}: verdict ${r.summary.verdict}, fitness ${r.fitness.status} (${r.fitness.reason})`);
  if (!good) ok = false;
}
await fitnessCase(
  'fitness-hackrf-noise-gated-8192',
  gated('hackrf-noise-gated', noise('hackrf-noise-gated', { datatype: 'ci8', seed: 41 }), 8192, 768, 0.5),
  'unfit',
  8192,
);
// Shallow and short: found, and it uses more than half but less than all of the Parseval tolerance.
await fitnessCase(
  'fitness-hackrf-noise-gated-8192-marginal',
  gated('hackrf-noise-marginal', noise('hackrf-noise-marginal', { datatype: 'ci8', seed: 44 }), 8192, 256, 0.91),
  'marginal',
  8192,
);
await fitnessCase('fitness-fm-gated-8192', gated('fm-gated', { ...fmBase, seed: 42 }, 8192, 768, 0.5), 'unfit', 8192);
await fitnessCase(
  'fitness-noise-gated-512-fit',
  gated('noise-gated-512', noise('noise-gated-512', { seed: 43 }), 512, 128, 0.5),
  'fit',
  512,
);

// Reported artefacts: the estimates must sit near the injected values (not graded by the harness, asserted here).
{
  const r = JSON.parse(readFileSync(`${out}/reports/baseline-noise-g20/noise-g20.report.json`, 'utf8')) as Report;
  const v = (id: string) => r.metrics.find((m) => m.id === id)!.values.ts as number;
  const t = nA.truth;
  const checks = {
    dcI: Math.abs(v('dc_i') - t.dcI) < 1 / 127.5 / 20,
    dcQ: Math.abs(v('dc_q') - t.dcQ) < 1 / 127.5 / 20,
    gain: Math.abs(v('iq_gain_imbalance_db') - t.iqGainImbalanceDb) < 0.05,
    phase: Math.abs(v('iq_phase_error_deg') - t.iqPhaseErrorDeg) < 0.3,
  };
  summary['reported-artefacts-near-truth'] = checks;
  console.log(`${Object.values(checks).every(Boolean) ? 'ok  ' : 'BAD '} reported artefacts near truth ${JSON.stringify(checks)}`);
  if (!Object.values(checks).every(Boolean)) ok = false;
}
writeFileSync(`${out}/selftest-summary.json`, `${JSON.stringify({ ok, scenarios: summary }, null, 1)}\n`);
console.log(ok ? 'SELFTEST PASS' : 'SELFTEST FAIL');
process.exit(ok ? 0 : 1);
