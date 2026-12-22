/**
 * Synthetic self-test of the tone harness (pnpm hw:tone-selftest, needs RFTK_PY).
 * Baseline: RTL-like tone recordings (four frequencies, a level ladder at one of them, a constant dongle clock error, a 45 dB image,
 * quantisation and DC) pass every graded check on every available backend, and both group checks (level sweep, ppm consistency) pass.
 * Mutations: wrong level step, a frequency off by 3 ppm, an injected image, an added spur. Each must fail its intended check and
 * only that check. Writes <out>/tone-selftest-summary.json; exit 0 only when every expectation holds.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { levelSweep, ppmConsistency, runTone, type ToneReport } from './tone.js';
import { synthesizeTone, type ToneSynthOptions, writeToneRecording } from './tone-synth.js';

const out = process.argv[2] ?? 'validation/hw/out/tone-selftest';
const py = process.env.RFTK_PY;
if (!py) {
  console.log('RFTK_PY is not set: tone self-test skipped');
  process.exit(0);
}
mkdirSync(out, { recursive: true });

const PPM = 12.3;
const TOP_DBFS = -15;
const OFFSET = 100_000;

interface Spec {
  name: string;
  mhz: number;
  relDb: number;
  extra?: Partial<ToneSynthOptions>;
  /** Amplitude actually produced differs from the commanded step by this many dB (wrong-step mutation). */
  stepError?: number;
}

async function record(s: Spec): Promise<ToneReport> {
  const toneHz = s.mhz * 1e6;
  const { bytes, truth, meta } = synthesizeTone({
    name: s.name,
    toneHz,
    centerHz: toneHz - OFFSET,
    seconds: 1,
    amplitudeDbfs: TOP_DBFS + s.relDb + (s.stepError ?? 0),
    ppm: PPM,
    noiseSigmaLsb: 0.8,
    dcILsb: 1.5,
    dcQLsb: -1,
    imageRejectionDb: 45,
    gainDb: 20.7,
    generatorLevelDbm: -15 + s.relDb,
    attenuationDb: 60,
    seed: 7 + Math.round(s.mhz) + Math.round(-s.relDb * 3),
    ...s.extra,
  });
  const path = writeToneRecording(`${out}/data`, s.name, bytes, meta, truth);
  return runTone({ meta: path, truth, python: py, outDir: out });
}

const failing = (r: ToneReport): string[] =>
  r.metrics.flatMap((m) => m.checks.filter((c) => c.status === 'fail').map((c) => `${m.id}:${c.name}`));

const ladder = [0, -1, -2, -5, -10, -20, -40];
const specs: Spec[] = [
  ...ladder.map((d) => ({ name: `f100-l${-d}`, mhz: 100, relDb: d })),
  ...[50, 145, 300].flatMap((mhz) => [0, -10].map((d) => ({ name: `f${mhz}-l${-d}`, mhz, relDb: d }))),
];
const scenarios: Record<string, { ok: boolean; detail?: unknown }> = {};
const base: ToneReport[] = [];
for (const s of specs) {
  console.log(`recording ${s.name}`);
  base.push(await record(s));
}
const backends = base[0]?.backends.ran ?? [];
const bad = base.filter((r) => r.summary.verdict !== 'pass');
scenarios['baseline-recordings'] = {
  ok: bad.length === 0 && backends.includes('ts'),
  detail: { backends, failing: bad.map((r) => [r.recording.name, failing(r)]) },
};
const ls = levelSweep(base);
const pc = ppmConsistency(base);
scenarios['baseline-level-sweep'] = { ok: ls.status === 'pass', detail: ls.groups };
scenarios['baseline-ppm-consistency'] = { ok: pc.status === 'pass', detail: pc.groups };

const swap = (name: string, r: ToneReport): ToneReport[] => base.map((b) => (b.recording.name === name ? r : b));
{
  const r = await record({ name: 'mut-level-step', mhz: 100, relDb: -10, stepError: -3 });
  const g = levelSweep(swap('f100-l10', r));
  scenarios['mutation-wrong-level-step'] = { ok: g.status === 'fail' && r.summary.verdict === 'pass', detail: g.groups };
}
{
  const r = await record({ name: 'mut-ppm', mhz: 145, relDb: 0, extra: { ppm: PPM + 3 } });
  // truth keeps the mutated ppm so the recording itself is consistent; only the cross-frequency check can see it
  const g = ppmConsistency(swap('f145-l0', r));
  scenarios['mutation-frequency-3ppm'] = { ok: g.status === 'fail' && r.summary.verdict === 'pass', detail: g.groups };
}
{
  const r = await record({ name: 'mut-image', mhz: 100, relDb: 0, extra: { imageRejectionDb: 20 } });
  const f = failing(r);
  scenarios['mutation-image-injected'] = { ok: f.length === 1 && f[0]?.startsWith('image_rejection_db:acceptance') === true, detail: f };
}
{
  const r = await record({ name: 'mut-spur', mhz: 100, relDb: 0, extra: { spur: { offsetHz: 300_000, dbc: 25 } } });
  const f = failing(r);
  scenarios['mutation-spur-added'] = { ok: f.length === 1 && f[0]?.startsWith('sfdr_db:acceptance') === true, detail: f };
}
const ok = Object.values(scenarios).every((s) => s.ok);
writeFileSync(`${out}/tone-selftest-summary.json`, `${JSON.stringify({ ok, scenarios }, null, 1)}\n`);
for (const [k, v] of Object.entries(scenarios)) console.log(`${v.ok ? 'ok  ' : 'FAIL'} ${k}`);
process.exit(ok ? 0 : 1);
