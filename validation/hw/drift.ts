/**
 * Overnight drift: one analysis record per pair of short recordings (a broadcast FM channel and a quiet frequency), and a summary over
 * the records. The capture loop itself is a few lines of shell around `rtl_sdr` (ROUND2.md section 8); this file only analyses.
 *
 * pnpm hw:drift -- analyse --fm <fm.cu8> --quiet <quiet.cu8> --fm-centre <Hz> --fm-channel <Hz> --quiet-centre <Hz> --gain <dB>
 *                          [--rate <Hz>] [--time <ISO>] [--append <records.jsonl>] [--work <dir>]
 * pnpm hw:drift -- summary <records.jsonl> [--out <summary.md>]
 *
 * Record fields: time, wall seconds since the first record, from the quiet recording the noise PSD (dBFS/Hz), the DC spike (dB) and the DC
 * offsets, from the FM recording the channel power (dBFS), the stereo pilot frequency and deviation, and two clock-error values:
 * `pilotPpm` = -(f_pilot / 19000 - 1) x 1e6 and `carrierPpm` = -cfo / f_station x 1e6 (sign: positive means a fast dongle clock). The
 * RTL-SDR has no temperature readout, so wall time is the only drift axis; the noise PSD is the nearest thing to a front-end thermal proxy.
 * Receive-only.
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runHarness } from './harness.js';

export interface DriftRecord {
  time: string;
  noisePsdDbfsHz: number | null;
  quietDcSpikeDb: number | null;
  quietDcI: number | null;
  quietDcQ: number | null;
  fmChannelPowerDbfs: number | null;
  fmPilotHz: number | null;
  fmPilotDevHz: number | null;
  fmDcSpikeDb: number | null;
  pilotPpm: number | null;
  carrierPpm: number | null;
  /** Predicted one-recording standard deviations of the three headline values (TOLERANCES.md section 10). */
  sd1: { noisePsdDbfsHz: number | null; fmChannelPowerDbfs: number | null; pilotHz: number | null };
}

async function analyseOne(
  file: string,
  kind: 'noise' | 'fm',
  centreHz: number,
  channelHz: number | null,
  gain: number,
  rate: number,
  work: string,
) {
  mkdirSync(work, { recursive: true });
  const base = `drift-${kind}`;
  copyFileSync(file, join(work, `${base}.sigmf-data`));
  const meta = {
    global: {
      'core:datatype': 'cu8',
      'core:sample_rate': rate,
      'core:version': '1.0.0',
      'core:hw': 'RTL-SDR',
      'core:description': `drift ${kind}`,
      'rftk:kind': kind,
      'rftk:tuner_gain_db': gain,
      ...(channelHz === null ? {} : { 'rftk:channel_hz': channelHz }),
    },
    captures: [{ 'core:sample_start': 0, 'core:frequency': centreHz }],
    annotations: [],
  };
  const metaPath = join(work, `${base}.sigmf-meta`);
  writeFileSync(metaPath, JSON.stringify(meta));
  try {
    const rep = await runHarness({ meta: metaPath, outDir: work, backends: ['ts'] });
    const m = (id: string) => rep.metrics.find((x) => x.id === id);
    const v = (id: string): number | null => m(id)?.values.ts ?? null;
    return { v, sd: (id: string): number | null => m(id)?.sd1 ?? null };
  } finally {
    for (const ext of ['sigmf-data', 'sigmf-meta', 'report.json', 'report.md', 'ref.json', 'refcfg.json'])
      rmSync(join(work, `${base}.${ext}`), { force: true });
  }
}

export async function analysePair(o: {
  fm: string;
  quiet: string;
  fmCentreHz: number;
  fmChannelHz: number;
  quietCentreHz: number;
  gain: number;
  rate: number;
  time: string;
  work: string;
}): Promise<DriftRecord> {
  const q = await analyseOne(o.quiet, 'noise', o.quietCentreHz, null, o.gain, o.rate, o.work);
  const f = await analyseOne(o.fm, 'fm', o.fmCentreHz, o.fmChannelHz, o.gain, o.rate, o.work);
  const pf = f.v('pilot_frequency_hz');
  const cfo = f.v('cfo_hz');
  return {
    time: o.time,
    noisePsdDbfsHz: q.v('noise_psd_dbfs_hz'),
    quietDcSpikeDb: q.v('dc_spike_db'),
    quietDcI: q.v('dc_i'),
    quietDcQ: q.v('dc_q'),
    fmChannelPowerDbfs: f.v('channel_power_dbfs'),
    fmPilotHz: pf,
    fmPilotDevHz: f.v('pilot_deviation_hz'),
    fmDcSpikeDb: f.v('dc_spike_db'),
    pilotPpm: pf === null ? null : -(pf / 19000 - 1) * 1e6,
    carrierPpm: cfo === null ? null : (-cfo / o.fmChannelHz) * 1e6,
    sd1: { noisePsdDbfsHz: q.sd('noise_psd_dbfs_hz'), fmChannelPowerDbfs: f.sd('channel_power_dbfs'), pilotHz: f.sd('pilot_frequency_hz') },
  };
}

// ---------------------------------------------------------------- summary

const FIELDS: [keyof DriftRecord, string][] = [
  ['noisePsdDbfsHz', 'noise PSD (dBFS/Hz)'],
  ['quietDcSpikeDb', 'DC spike, quiet (dB)'],
  ['quietDcI', 'DC I, quiet (FS)'],
  ['quietDcQ', 'DC Q, quiet (FS)'],
  ['fmChannelPowerDbfs', 'FM channel power (dBFS)'],
  ['fmPilotHz', 'pilot frequency (Hz)'],
  ['fmPilotDevHz', 'pilot deviation (Hz)'],
  ['pilotPpm', 'ppm from the stereo pilot'],
  ['carrierPpm', 'ppm from the FM carrier'],
];

/** Least squares slope of y on t with its standard error. */
export function slope(t: number[], y: number[]): { slope: number; se: number } {
  const n = t.length;
  const mt = t.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let stt = 0;
  let sty = 0;
  for (let i = 0; i < n; i++) {
    stt += ((t[i] as number) - mt) ** 2;
    sty += ((t[i] as number) - mt) * ((y[i] as number) - my);
  }
  const b = sty / stt;
  let rss = 0;
  for (let i = 0; i < n; i++) rss += ((y[i] as number) - my - b * ((t[i] as number) - mt)) ** 2;
  return { slope: b, se: n > 2 ? Math.sqrt(rss / (n - 2) / stt) : Number.NaN };
}

export function summarise(records: DriftRecord[]): string {
  const t0 = Date.parse(records[0]?.time ?? '');
  const hours = records.map((r) => (Date.parse(r.time) - t0) / 3.6e6);
  const L = [
    `Records: ${records.length}, from ${records[0]?.time} to ${records[records.length - 1]?.time} (${(hours[hours.length - 1] ?? 0).toFixed(2)} h).`,
    '',
    '| metric | n | mean | sd | min | max | trend per hour | trend se | first / last third mean |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const [key, label] of FIELDS) {
    const t: number[] = [];
    const y: number[] = [];
    records.forEach((r, i) => {
      const x = r[key];
      if (typeof x === 'number' && Number.isFinite(x)) {
        t.push(hours[i] as number);
        y.push(x);
      }
    });
    if (y.length < 3) {
      L.push(`| ${label} | ${y.length} | | | | | | | |`);
      continue;
    }
    const n = y.length;
    const mean = y.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(y.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
    const s = slope(t, y);
    const third = Math.max(1, Math.floor(n / 3));
    const avg = (a: number[]) => a.reduce((p, q) => p + q, 0) / a.length;
    const f = (x: number) => (Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-3 && x !== 0) ? x.toExponential(3) : x.toFixed(4));
    L.push(
      `| ${label} | ${n} | ${f(mean)} | ${f(sd)} | ${f(Math.min(...y))} | ${f(Math.max(...y))} | ${f(s.slope)} | ${f(s.se)} | ${f(avg(y.slice(0, third)))} / ${f(avg(y.slice(-third)))} |`,
    );
  }
  const sdPred = records.map((r) => r.sd1.noisePsdDbfsHz).filter((x): x is number => x !== null);
  if (sdPred.length > 0)
    L.push(
      '',
      `Predicted one-recording sd of the noise PSD: ${(sdPred.reduce((a, b) => a + b, 0) / sdPred.length).toExponential(2)} dB (compare the sd column).`,
    );
  return `${L.join('\n')}\n`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
  const cmd = args[0];
  const opt = (flag: string) => {
    const i = args.indexOf(flag);
    return i < 0 ? undefined : args[i + 1];
  };
  if (cmd === 'analyse') {
    const need = (flag: string) => {
      const x = opt(flag);
      if (x === undefined) throw new Error(`missing ${flag}`);
      return x;
    };
    const rec = await analysePair({
      fm: need('--fm'),
      quiet: need('--quiet'),
      fmCentreHz: Number(need('--fm-centre')),
      fmChannelHz: Number(need('--fm-channel')),
      quietCentreHz: Number(need('--quiet-centre')),
      gain: Number(need('--gain')),
      rate: Number(opt('--rate') ?? 2048000),
      time: opt('--time') ?? new Date().toISOString(),
      work: opt('--work') ?? 'validation/hw/out/drift-work',
    });
    const line = JSON.stringify(rec);
    const out = opt('--append');
    if (out) appendFileSync(out, `${line}\n`);
    console.log(line);
  } else if (cmd === 'summary') {
    const file = args[1];
    if (!file || !existsSync(file)) throw new Error('usage: hw:drift -- summary <records.jsonl> [--out <summary.md>]');
    const records = readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as DriftRecord);
    if (records.length === 0) throw new Error('no records');
    const text = summarise(records);
    const out = opt('--out');
    if (out) writeFileSync(out, text);
    console.log(text);
  } else {
    console.error('usage: hw:drift -- analyse ... | summary <records.jsonl>');
    process.exit(2);
  }
}

if (process.argv[1]?.endsWith('drift.ts')) await main();
