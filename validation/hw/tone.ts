/**
 * Hardware validation harness, round 2: single-tone (CW) recordings from an RTL-SDR fed by a signal generator over cable.
 * Production values come from the rftk DSP API on every backend (`measureToneFrequencies`, the spectrum Pipeline); the independent NumPy
 * reference is validation/hw/reference/toneref.py. Definitions, the derivation of every tolerance and the stated assumptions about the
 * generator: validation/hw/TOLERANCES.md section 9. The generator is NOT a calibrated reference: no check here uses its absolute level or
 * frequency; only level steps, frequency consistency across settings, image rejection, spurs and headroom are graded.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BackendId } from '@rftk/dsp-types';
import { measureToneFrequencies } from '../../packages/dsp/src/measure-tones.js';
import {
  type Check,
  convertChunk,
  fftNumericRel,
  type Group,
  loadBackends,
  type MetricResult,
  pipelineSpectrum,
  type Status,
} from './harness.js';
import type { ToneTruth } from './tone-synth.js';

const here = dirname(fileURLToPath(import.meta.url));
const EPS64 = 2 ** -53;

export interface ToneConfig {
  /** Production Welch segment length. */
  nSeg: number;
  /** Largest number of samples used by the frequency / amplitude fit (the first ones of the recording). */
  nFitMax: number;
  /** A line is the sum of 2 lineHalf + 1 bins. */
  lineHalf: number;
  /** Bins each side of the tone, its image and DC that are excluded from the noise estimate and the spur search. */
  exclHalf: number;
  kSigma: number;
  /** Acceptance: image rejection at least this many dB (assumption, TOLERANCES.md 9.6). */
  minImageRejectionDb: number;
  /** Acceptance: SFDR at least this many dB (assumption). */
  minSfdrDb: number;
  /** Acceptance: fraction of bytes equal to 0 or 255 at most this (headroom). */
  maxClipFraction: number;
  /** Assumed generator step linearity (labelled assumption, pending measurement): constant part, dB. */
  stepAllowBaseDb: number;
  /** Assumed generator step linearity: fraction of the commanded step, dB per dB. */
  stepAllowPerDb: number;
  /** Assumed drift of the dongle clock between recordings, ppm. */
  clockDriftPpm: number;
  /** Assumed frequency programming granularity of the two synthesisers, Hz (added once, converted to ppm per recording). */
  synthGranularityHz: number;
}

export const TONE_CONFIG: ToneConfig = {
  nSeg: 4096,
  nFitMax: 1 << 22,
  lineHalf: 5,
  exclHalf: 10,
  kSigma: 5,
  minImageRejectionDb: 30,
  minSfdrDb: 35,
  maxClipFraction: 1e-4,
  stepAllowBaseDb: 0.3,
  stepAllowPerDb: 0.03,
  clockDriftPpm: 0.3,
  synthGranularityHz: 10,
};

export interface ToneRecording {
  name: string;
  fs: number;
  centerHz: number;
  toneHz: number;
  levelDbm: number;
  attenuationDb: number;
  gainDb: number;
  hw: string;
  description: string;
  bytes: Uint8Array;
  dataPath: string;
  sha256: string;
}

export function readToneRecording(metaPath: string): ToneRecording {
  const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
  const g = meta.global ?? {};
  if (g['core:datatype'] !== 'cu8') throw new Error(`core:datatype must be cu8, got ${String(g['core:datatype'])}`);
  if (g['rftk:kind'] !== 'tone') throw new Error("rftk:kind must be 'tone'");
  const num = (k: string): number => {
    const v = Number(g[k]);
    if (!Number.isFinite(v)) throw new Error(`${k} missing`);
    return v;
  };
  const dataPath = metaPath.replace(/\.sigmf-meta$/, '.sigmf-data');
  if (!existsSync(dataPath)) throw new Error(`data file next to the metadata not found: ${basename(dataPath)}`);
  const buf = readFileSync(dataPath);
  const cap = (meta.captures ?? [])[0] ?? {};
  return {
    name: basename(dataPath).replace(/\.sigmf-data$/, ''),
    fs: num('core:sample_rate'),
    centerHz: Number(cap['core:frequency'] ?? 0),
    toneHz: num('rftk:tone_hz'),
    levelDbm: num('rftk:generator_level_dbm'),
    attenuationDb: num('rftk:attenuation_db'),
    gainDb: num('rftk:tuner_gain_db'),
    hw: String(g['core:hw'] ?? ''),
    description: String(g['core:description'] ?? ''),
    bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength - (buf.byteLength % 2)),
    dataPath,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
}

// ---------------------------------------------------------------- spectral post-processing (mirrors reference/toneref.py)

export interface SpectralTone {
  noiseTotalDbfs: number;
  noiseBin: number;
  toneLine: number;
  imageLine: number;
  spurLine: number;
  spurHz: number;
  toneLineDbfs: number;
  imageRejectionDb: number;
  sfdrDb: number;
  snrDb: number;
}

const db10 = (x: number) => 10 * Math.log10(Math.max(x, 1e-30));

/** Noise, tone, image and spur lines of a linear Welch spectrum `p` (P_k as in TOLERANCES.md section 1) with the tone at `fCps`. */
export function spectralTone(p: Float64Array, enbw: number, n: number, fs: number, fCps: number, cfg: ToneConfig): SpectralTone {
  const kt = (((Math.round(fCps * n) % n) + n) % n) as number;
  const ki = (n - kt) % n;
  const excl = new Uint8Array(n);
  for (const c of [kt, ki, 0]) for (let j = -cfg.exclHalf; j <= cfg.exclHalf; j++) excl[(((c + j) % n) + n) % n] = 1;
  const rest: number[] = [];
  for (let k = 0; k < n; k++) if (!excl[k]) rest.push(p[k] as number);
  const sorted = Float64Array.from(rest).sort();
  const h = sorted.length >> 1;
  const nb = sorted.length % 2 ? (sorted[h] as number) : ((sorted[h - 1] as number) + (sorted[h] as number)) / 2;
  const w = 2 * cfg.lineHalf + 1;
  const line = (k: number): number => {
    let s = 0;
    for (let j = -cfg.lineHalf; j <= cfg.lineHalf; j++) s += p[(((k + j) % n) + n) % n] as number;
    return s - w * nb;
  };
  let best = Number.NEGATIVE_INFINITY;
  let bestK = 0;
  for (let k = 0; k < n; k++) {
    if (excl[k]) continue;
    const v = line(k);
    if (v > best) {
      best = v;
      bestK = k;
    }
  }
  const tone = line(kt) / enbw;
  const img = line(ki) / enbw;
  const spur = Math.max(best, 1e-30) / enbw;
  const noiseTotal = (nb * n) / enbw;
  return {
    noiseTotalDbfs: db10(noiseTotal),
    noiseBin: nb,
    toneLine: tone,
    imageLine: img,
    spurLine: spur,
    spurHz: ((bestK < n / 2 ? bestK : bestK - n) * fs) / n,
    toneLineDbfs: db10(tone),
    imageRejectionDb: db10(tone) - db10(img),
    sfdrDb: db10(tone) - db10(spur),
    snrDb: db10(tone) - db10(noiseTotal),
  };
}

// ---------------------------------------------------------------- production

export interface ToneProduction {
  backend: BackendId;
  freqHz: number;
  powerDbfs: number;
  converged: boolean;
  spec: SpectralTone;
  enbw: number;
  frames: number;
}

function fitSamples(backend: BackendId, bytes: Uint8Array, count: number): Float32Array {
  const out = new Float32Array(2 * count);
  const chunk = 1 << 20;
  for (let s0 = 0; s0 < count; s0 += chunk) {
    const c = Math.min(chunk, count - s0);
    out.set(convertChunk(backend, bytes.subarray(2 * s0, 2 * (s0 + c))), 2 * s0);
  }
  // Remove the mean (the RTL DC spike): a weak tone can sit below it, and the estimator takes the strongest line. Mean in f64.
  let mi = 0;
  let mq = 0;
  for (let i = 0; i < count; i++) {
    mi += out[2 * i] as number;
    mq += out[2 * i + 1] as number;
  }
  mi /= count;
  mq /= count;
  for (let i = 0; i < count; i++) {
    out[2 * i] = (out[2 * i] as number) - mi;
    out[2 * i + 1] = (out[2 * i + 1] as number) - mq;
  }
  return out;
}

function production(backend: BackendId, rec: ToneRecording, cfg: ToneConfig): ToneProduction {
  const total = rec.bytes.length / 2;
  const nFit = Math.min(total, cfg.nFitMax);
  const iq = fitSamples(backend, rec.bytes, nFit);
  const m = measureToneFrequencies(backend, iq, 1, rec.fs);
  const frames = Math.floor(total / cfg.nSeg);
  const sp = pipelineSpectrum(backend, rec.bytes, rec.fs, 'blackman-harris-4', cfg.nSeg, frames);
  const fCps = (m.freqsHz[0] as number) / rec.fs;
  return {
    backend,
    freqHz: m.freqsHz[0] as number,
    powerDbfs: m.powersDbfs[0] as number,
    converged: m.converged,
    spec: spectralTone(sp.p, sp.enbw, cfg.nSeg, rec.fs, fCps, cfg),
    enbw: sp.enbw,
    frames,
  };
}

interface ToneRef {
  fit: { freq_hz: number; amp_dbfs: number; samples: number };
  spectrum: Record<string, number>;
  independent: { image_dbfs: number; image_rejection_db: number; sigma2: number };
  clipped_fraction: number;
}

function runReference(python: string, rec: ToneRecording, cfg: ToneConfig, outDir: string): ToneRef {
  const c = {
    data: rec.dataPath,
    fs: rec.fs,
    n_seg: cfg.nSeg,
    n_fit: cfg.nFitMax,
    line_half: cfg.lineHalf,
    excl_half: cfg.exclHalf,
  };
  const cfgPath = `${outDir}/${rec.name}.refcfg.json`;
  const outPath = `${outDir}/${rec.name}.ref.json`;
  writeFileSync(cfgPath, JSON.stringify(c));
  const r = spawnSync(python, ['-I', `${here}/reference/toneref.py`, '--config', cfgPath, '--out', outPath], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  if (r.status !== 0) throw new Error(`reference failed: ${String(r.stderr).slice(-400)}`);
  return JSON.parse(readFileSync(outPath, 'utf8')) as ToneRef;
}

// ---------------------------------------------------------------- statistics (TOLERANCES.md section 9.2)

/** dB size of a relative power deviation t, worst of the two directions. */
export const relDb = (t: number) => Math.max(Math.abs(db10(1 + t)), Math.abs(db10(Math.max(1 - t, 1e-12))));

/** Binary correlation factor of neighbouring Blackman-Harris-4 periodogram bins, from the power correlation of the window. */
export function bhBinCorr(n = 4096): number {
  const w = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const t = (2 * Math.PI * k) / n;
    w[k] = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
  }
  let s2 = 0;
  for (const v of w) s2 += v * v;
  let c = 1;
  for (let m = 1; m <= 4; m++) {
    let re = 0;
    let im = 0;
    for (let k = 0; k < n; k++) {
      const v = (w[k] as number) ** 2;
      re += v * Math.cos((2 * Math.PI * m * k) / n);
      im += v * Math.sin((2 * Math.PI * m * k) / n);
    }
    c += 2 * ((re * re + im * im) / (s2 * s2));
  }
  return c;
}
const BIN_CORR = bhBinCorr();

export interface ToneStats {
  /** Cramer-Rao standard deviation of the tone frequency, Hz. */
  sdFreqHz: number;
  /** Standard deviation of the fitted tone power, dB. */
  sdPowerDb: number;
  /** Relative standard deviation of a spectral line of power `pLine` (FS^2) over `frames` segments. */
  lineRelSd: (pLine: number) => number;
  /** Relative standard deviation of the median noise bin. */
  noiseRelSd: number;
  /** Complex noise power per sample (FS^2, flat-equivalent). */
  sigma2: number;
  nFit: number;
}

export function toneStats(ts: ToneProduction, fs: number, nFit: number, cfg: ToneConfig): ToneStats {
  const pt = 10 ** (ts.powerDbfs / 10);
  const sigma2 = (ts.spec.noiseBin * cfg.nSeg) / ts.enbw;
  const sdF = (fs / (2 * Math.PI)) * Math.sqrt((6 * sigma2) / (pt * nFit * (nFit * nFit - 1)));
  const sdPowerDb = (20 / Math.LN10) * Math.sqrt(sigma2 / (2 * nFit * pt));
  const w = 2 * cfg.lineHalf + 1;
  const lineRelSd = (pLine: number): number => {
    const x = ts.spec.noiseBin / (Math.max(pLine, 1e-30) * ts.enbw);
    return Math.sqrt((2 * x + w * BIN_CORR * x * x) / ts.frames);
  };
  const nBins = cfg.nSeg - 3 * (2 * cfg.exclHalf + 1);
  const noiseRelSd = 1.2533 * Math.sqrt(BIN_CORR / (ts.frames * nBins));
  return { sdFreqHz: sdF, sdPowerDb, lineRelSd, noiseRelSd, sigma2, nFit };
}

// ---------------------------------------------------------------- report

export interface ToneReport {
  schema: 'rftk-hw-tone-report/1';
  recording: Omit<ToneRecording, 'bytes' | 'dataPath'> & { samples: number };
  config: ToneConfig;
  backends: { ran: string[]; notRun: Record<string, string> };
  reference: { ran: boolean; reason?: string };
  truth: boolean;
  /** Values of the production TypeScript backend that the group checks use. */
  summaryValues: {
    freqHz: number;
    ppm: number;
    powerDbfs: number;
    sdFreqHz: number;
    sdPowerDb: number;
    imageRejectionDb: number;
    sfdrDb: number;
  };
  stats: { sdFreqHz: number; sdPowerDb: number; sigma2: number; nFit: number };
  metrics: MetricResult[];
  summary: { pass: number; fail: number; na: number; reported: number; verdict: 'pass' | 'fail' };
}

const ppmOf = (freqHz: number, rec: { toneHz: number; centerHz: number }): number =>
  (-(freqHz - (rec.toneHz - rec.centerHz)) / rec.toneHz) * 1e6;

export interface ToneOptions {
  meta: string;
  truth?: ToneTruth | undefined;
  python: string | undefined;
  outDir: string;
  config?: Partial<ToneConfig>;
  backends?: BackendId[];
}

export async function runTone(o: ToneOptions): Promise<ToneReport> {
  const cfg: ToneConfig = { ...TONE_CONFIG, ...o.config };
  const rec = readToneRecording(o.meta);
  mkdirSync(o.outDir, { recursive: true });
  const { ready, notRun } = await loadBackends(o.backends ?? ['ts', 'wasm', 'wasm-simd', 'native']);
  const prod = new Map<BackendId, ToneProduction>();
  for (const b of ready) prod.set(b, production(b, rec, cfg));
  const ts = prod.get('ts') as ToneProduction;
  const ref = o.python ? runReference(o.python, rec, cfg, o.outDir) : null;
  const total = rec.bytes.length / 2;
  const nFit = Math.min(total, cfg.nFitMax);
  const st = toneStats(ts, rec.fs, nFit, cfg);
  const K = cfg.kSigma;
  const numFreq = nFit * EPS64 * rec.fs;
  const sp = ts.spec;
  const totalPower = 10 ** (ts.powerDbfs / 10) + st.sigma2 + 1e-12;
  const numRel = (pMean: number) => fftNumericRel(totalPower, cfg.nSeg, Math.max(pMean, 1e-30));
  const numDb = (pMean: number, amp = 1) => relDb(amp * numRel(pMean));

  const metrics: MetricResult[] = [];
  const add = (
    id: string,
    unit: string,
    values: Record<string, number | null>,
    checks: Check[],
    opts: { naReason?: string } = {},
  ): void => {
    const graded = checks.filter((c) => c.status !== 'na' && c.status !== 'reported');
    const status: Status = opts.naReason ? 'na' : graded.some((c) => c.status === 'fail') ? 'fail' : graded.length ? 'pass' : 'reported';
    metrics.push({ id, unit, status, ...(opts.naReason ? { naReason: opts.naReason } : {}), values, checks });
  };
  const chk = (group: Group, name: string, against: string, a: number, b: number, tol: number, rule: string): Check => {
    const diff = Math.abs(a - b);
    return { group, name, against, status: diff <= tol ? 'pass' : 'fail', diff, tol, rule };
  };
  const others = [...prod.values()].filter((p) => p.backend !== 'ts');
  const perBackend = (f: (p: ToneProduction) => number): Record<string, number | null> =>
    Object.fromEntries([...prod.entries()].map(([b, p]) => [b, f(p)]));
  const truth = o.truth;

  // frequency
  {
    const checks: Check[] = [];
    for (const p of others)
      checks.push(
        chk('backend-vs-ts', `${p.backend} vs ts`, p.backend, p.freqHz, ts.freqHz, K * st.sdFreqHz + numFreq, 'K sd_CRLB + N eps64 fs'),
      );
    if (ref)
      checks.push(
        chk(
          'reference-independent',
          'periodogram maximum',
          'numpy',
          ref.fit.freq_hz,
          ts.freqHz,
          K * st.sdFreqHz + 2 * numFreq,
          'K sd_CRLB + 2 N eps64 fs',
        ),
      );
    if (truth) checks.push(chk('truth', 'generator offset', 'truth', truth.offsetHz, ts.freqHz, K * st.sdFreqHz, 'K sd_CRLB'));
    add(
      'tone_freq_hz',
      'Hz',
      { ...perBackend((p) => p.freqHz), reference: ref?.fit.freq_hz ?? null, truth: truth?.offsetHz ?? null },
      checks,
    );
  }
  // ppm
  {
    const checks: Check[] = [];
    const sdPpm = (st.sdFreqHz / rec.toneHz) * 1e6;
    if (ref)
      checks.push(
        chk(
          'reference-independent',
          'periodogram maximum',
          'numpy',
          ppmOf(ref.fit.freq_hz, rec),
          ppmOf(ts.freqHz, rec),
          ((K * st.sdFreqHz + 2 * numFreq) / rec.toneHz) * 1e6,
          'K sd_CRLB / f',
        ),
      );
    if (truth) checks.push(chk('truth', 'injected clock error', 'truth', truth.ppm, ppmOf(ts.freqHz, rec), K * sdPpm, 'K sd_CRLB / f'));
    add(
      'tone_ppm',
      'ppm',
      { ...perBackend((p) => ppmOf(p.freqHz, rec)), reference: ref ? ppmOf(ref.fit.freq_hz, rec) : null, truth: truth?.ppm ?? null },
      checks,
    );
  }
  // power (least squares)
  {
    const checks: Check[] = [];
    for (const p of others)
      checks.push(
        chk('backend-vs-ts', `${p.backend} vs ts`, p.backend, p.powerDbfs, ts.powerDbfs, K * st.sdPowerDb + 1e-6, 'K sd + numeric'),
      );
    if (ref)
      checks.push(
        chk(
          'reference-independent',
          'periodogram amplitude',
          'numpy',
          ref.fit.amp_dbfs,
          ts.powerDbfs,
          K * st.sdPowerDb + 1e-6,
          'K sd + numeric',
        ),
      );
    if (truth)
      checks.push(
        chk(
          'truth',
          'synthetic amplitude',
          'truth',
          truth.amplitudeDbfs,
          ts.powerDbfs,
          K * st.sdPowerDb + 0.005,
          'K sd + 0.005 dB (quantisation)',
        ),
      );
    add(
      'tone_power_dbfs',
      'dBFS',
      { ...perBackend((p) => p.powerDbfs), reference: ref?.fit.amp_dbfs ?? null, truth: truth?.amplitudeDbfs ?? null },
      checks,
    );
  }
  // spectral line power, consistency with the fit
  {
    const checks: Check[] = [];
    const tolRel = K * st.lineRelSd(sp.toneLine);
    checks.push(
      chk(
        'consistency',
        'spectral line vs least-squares fit',
        'fit',
        sp.toneLineDbfs,
        ts.powerDbfs,
        relDb(tolRel) + 0.005,
        'K sd_line (cross + noise terms) + 0.005 dB truncation',
      ),
    );
    for (const p of others)
      checks.push(
        chk(
          'backend-vs-ts',
          `${p.backend} vs ts`,
          p.backend,
          p.spec.toneLineDbfs,
          sp.toneLineDbfs,
          2 * numDb((sp.toneLine / (2 * cfg.lineHalf + 1)) * ts.enbw),
          'f32 FFT bound',
        ),
      );
    if (ref)
      checks.push(
        chk(
          'reference-matched',
          'same estimator',
          'numpy',
          ref.spectrum.tone_line_dbfs as number,
          sp.toneLineDbfs,
          numDb((sp.toneLine * ts.enbw) / (2 * cfg.lineHalf + 1)),
          'f32 FFT bound',
        ),
      );
    add('tone_line_dbfs', 'dBFS', { ...perBackend((p) => p.spec.toneLineDbfs), reference: ref?.spectrum.tone_line_dbfs ?? null }, checks);
  }
  // noise
  {
    const checks: Check[] = [];
    for (const p of others)
      checks.push(
        chk(
          'backend-vs-ts',
          `${p.backend} vs ts`,
          p.backend,
          p.spec.noiseTotalDbfs,
          sp.noiseTotalDbfs,
          2 * numDb(sp.noiseBin),
          'f32 FFT bound',
        ),
      );
    if (ref)
      checks.push(
        chk(
          'reference-matched',
          'same estimator',
          'numpy',
          ref.spectrum.noise_total_dbfs as number,
          sp.noiseTotalDbfs,
          numDb(sp.noiseBin),
          'f32 FFT bound',
        ),
      );
    if (truth) {
      const lsb = 1 / 127.5;
      const tv = 2 * (truth.noiseSigmaLsb ** 2 + 1 / 12) * lsb * lsb;
      checks.push(
        chk(
          'truth',
          'synthetic noise power',
          'truth',
          db10(tv),
          sp.noiseTotalDbfs,
          relDb(K * st.noiseRelSd) + 0.02,
          'K sd_median + 0.02 dB (window shape)',
        ),
      );
    }
    add(
      'noise_total_dbfs',
      'dBFS',
      { ...perBackend((p) => p.spec.noiseTotalDbfs), reference: ref?.spectrum.noise_total_dbfs ?? null },
      checks,
    );
  }
  // SNR
  {
    const checks: Check[] = [];
    for (const p of others)
      checks.push(chk('backend-vs-ts', `${p.backend} vs ts`, p.backend, p.spec.snrDb, sp.snrDb, 4 * numDb(sp.noiseBin), 'f32 FFT bound'));
    if (ref)
      checks.push(
        chk(
          'reference-matched',
          'same estimator',
          'numpy',
          ref.spectrum.snr_db as number,
          sp.snrDb,
          2 * numDb(sp.noiseBin),
          'f32 FFT bound',
        ),
      );
    add('snr_db', 'dB', { ...perBackend((p) => p.spec.snrDb), reference: ref?.spectrum.snr_db ?? null }, checks);
  }
  // image rejection
  {
    const checks: Check[] = [];
    const wl = 2 * cfg.lineHalf + 1;
    const imgTol = relDb(K * Math.hypot(st.lineRelSd(Math.max(sp.imageLine, 1e-30)), st.lineRelSd(sp.toneLine)));
    const imgPw = Math.max(sp.imageLine, 1e-30);
    const amp = 1 + (wl * sp.noiseBin) / (imgPw * ts.enbw);
    for (const p of others)
      checks.push(
        chk(
          'backend-vs-ts',
          `${p.backend} vs ts`,
          p.backend,
          p.spec.imageRejectionDb,
          sp.imageRejectionDb,
          4 * numDb(sp.noiseBin, amp),
          'f32 FFT bound',
        ),
      );
    if (ref) {
      checks.push(
        chk(
          'reference-matched',
          'same estimator',
          'numpy',
          ref.spectrum.image_rejection_db as number,
          sp.imageRejectionDb,
          2 * numDb(sp.noiseBin, amp),
          'f32 FFT bound',
        ),
      );
      const si = Math.sqrt((ref.independent.sigma2 / nFit) ** 2 + (2 * imgPw * ref.independent.sigma2) / nFit);
      const rel = Math.hypot(si / imgPw, st.lineRelSd(imgPw));
      checks.push(
        chk(
          'reference-independent',
          'exact periodogram at -f',
          'numpy',
          ref.independent.image_rejection_db,
          sp.imageRejectionDb,
          relDb(K * rel) + relDb(K * st.lineRelSd(sp.toneLine)),
          'K sqrt(sd_dtft^2 + sd_line^2)',
        ),
      );
    }
    if (truth?.imageRejectionDb != null)
      checks.push(chk('truth', 'injected image', 'truth', truth.imageRejectionDb, sp.imageRejectionDb, imgTol, 'K sd_line'));
    const short = Math.max(0, cfg.minImageRejectionDb - sp.imageRejectionDb);
    checks.push({
      group: 'consistency',
      name: `acceptance: image rejection >= ${cfg.minImageRejectionDb} dB`,
      against: 'criterion',
      status: short <= imgTol ? 'pass' : 'fail',
      diff: short,
      tol: imgTol,
      rule: 'shortfall <= K sd_line (criterion is an assumption, TOLERANCES.md 9.6)',
    });
    add(
      'image_rejection_db',
      'dB',
      {
        ...perBackend((p) => p.spec.imageRejectionDb),
        reference: ref?.spectrum.image_rejection_db ?? null,
        truth: truth?.imageRejectionDb ?? null,
      },
      checks,
    );
  }
  // SFDR
  {
    const checks: Check[] = [];
    const wl = 2 * cfg.lineHalf + 1;
    const spurPw = Math.max(sp.spurLine, 1e-30);
    const amp = 1 + (wl * sp.noiseBin) / (spurPw * ts.enbw);
    const spurTol = relDb(K * st.lineRelSd(spurPw));
    for (const p of others)
      checks.push(
        chk('backend-vs-ts', `${p.backend} vs ts`, p.backend, p.spec.sfdrDb, sp.sfdrDb, 4 * numDb(sp.noiseBin, amp), 'f32 FFT bound'),
      );
    if (ref)
      checks.push(
        chk(
          'reference-matched',
          'same estimator',
          'numpy',
          ref.spectrum.sfdr_db as number,
          sp.sfdrDb,
          2 * numDb(sp.noiseBin, amp),
          'f32 FFT bound',
        ),
      );
    if (truth?.spurDbc != null)
      checks.push(
        chk(
          'truth',
          'injected spur',
          'truth',
          truth.spurDbc,
          sp.sfdrDb,
          spurTol + relDb(K * st.lineRelSd(sp.toneLine)),
          'K sd_line (spur and tone)',
        ),
      );
    // measurement floor: K sd of a noise-only line of 2 lineHalf + 1 bins, relative to the tone
    const floorLine = (K * sp.noiseBin * Math.sqrt((wl * BIN_CORR) / ts.frames)) / ts.enbw;
    const floorDb = db10(sp.toneLine) - db10(floorLine);
    let naReason: string | undefined;
    if (floorDb < cfg.minSfdrDb)
      naReason = `measurement floor ${floorDb.toFixed(1)} dB is below the ${cfg.minSfdrDb} dB criterion (tone too weak to show it)`;
    else {
      const short = Math.max(0, cfg.minSfdrDb - sp.sfdrDb);
      checks.push({
        group: 'consistency',
        name: `acceptance: SFDR >= ${cfg.minSfdrDb} dB`,
        against: 'criterion',
        status: short <= spurTol ? 'pass' : 'fail',
        diff: short,
        tol: spurTol,
        rule: 'shortfall <= K sd_line (criterion is an assumption, TOLERANCES.md 9.6)',
      });
    }
    const m: MetricResult = {
      id: 'sfdr_db',
      unit: 'dB',
      status: 'pass',
      values: { ...perBackend((p) => p.spec.sfdrDb), reference: ref?.spectrum.sfdr_db ?? null, floor: floorDb, spur_hz: sp.spurHz },
      checks,
    };
    m.status = checks.some((c) => c.status === 'fail') ? 'fail' : 'pass';
    if (naReason) {
      m.naReason = naReason;
      m.checks.push({
        group: 'consistency',
        name: `acceptance: SFDR >= ${cfg.minSfdrDb} dB`,
        against: 'criterion',
        status: 'na',
        diff: null,
        tol: null,
        rule: naReason,
      });
    }
    metrics.push(m);
  }
  // headroom
  {
    let clipped = 0;
    for (const b of rec.bytes) if (b === 0 || b === 255) clipped++;
    const frac = clipped / rec.bytes.length;
    const checks: Check[] = [
      {
        group: 'consistency',
        name: `acceptance: clipped fraction <= ${cfg.maxClipFraction}`,
        against: 'criterion',
        status: frac <= cfg.maxClipFraction ? 'pass' : 'fail',
        diff: frac,
        tol: cfg.maxClipFraction,
        rule: 'headroom criterion',
      },
    ];
    if (ref) checks.push(chk('reference-matched', 'same count', 'numpy', ref.clipped_fraction, frac, 1e-12, 'exact count'));
    add('clipped_fraction', '', { ts: frac, reference: ref?.clipped_fraction ?? null }, checks);
  }

  const all = metrics.flatMap((m) => m.checks);
  const pass = all.filter((c) => c.status === 'pass').length;
  const fail = all.filter((c) => c.status === 'fail').length;
  const na = all.filter((c) => c.status === 'na').length;
  const reported = all.filter((c) => c.status === 'reported').length;
  const { bytes: _b, dataPath: _d, ...recMeta } = rec;
  void _b;
  void _d;
  const report: ToneReport = {
    schema: 'rftk-hw-tone-report/1',
    recording: { ...recMeta, samples: total },
    config: cfg,
    backends: { ran: [...prod.keys()], notRun },
    reference: ref ? { ran: true } : { ran: false, reason: 'RFTK_PY not set' },
    truth: !!truth,
    summaryValues: {
      freqHz: ts.freqHz,
      ppm: ppmOf(ts.freqHz, rec),
      powerDbfs: ts.powerDbfs,
      sdFreqHz: st.sdFreqHz,
      sdPowerDb: st.sdPowerDb,
      imageRejectionDb: sp.imageRejectionDb,
      sfdrDb: sp.sfdrDb,
    },
    stats: { sdFreqHz: st.sdFreqHz, sdPowerDb: st.sdPowerDb, sigma2: st.sigma2, nFit },
    metrics,
    summary: { pass, fail, na, reported, verdict: fail === 0 ? 'pass' : 'fail' },
  };
  writeFileSync(`${o.outDir}/${rec.name}.tone-report.json`, `${JSON.stringify(report, null, 1)}\n`);
  return report;
}

// ---------------------------------------------------------------- group checks over several recordings

export interface GroupCheck {
  name: 'level-sweep' | 'ppm-consistency';
  status: 'pass' | 'fail' | 'na';
  naReason?: string;
  groups: {
    key: string;
    points: { name: string; commanded: number; measured: number; diff: number; tol: number; status: Status }[];
    note?: string;
  }[];
}

const same = (a: ToneReport, b: ToneReport) =>
  a.recording.toneHz === b.recording.toneHz &&
  a.recording.gainDb === b.recording.gainDb &&
  a.recording.attenuationDb === b.recording.attenuationDb;

/**
 * Level sweep: recordings of the same tone frequency, tuner gain and attenuation at stepped generator levels. The measured level step
 * against the highest level must equal the commanded step: |dP - dL| <= K sqrt(sd_i^2 + sd_0^2) + base + perDb |dL|. The generator allowance
 * (base, perDb) is a stated assumption, not a measurement. Absolute level is never used.
 */
export function levelSweep(reports: ToneReport[]): GroupCheck {
  const out: GroupCheck = { name: 'level-sweep', status: 'na', groups: [] };
  const seen: ToneReport[][] = [];
  for (const r of reports) {
    const g = seen.find((s) => same(s[0] as ToneReport, r));
    if (g) g.push(r);
    else seen.push([r]);
  }
  for (const g of seen) {
    if (g.length < 3) continue;
    const cfg = (g[0] as ToneReport).config;
    const sorted = [...g].sort((a, b) => b.recording.levelDbm - a.recording.levelDbm);
    const r0 = sorted[0] as ToneReport;
    const points = sorted.slice(1).map((r) => {
      const dl = r.recording.levelDbm - r0.recording.levelDbm;
      const dp = r.summaryValues.powerDbfs - r0.summaryValues.powerDbfs;
      const diff = Math.abs(dp - dl);
      const tol =
        cfg.kSigma * Math.hypot(r.summaryValues.sdPowerDb, r0.summaryValues.sdPowerDb) +
        cfg.stepAllowBaseDb +
        cfg.stepAllowPerDb * Math.abs(dl);
      return { name: r.recording.name, commanded: dl, measured: dp, diff, tol, status: (diff <= tol ? 'pass' : 'fail') as Status };
    });
    out.groups.push({
      key: `${g[0]?.recording.toneHz} Hz, gain ${g[0]?.recording.gainDb} dB, ${g[0]?.recording.attenuationDb} dB attenuation`,
      points,
    });
  }
  if (out.groups.length === 0) out.naReason = 'no frequency has three or more levels';
  else out.status = out.groups.some((g) => g.points.some((p) => p.status === 'fail')) ? 'fail' : 'pass';
  return out;
}

/**
 * ppm consistency: the dongle clock error relative to the generator is one number, so every tuned frequency (and every level) must give
 * the same ppm. |ppm_i - median| <= K sd_i + synthGranularityHz / f_i + clockDriftPpm. Allowances are assumptions, labelled in TOLERANCES.md.
 */
export function ppmConsistency(reports: ToneReport[]): GroupCheck {
  const out: GroupCheck = { name: 'ppm-consistency', status: 'na', groups: [] };
  const freqs = new Set(reports.map((r) => r.recording.toneHz));
  if (freqs.size < 2) {
    out.naReason = 'fewer than two tuned frequencies';
    return out;
  }
  const cfg = (reports[0] as ToneReport).config;
  const ppms = reports.map((r) => r.summaryValues.ppm).sort((a, b) => a - b);
  const med =
    ppms.length % 2 ? (ppms[ppms.length >> 1] as number) : ((ppms[ppms.length / 2 - 1] as number) + (ppms[ppms.length / 2] as number)) / 2;
  const points = reports.map((r) => {
    const f = r.recording.toneHz;
    const sd = (r.summaryValues.sdFreqHz / f) * 1e6;
    const tol = cfg.kSigma * sd + (cfg.synthGranularityHz / f) * 1e6 + cfg.clockDriftPpm;
    const diff = Math.abs(r.summaryValues.ppm - med);
    return {
      name: r.recording.name,
      commanded: med,
      measured: r.summaryValues.ppm,
      diff,
      tol,
      status: (diff <= tol ? 'pass' : 'fail') as Status,
    };
  });
  out.groups.push({ key: `median ${med.toFixed(3)} ppm over ${freqs.size} frequencies`, points });
  out.status = points.some((p) => p.status === 'fail') ? 'fail' : 'pass';
  return out;
}
