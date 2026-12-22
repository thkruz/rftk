/**
 * Clock-error map: the dongle's ppm error against broadcast references (ROUND2.md section 7).
 *
 * pnpm hw:clockmap -- [--atsc <file.cu8>:<centreHz>:<lowerEdgeHz> ...] [--fm <rec.sigmf-meta> ...] [--rate <Hz>] [--out <dir>]
 *
 * ATSC: an 8-VSB pilot sits 309.441 kHz above the lower channel edge. The first 2^22 samples go through the production tone estimator
 * (`measureToneFrequencies`, mean removed first as in tone.ts). ppm = -(f_measured - (f_pilot - f_centre)) / f_pilot x 1e6, the sign
 * convention of `tone_ppm` (TOLERANCES.md 9.1): positive means the dongle clock is fast.
 * FM: the harness (ts backend) measures the stereo pilot; ppm = -(f_pilot_measured / 19000 - 1) x 1e6 (a fast sample clock lowers every
 * demodulated frequency), and the carrier offset `cfo_hz` gives a second value, -cfo / f_station x 1e6.
 * Reference quality (primary text, checked against eCFR 2026-12-16; details in ROUND2.md section 10): no current FCC rule sets a
 * DTV pilot tolerance. 47 CFR 73.622(g)(1) (pilot 5.082138 MHz above the lower-adjacent analog visual carrier, +-3 Hz) applied to
 * offset-pilot stations only and was removed by FCC 21-111 (2021). 47 CFR 73.1545(c)(1) gives +-1000 Hz for a TV visual carrier
 * and does not name the DTV pilot. A/53 Part 2 pilot clause: not read (atsc.org 403). So ATSC pilots are NOT precise by rule; the
 * uncertainty basis is the spread across transmitters. 73.1545(b)(1): FM carrier +-2000 Hz.
 * What each reference is worth depends on its own frequency tolerance (ROUND2.md section 10); this script only measures. Receive-only.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { measureToneFrequencies } from '../../packages/dsp/src/measure-tones.js';
import { convertChunk, runHarness } from './harness.js';

const PILOT_OFFSET_HZ = 309_441;
const N_FIT = 1 << 22;

export interface AtscRow {
  kind: 'atsc';
  file: string;
  lowerEdgeHz: number;
  pilotHz: number;
  measuredOffsetHz: number;
  expectedOffsetHz: number;
  deviationHz: number;
  ppm: number;
  powerDbfs: number;
  detected: boolean;
}

export function atscPpm(measuredHz: number, expectedHz: number, pilotHz: number): number {
  return (-(measuredHz - expectedHz) / pilotHz) * 1e6;
}

function measureAtsc(file: string, centreHz: number, edgeHz: number, fs: number): AtscRow {
  const buf = readFileSync(file);
  const total = Math.floor(buf.length / 2);
  const n = Math.min(total, N_FIT);
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, 2 * n);
  const iq = new Float32Array(2 * n);
  const chunk = 1 << 20;
  for (let s0 = 0; s0 < n; s0 += chunk) {
    const c = Math.min(chunk, n - s0);
    iq.set(convertChunk('ts', bytes.subarray(2 * s0, 2 * (s0 + c))), 2 * s0);
  }
  let mi = 0;
  let mq = 0;
  for (let i = 0; i < n; i++) {
    mi += iq[2 * i] as number;
    mq += iq[2 * i + 1] as number;
  }
  mi /= n;
  mq /= n;
  for (let i = 0; i < n; i++) {
    iq[2 * i] = (iq[2 * i] as number) - mi;
    iq[2 * i + 1] = (iq[2 * i + 1] as number) - mq;
  }
  const m = measureToneFrequencies('ts', iq, 1, fs);
  const pilotHz = edgeHz + PILOT_OFFSET_HZ;
  const expected = pilotHz - centreHz;
  const measured = m.freqsHz[0] as number;
  return {
    kind: 'atsc',
    file: file.replace(/^.*[\\/]/, ''),
    lowerEdgeHz: edgeHz,
    pilotHz,
    measuredOffsetHz: measured,
    expectedOffsetHz: expected,
    deviationHz: measured - expected,
    ppm: atscPpm(measured, expected, pilotHz),
    powerDbfs: m.powersDbfs[0] as number,
    // A pilot line is accepted only within 3 kHz of its nominal place (a detection window only; no FCC rule bounds the pilot this tightly, see the header).
    detected: Math.abs(measured - expected) < 3000,
  };
}

export interface Stats {
  n: number;
  mean: number;
  sd: number;
  sem: number;
}
export function stats(v: number[]): Stats {
  const n = v.length;
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : Number.NaN;
  return { n, mean, sd, sem: sd / Math.sqrt(n) };
}
/** Least squares line y = a + b x with the standard errors of a and b. */
export function line(x: number[], y: number[]): { a: number; b: number; seA: number; seB: number } {
  const n = x.length;
  const mx = x.reduce((p, q) => p + q, 0) / n;
  const my = y.reduce((p, q) => p + q, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += ((x[i] as number) - mx) ** 2;
    sxy += ((x[i] as number) - mx) * ((y[i] as number) - my);
  }
  const b = sxy / sxx;
  const a = my - b * mx;
  let rss = 0;
  for (let i = 0; i < n; i++) rss += ((y[i] as number) - a - b * (x[i] as number)) ** 2;
  const s2 = rss / (n - 2);
  return { a, b, seA: Math.sqrt(s2 * (1 / n + (mx * mx) / sxx)), seB: Math.sqrt(s2 / sxx) };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const all = (flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1] as string] : []));
  const fs = Number(all('--rate')[0] ?? 2048000);
  const out = all('--out')[0] ?? 'validation/hw/out/clockmap';
  mkdirSync(out, { recursive: true });
  const atsc = all('--atsc').map((s) => {
    const f = s.split(':');
    const edge = Number(f.pop());
    const centre = Number(f.pop());
    return measureAtsc(f.join(':'), centre, edge, fs);
  });
  const fm = [];
  for (const meta of all('--fm')) {
    const rep = await runHarness({ meta, outDir: out, backends: ['ts'] });
    const v = (id: string) => rep.metrics.find((m) => m.id === id)?.values.ts ?? null;
    const station = rep.recording.channelHz ?? 0;
    const pf = v('pilot_frequency_hz');
    const cfo = v('cfo_hz');
    const sd = rep.metrics.find((m) => m.id === 'pilot_frequency_hz')?.sd1 ?? null;
    fm.push({
      kind: 'fm',
      name: rep.recording.name,
      stationHz: station,
      pilotHz: pf,
      pilotPpm: pf === null ? null : -(pf / 19000 - 1) * 1e6,
      pilotPpmSd: sd === null ? null : (sd / 19000) * 1e6,
      cfoHz: cfo,
      cfoPpm: cfo === null || station === 0 ? null : (-cfo / station) * 1e6,
    });
  }
  const det = atsc.filter((r) => r.detected);
  const summary: Record<string, unknown> = {};
  if (det.length >= 3) {
    summary.atscPpm = stats(det.map((r) => r.ppm));
    // Deviation in Hz against pilot frequency: a clock error is a line through the origin with slope -ppm; a fixed offset is the intercept.
    const l = line(
      det.map((r) => r.pilotHz / 1e6),
      det.map((r) => r.deviationHz),
    );
    summary.atscLine = {
      interceptHz: l.a,
      interceptSeHz: l.seA,
      slopeHzPerMHz: l.b,
      slopeSeHzPerMHz: l.seB,
      ppmFromSlope: -l.b,
      ppmSe: l.seB,
    };
    summary.atscLowVhf = stats(det.filter((r) => r.pilotHz < 100e6).map((r) => r.ppm));
    summary.atscUhf = stats(det.filter((r) => r.pilotHz > 400e6).map((r) => r.ppm));
  }
  const cfo = fm.flatMap((r) => (r.cfoPpm === null ? [] : [r.cfoPpm]));
  const pil = fm.flatMap((r) => (r.pilotPpm === null ? [] : [r.pilotPpm]));
  if (cfo.length >= 2) summary.fmCarrierPpm = stats(cfo);
  if (pil.length >= 2) summary.fmPilotPpm = stats(pil);
  writeFileSync(`${out}/clockmap.json`, `${JSON.stringify({ atsc, fm, summary }, null, 1)}\n`);
  for (const r of atsc)
    console.log(
      `atsc edge ${(r.lowerEdgeHz / 1e6).toFixed(3)} MHz: ${r.detected ? 'pilot' : 'NOT DETECTED'} dev ${r.deviationHz.toFixed(2)} Hz ppm ${r.ppm.toFixed(3)} power ${r.powerDbfs.toFixed(1)} dBFS`,
    );
  for (const r of fm)
    console.log(`fm ${r.name}: pilot ${r.pilotHz} Hz ppm ${r.pilotPpm?.toFixed(2)} cfo ${r.cfoHz} Hz carrier ppm ${r.cfoPpm?.toFixed(2)}`);
}

if (process.argv[1]?.endsWith('clockmap.ts')) await main();
