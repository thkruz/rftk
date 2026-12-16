/**
 * Hardware validation harness, round 1: RTL-SDR cu8 recordings through the production DSP pipeline on every available backend,
 * an independent NumPy reference, and (for synthetic files) known truth. Definitions and tolerance derivations:
 * validation/hw/TOLERANCES.md. Receive-only: this file only reads recordings.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BackendId, GraphSpec, WindowName } from '@rftk/dsp-types';
import { registerNative } from '../../packages/dsp/src/backends/native.js';
import { registeredBackend } from '../../packages/dsp/src/backends/registry.js';
import { getWasmBackend, loadWasmBackend } from '../../packages/dsp/src/backends/wasm.js';
import { Pipeline } from '../../packages/dsp/src/index.js';
import { convertIq } from '../../packages/dsp/src/kernels.js';
import { measureFm } from '../../packages/dsp/src/measure-signal.js';
import { loadNativeBackend } from '../../packages/dsp-node/src/index.js';
import { distDir, readManifest } from '../../packages/dsp-wasm/src/node.js';

const here = dirname(fileURLToPath(import.meta.url));
const EPS32 = 2 ** -24;
const EPS64 = 2 ** -53;
const K_SIGMA = 5;

export type Status = 'pass' | 'fail' | 'na' | 'reported';
export type Group = 'backend-vs-ts' | 'reference-matched' | 'reference-independent' | 'consistency' | 'truth';
export interface Check {
  group: Group;
  name: string;
  against: string;
  status: Status;
  diff: number | null;
  tol: number | null;
  rule: string;
}
export interface MetricResult {
  id: string;
  unit: string;
  status: Status;
  naReason?: string;
  values: Record<string, number | null>;
  checks: Check[];
}

export interface HarnessConfig {
  nSeg: number;
  nRef: number;
  noiseBandFrac: [number, number];
  excludeHz: number;
  channelBwHz: number;
  decim: number;
  firTaps: number;
  firCutoffHz: number;
  fmMaxDevHz: number;
}
export const DEFAULT_CONFIG: HarnessConfig = {
  nSeg: 4096,
  nRef: 8192,
  noiseBandFrac: [0.1, 0.8],
  excludeHz: 1500,
  channelBwHz: 200_000,
  decim: 8,
  firTaps: 301,
  firCutoffHz: 110_000,
  fmMaxDevHz: 75_000,
};

export interface Recording {
  name: string;
  fs: number;
  kind: 'noise' | 'fm';
  centerHz: number;
  channelHz: number | null;
  gainDb: number | null;
  hw: string;
  description: string;
  bytes: Uint8Array;
  dataPath: string;
  sha256: string;
}

export interface Truth {
  kind: 'noise' | 'fm';
  fs: number;
  noiseVar: number;
  noisePsdDbfsHz: number;
  dcI: number;
  dcQ: number;
  iqGainImbalanceDb: number;
  iqPhaseErrorDeg: number;
  amplitude?: number;
  carrierPower?: number;
  cfoHz?: number;
  modHz?: number;
  peakDevHz?: number;
  carrierInChannel?: number;
}

export interface Inject {
  /** Scale the deviation from mid-scale of the production input only (the reference keeps the original bytes). */
  productionScale?: number;
  /** Add this many dB to power metrics (and scale deviation) of one backend only. */
  backendBiasDb?: Partial<Record<string, number>>;
}

export interface HarnessOptions {
  meta: string;
  truth?: Truth | undefined;
  python: string | undefined;
  outDir: string;
  config?: Partial<HarnessConfig>;
  inject?: Inject;
  /** Samples per backend call (default 1 Mi). Results do not depend on it; the self-test proves that. */
  chunkSamples?: number;
  /** Backends to try, default all four. */
  backends?: BackendId[];
}

export interface Report {
  schema: 'rftk-hw-report/1';
  recording: Omit<Recording, 'bytes' | 'dataPath'> & { bytesLength: number; samples: number };
  config: HarnessConfig;
  backends: { ran: string[]; notRun: Record<string, string> };
  reference: { ran: boolean; reason?: string };
  truth: boolean;
  /** Relative standard deviation of the band-mean noise PSD estimate (used by the gain sweep). */
  noiseSdRel: number;
  metrics: MetricResult[];
  summary: Record<Group, { pass: number; fail: number }> & {
    na: number;
    reported: number;
    fail: number;
    pass: number;
    verdict: 'pass' | 'fail';
  };
}

// ---------------------------------------------------------------- recording

export function readRecording(metaPath: string): Recording {
  const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
  const g = meta.global ?? {};
  if (g['core:datatype'] !== 'cu8') throw new Error(`core:datatype must be cu8, got ${String(g['core:datatype'])}`);
  const fs = Number(g['core:sample_rate']);
  if (!(fs > 0)) throw new Error('core:sample_rate missing');
  const kind = g['rftk:kind'];
  if (kind !== 'noise' && kind !== 'fm') throw new Error("rftk:kind must be 'noise' or 'fm'");
  const dataPath = metaPath.replace(/\.sigmf-meta$/, '.sigmf-data');
  if (!existsSync(dataPath)) throw new Error(`data file next to the metadata not found: ${basename(dataPath)}`);
  const buf = readFileSync(dataPath);
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength - (buf.byteLength % 2));
  const cap = (meta.captures ?? [])[0] ?? {};
  return {
    name: basename(dataPath).replace(/\.sigmf-data$/, ''),
    fs,
    kind,
    centerHz: Number(cap['core:frequency'] ?? 0),
    channelHz: g['rftk:channel_hz'] === undefined ? null : Number(g['rftk:channel_hz']),
    gainDb: g['rftk:tuner_gain_db'] === undefined ? null : Number(g['rftk:tuner_gain_db']),
    hw: String(g['core:hw'] ?? ''),
    description: String(g['core:description'] ?? ''),
    bytes,
    dataPath,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
}

// ---------------------------------------------------------------- backends

async function loadBackends(want: BackendId[]): Promise<{ ready: BackendId[]; notRun: Record<string, string> }> {
  const ready: BackendId[] = ['ts'];
  const notRun: Record<string, string> = {};
  for (const id of want) {
    if (id === 'ts') continue;
    try {
      if (id === 'wasm' || id === 'wasm-simd') {
        const a = readManifest().artifacts[id];
        if (!a) throw new Error(`manifest has no ${id} artifact`);
        await loadWasmBackend(
          id,
          { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 },
          { force: true },
        );
      } else if (id === 'native') {
        if (!registerNative(() => loadNativeBackend())) throw new Error('addon not available');
      }
      ready.push(id);
    } catch (e) {
      notRun[id] = (e as Error).message.slice(0, 200);
    }
  }
  return { ready, notRun };
}

/** One backend call on a bounded chunk (the wasm backend caps a single allocation at 128 MiB). */
function convertChunk(backend: BackendId, bytes: Uint8Array): Float32Array {
  if (backend === 'ts') {
    const out = new Float32Array(bytes.length);
    convertIq('cu8', bytes, out);
    return out;
  }
  const impl = (backend === 'native' ? registeredBackend('native')?.impl : getWasmBackend(backend)) as
    | { convert(f: string, w: Uint8Array): Float32Array }
    | undefined;
  if (!impl) throw new Error(`backend ${backend} is not loaded`);
  return impl.convert('cu8', bytes);
}

/** Calls `fn(iq, firstSample)` for consecutive bounded chunks of the first `count` samples, converted by `backend`, in order. */
function forEachConverted(backend: BackendId, bytes: Uint8Array, count: number, fn: (iq: Float32Array, first: number) => void): void {
  for (let s0 = 0; s0 < count; s0 += chunkSamples) {
    const c = Math.min(chunkSamples, count - s0);
    fn(convertChunk(backend, bytes.subarray(2 * s0, 2 * (s0 + c))), s0);
  }
}

/** Linear Welch spectrum P_k = |FFT(w x)|^2 / (sum w)^2 over `frames` segments of `n` samples, from the production Pipeline. */
function pipelineSpectrum(
  backend: BackendId,
  bytes: Uint8Array,
  fs: number,
  window: WindowName,
  n: number,
  frames: number,
): { p: Float64Array; enbw: number } {
  const spec: GraphSpec = {
    schema: 'rftk-dsp-graph/1',
    blocks: [
      { id: 'cv', kind: 'convert' },
      { id: 'mix', kind: 'nco-mix', freqHz: 0, phaseRad: 0 },
      { id: 'lp', kind: 'fir', taps: [1], decimation: 1, precision: 'high' },
      { id: 'sp', kind: 'spectrum', size: n, window, averaging: { mode: 'linear', frames }, detector: 'power-average' },
    ],
    edges: [
      { from: 'cv.out', to: 'mix.in' },
      { from: 'mix.out', to: 'lp.in' },
      { from: 'lp.out', to: 'sp.in' },
    ],
    outputs: ['sp'],
  };
  const pipe = new Pipeline(spec, { format: 'cu8', sampleRateHz: fs, centerFrequencyHz: null }, { backend });
  try {
    const count = frames * n;
    // Push in whole-frame chunks: a full recording exceeds the engine's per-frame input limit.
    const chunk = Math.max(1, Math.floor(chunkSamples / n)) * n;
    const out = [];
    for (let s0 = 0; s0 < count; s0 += chunk) {
      const c = Math.min(chunk, count - s0);
      out.push(...pipe.push({ data: bytes.subarray(2 * s0, 2 * (s0 + c)), count: c, startSample: BigInt(s0) }));
    }
    if (out.length !== 1) throw new Error(`expected one spectrum, got ${out.length}`);
    const db = out[0]!.dbfs;
    const p = new Float64Array(db.length);
    for (let i = 0; i < db.length; i++) p[i] = 10 ** (db[i]! / 10);
    return { p, enbw: out[0]!.enbwBins };
  } finally {
    pipe.dispose();
  }
}

/** Samples per backend call; 2 MiB of cu8 in, 8 MiB of f32 out: far under the 32 MiB pipeline and 128 MiB wasm allocation caps. */
const DEFAULT_CHUNK_SAMPLES = 1 << 20;
/** Active chunk size (runHarness sets it from the options; tests shrink it to prove chunked equals one-shot). */
let chunkSamples = DEFAULT_CHUNK_SAMPLES;

// ---------------------------------------------------------------- metric definitions (mirrors reference/hwref.py)

const binHz = (k: number, n: number, fs: number) => ((k < n / 2 ? k : k - n) * fs) / n;
const db10 = (x: number) => 10 * Math.log10(x);

function bandBins(n: number, fs: number, lo: number, hi: number, exclude: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = Math.abs(binHz(k, n, fs));
    if (a >= lo && a <= hi && a > exclude) out.push(k);
  }
  return out;
}
function meanOf(p: Float64Array, ks: number[]): number {
  let s = 0;
  for (const k of ks) s += p[k]!;
  return s / ks.length;
}
export function psdDbfsHz(p: Float64Array, enbw: number, n: number, fs: number, lo: number, hi: number, ex: number): number {
  return db10((meanOf(p, bandBins(n, fs, lo, hi, ex)) * n) / (enbw * fs));
}
function channelBins(n: number, fs: number, centre: number, bw: number, ex: number): { used: number[]; all: number } {
  const used: number[] = [];
  let all = 0;
  for (let k = 0; k < n; k++) {
    const f = binHz(k, n, fs);
    if (Math.abs(f - centre) < bw / 2) {
      all++;
      if (Math.abs(f) > ex) used.push(k);
    }
  }
  return { used, all };
}
export function channelPower(p: Float64Array, enbw: number, n: number, fs: number, centre: number, bw: number, ex: number): number {
  const { used, all } = channelBins(n, fs, centre, bw, ex);
  return (meanOf(p, used) * all) / enbw;
}
function dcSpikeDb(p: Float64Array, n: number): number {
  const c = p[0]! + p[1]! + p[2]! + p[n - 1]! + p[n - 2]!;
  const floor = [...p.subarray(10, 101)].sort((a, b) => a - b)[50]!;
  return db10(c / (5 * floor));
}

interface Fir {
  h: Float64Array;
  noiseBw: number;
}
export function firTaps(m: number, cutoffHz: number, fs: number): Float64Array {
  const h = new Float64Array(m);
  const fc = cutoffHz / fs;
  let s = 0;
  for (let k = 0; k < m; k++) {
    const x = 2 * fc * (k - (m - 1) / 2);
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    h[k] = 2 * fc * sinc * (0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (m - 1)));
    s += h[k]!;
  }
  for (let k = 0; k < m; k++) h[k]! /= s;
  return h;
}

/** Remove the complex mean, mix the channel to 0 Hz, FIR low-pass, decimate (outputs with a full filter span only). Float32 out (interleaved). */
function channelExtract(iq: Float32Array, fs: number, offsetHz: number, cfg: HarnessConfig): { iq: Float32Array; fsDec: number; fir: Fir } {
  const n = iq.length / 2;
  let mi = 0;
  let mq = 0;
  for (let i = 0; i < n; i++) {
    mi += iq[2 * i]!;
    mq += iq[2 * i + 1]!;
  }
  mi /= n;
  mq /= n;
  const h = firTaps(cfg.firTaps, cfg.firCutoffHz, fs);
  const m = h.length;
  const outN = Math.floor((n - m) / cfg.decim) + 1;
  const out = new Float32Array(2 * outN);
  // Mix (phase from the absolute sample index, so it is continuous across blocks) and filter block by block with an m - 1 sample overlap.
  const blockOut = Math.max(1, Math.floor(chunkSamples / cfg.decim));
  for (let j0 = 0; j0 < outN; j0 += blockOut) {
    const j1 = Math.min(outN, j0 + blockOut);
    const i0 = j0 * cfg.decim;
    const i1 = (j1 - 1) * cfg.decim + m;
    const len = i1 - i0;
    const re = new Float64Array(len);
    const im = new Float64Array(len);
    for (let q = 0; q < len; q++) {
      const i = i0 + q;
      const ph = -2 * Math.PI * (((offsetHz / fs) * i) % 1);
      const c = Math.cos(ph);
      const s = Math.sin(ph);
      const a = iq[2 * i]! - mi;
      const b = iq[2 * i + 1]! - mq;
      re[q] = a * c - b * s;
      im[q] = a * s + b * c;
    }
    for (let j = j0; j < j1; j++) {
      let sr = 0;
      let si = 0;
      const base = j * cfg.decim + m - 1 - i0;
      for (let t = 0; t < m; t++) {
        const hv = h[t]!;
        sr += hv * re[base - t]!;
        si += hv * im[base - t]!;
      }
      out[2 * j] = sr;
      out[2 * j + 1] = si;
    }
  }
  let e = 0;
  for (const v of h) e += v * v;
  return { iq: out, fsDec: fs / cfg.decim, fir: { h, noiseBw: fs * e } };
}

// ---------------------------------------------------------------- production measurement per backend

type Vals = Record<string, number>;
interface Production {
  vals: Vals;
  /** Linear Hann spectrum, kept for the tolerances. */
  p: Float64Array;
  enbw: number;
  pRect: Float64Array;
  fsDec: number;
  fmLen: number;
  fir: Fir | null;
}

function production(backend: BackendId, rec: Recording, bytes: Uint8Array, cfg: HarnessConfig): Production {
  const fs = rec.fs;
  const n = cfg.nSeg;
  const frames = Math.floor(bytes.length / 2 / n);
  const used = frames * n;
  const hann = pipelineSpectrum(backend, bytes, fs, 'hann', n, frames);
  const rect = pipelineSpectrum(backend, bytes, fs, 'rect', n, frames);
  // Streamed in bounded chunks; the running sums keep one accumulator each, so the result equals the one-shot loop bit for bit.
  const keepIq = rec.kind === 'fm' ? new Float32Array(2 * used) : null;
  let si = 0;
  let sq = 0;
  let pw = 0;
  forEachConverted(backend, bytes, used, (iq, first) => {
    keepIq?.set(iq, 2 * first);
    for (let i = 0; i < iq.length / 2; i++) {
      const a = iq[2 * i]!;
      const b = iq[2 * i + 1]!;
      si += a;
      sq += b;
      pw += a * a + b * b;
    }
  });
  const dcI = si / used;
  const dcQ = sq / used;
  let vi = 0;
  let vq = 0;
  let cov = 0;
  forEachConverted(backend, bytes, used, (iq) => {
    for (let i = 0; i < iq.length / 2; i++) {
      const a = iq[2 * i]! - dcI;
      const b = iq[2 * i + 1]! - dcQ;
      vi += a * a;
      vq += b * b;
      cov += a * b;
    }
  });
  const [lo, hi] = [(cfg.noiseBandFrac[0] * fs) / 2, (cfg.noiseBandFrac[1] * fs) / 2];
  const v: Vals = {};
  v.noise_psd_dbfs_hz = psdDbfsHz(hann.p, hann.enbw, n, fs, lo, hi, cfg.excludeHz);
  v.noise_psd_rect_dbfs_hz = psdDbfsHz(rect.p, rect.enbw, n, fs, lo, hi, cfg.excludeHz);
  v.enbw_hann_vs_rect_db = v.noise_psd_dbfs_hz - v.noise_psd_rect_dbfs_hz;
  let tot = 0;
  for (const x of hann.p) tot += x;
  v.parseval_total_power_db = db10(tot / hann.enbw) - db10(pw / used);
  v.dc_i = dcI;
  v.dc_q = dcQ;
  v.iq_gain_imbalance_db = db10(vi / vq);
  v.iq_phase_error_deg = (Math.asin(Math.max(-1, Math.min(1, cov / Math.sqrt(vi * vq)))) * 180) / Math.PI;
  v.dc_spike_db = dcSpikeDb(hann.p, n);
  let fsDec = 0;
  let fmLen = 0;
  let fir: Fir | null = null;
  if (rec.kind === 'fm') {
    const centre = (rec.channelHz ?? rec.centerHz) - rec.centerHz;
    const ch = (c: number) => channelPower(hann.p, hann.enbw, n, fs, c, cfg.channelBwHz, cfg.excludeHz);
    v.channel_power_dbfs = db10(ch(centre));
    v.acr_upper_db = db10(ch(centre) / ch(centre + cfg.channelBwHz));
    v.acr_lower_db = db10(ch(centre) / ch(centre - cfg.channelBwHz));
    const ex = channelExtract(keepIq!, fs, centre, cfg);
    fsDec = ex.fsDec;
    fmLen = ex.iq.length / 2;
    fir = ex.fir;
    const m = measureFm(backend, ex.iq);
    v.cfo_hz = m.carrierCps * fsDec;
    v.mod_freq_hz = m.modFreqCps * fsDec;
    v.peak_dev_hz = m.peakDeviationCps * fsDec;
  }
  return { vals: v, p: hann.p, enbw: hann.enbw, pRect: rect.p, fsDec, fmLen, fir };
}

// ---------------------------------------------------------------- tolerances (derivations in TOLERANCES.md)

/** Variance factor of adjacent Hann periodogram bins: 1 + 2 (rho1^2 + rho2^2), rho from the Fourier coefficients of w^2. */
export const HANN_BIN_CORR = 1 + 2 * ((2 / 3) ** 2 + (1 / 6) ** 2);
const relDb = (t: number) => Math.max(Math.abs(db10(1 + t)), Math.abs(db10(Math.max(1 - t, 1e-12))));

/** Relative std of a band mean/sum of a Welch estimate of a Gaussian process with PSD estimate S: sqrt(c sum S^2 / M) / sum S. */
export function relStdBand(s: ArrayLike<number>, binCorr: number, effSegments: number): number {
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < s.length; i++) {
    s1 += s[i]!;
    s2 += s[i]! * s[i]!;
  }
  return Math.sqrt((binCorr * s2) / effSegments) / s1;
}
const pick = (p: Float64Array, ks: number[]) => ks.map((k) => p[k]!);
/** Welch effective segment count of 50 % overlapped Hann segments: (2M - 1) / (1 + 2 rho), rho = 1/6 (power correlation of neighbours). */
const effOverlap = (m: number) => (2 * m - 1) / (1 + 2 / 6);

/** f32 FFT rounding bound as a relative band-power error: 8 (2 e / sqrt(P) + (e / sqrt(P))^2), e = 4 eps32 log2(N) sqrt(T / N). */
export function fftNumericRel(total: number, n: number, pMean: number): number {
  const e = 4 * EPS32 * Math.log2(n) * Math.sqrt(total / n);
  const r = e / Math.sqrt(pMean);
  return 8 * (2 * r + r * r) + 4 * EPS32 * 100; // + dBFS output rounding (float32 value of order 100 dB)
}

// ---------------------------------------------------------------- reference

interface RefOut {
  metrics: Record<string, Record<string, number>>;
  segments: number;
}

function runReference(python: string, rec: Recording, cfg: HarnessConfig, outDir: string, fmHz: number | null): RefOut {
  const channelOffset = rec.channelHz === null ? 0 : rec.channelHz - rec.centerHz;
  const c = {
    data: rec.dataPath,
    fs: rec.fs,
    kind: rec.kind,
    n_seg: cfg.nSeg,
    n_ref: cfg.nRef,
    noise_band_hz: [(cfg.noiseBandFrac[0] * rec.fs) / 2, (cfg.noiseBandFrac[1] * rec.fs) / 2],
    exclude_hz: cfg.excludeHz,
    channel_offset_hz: channelOffset,
    channel_bw_hz: cfg.channelBwHz,
    decim: cfg.decim,
    fir_taps: cfg.firTaps,
    fir_cutoff_hz: cfg.firCutoffHz,
    ...(fmHz === null ? {} : { fm_hz: fmHz }),
  };
  const cfgPath = `${outDir}/${rec.name}.refcfg.json`;
  const outPath = `${outDir}/${rec.name}.ref.json`;
  writeFileSync(cfgPath, JSON.stringify(c));
  const r = spawnSync(python, ['-I', `${here}/reference/hwref.py`, '--config', cfgPath, '--out', outPath], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  if (r.status !== 0) throw new Error(`reference failed: ${String(r.stderr).slice(-400)}`);
  const j = JSON.parse(readFileSync(outPath, 'utf8'));
  return { metrics: j.metrics, segments: j.segments };
}

// ---------------------------------------------------------------- harness

const REPORTED = new Set(['dc_i', 'dc_q', 'dc_spike_db', 'iq_gain_imbalance_db', 'iq_phase_error_deg', 'peak_dev_empirical_hz']);
const UNITS: Record<string, string> = {
  noise_psd_dbfs_hz: 'dBFS/Hz',
  noise_psd_rect_dbfs_hz: 'dBFS/Hz',
  enbw_hann_vs_rect_db: 'dB',
  parseval_total_power_db: 'dB',
  dc_i: 'FS',
  dc_q: 'FS',
  dc_spike_db: 'dB',
  iq_gain_imbalance_db: 'dB',
  iq_phase_error_deg: 'deg',
  channel_power_dbfs: 'dBFS',
  acr_upper_db: 'dB',
  acr_lower_db: 'dB',
  cfo_hz: 'Hz',
  mod_freq_hz: 'Hz',
  peak_dev_hz: 'Hz',
  peak_dev_empirical_hz: 'Hz',
  fm_deviation_plausible: 'bool',
};
const NOISE_ONLY = ['noise_psd_dbfs_hz', 'noise_psd_rect_dbfs_hz', 'enbw_hann_vs_rect_db'];
const FM_ONLY = [
  'channel_power_dbfs',
  'acr_upper_db',
  'acr_lower_db',
  'cfo_hz',
  'mod_freq_hz',
  'peak_dev_hz',
  'peak_dev_empirical_hz',
  'fm_deviation_plausible',
];

export async function runHarness(o: HarnessOptions): Promise<Report> {
  const cfg: HarnessConfig = { ...DEFAULT_CONFIG, ...o.config };
  chunkSamples = o.chunkSamples ?? DEFAULT_CHUNK_SAMPLES;
  const rec = readRecording(o.meta);
  mkdirSync(o.outDir, { recursive: true });
  const { ready, notRun } = await loadBackends(o.backends ?? ['ts', 'wasm', 'wasm-simd', 'native']);
  let bytes = rec.bytes;
  if (o.inject?.productionScale !== undefined) {
    const s = o.inject.productionScale;
    bytes = Uint8Array.from(rec.bytes, (b) => Math.min(255, Math.max(0, Math.round(127.5 + (b - 127.5) * s))));
  }
  const prod: Record<string, Production> = {};
  for (const b of ready) {
    prod[b] = production(b, rec, bytes, cfg);
    const bias = o.inject?.backendBiasDb?.[b];
    if (bias) {
      for (const id of ['noise_psd_dbfs_hz', 'channel_power_dbfs']) if (id in prod[b]!.vals) prod[b]!.vals[id]! += bias;
      if ('peak_dev_hz' in prod[b]!.vals) prod[b]!.vals.peak_dev_hz! *= 10 ** (bias / 20);
    }
  }
  const ts = prod.ts!;
  const n = cfg.nSeg;
  const fs = rec.fs;
  const frames = Math.floor(bytes.length / 2 / n);
  const reference =
    o.python && existsSync(o.python)
      ? runReference(o.python, rec, cfg, o.outDir, rec.kind === 'fm' ? (ts.vals.mod_freq_hz ?? null) : null)
      : null;

  const ids = [
    'noise_psd_dbfs_hz',
    'noise_psd_rect_dbfs_hz',
    'enbw_hann_vs_rect_db',
    'parseval_total_power_db',
    'dc_i',
    'dc_q',
    'dc_spike_db',
    'iq_gain_imbalance_db',
    'iq_phase_error_deg',
    'channel_power_dbfs',
    'acr_upper_db',
    'acr_lower_db',
    'cfo_hz',
    'mod_freq_hz',
    'peak_dev_hz',
    'peak_dev_empirical_hz',
    'fm_deviation_plausible',
  ];
  const lo = (cfg.noiseBandFrac[0] * fs) / 2;
  const hi = (cfg.noiseBandFrac[1] * fs) / 2;
  const noiseBins = bandBins(n, fs, lo, hi, cfg.excludeHz);
  const binP = fs / n;
  const binR = fs / cfg.nRef;
  const refSeg = effOverlap((frames * n) / cfg.nRef);
  const centre = (rec.channelHz ?? rec.centerHz) - rec.centerHz;

  // Relative standard deviations (Gaussian-process Welch variance, from the data's own PSD estimate).
  const sdPsdProd = relStdBand(pick(ts.p, noiseBins), HANN_BIN_CORR, frames);
  const sdPsdRef = relStdBand(pick(ts.p, noiseBins), HANN_BIN_CORR, refSeg);
  const sdPsdRect = relStdBand(pick(ts.pRect, noiseBins), 1, frames);
  const chBins = (c: number) => channelBins(n, fs, c, cfg.channelBwHz, cfg.excludeHz).used;
  const sdCh = (c: number) => relStdBand(pick(ts.p, chBins(c)), HANN_BIN_CORR, frames);
  const sdChRef = (c: number) => relStdBand(pick(ts.p, chBins(c)), HANN_BIN_CORR, refSeg);
  const edge = (bw: number) => (binP + binR) / bw; // band edge: at most one bin of either estimator moves in or out per edge
  let totalP = 0;
  for (const x of ts.p) totalP += x;
  const numRel = fftNumericRel(totalP, n, noiseBins.length ? meanOf(ts.p, noiseBins) : totalP / n);
  const numDb = relDb(numRel);
  const numFreq = ts.fsDec * (8 * EPS32 + 4 * ts.fmLen * EPS64);
  let sdPars = 0;
  {
    // Variance of a mean power over L samples of a Gaussian process: (1/L) N sum S^2 / (sum S)^2; Hann-weighted and rectangular estimates differ.
    let s1 = 0;
    let s2 = 0;
    for (const x of ts.p) {
      s1 += x;
      s2 += x * x;
    }
    sdPars = Math.sqrt((n * s2) / (s1 * s1) / (frames * n));
  }

  const results: MetricResult[] = [];
  const sources = (id: string): Record<string, number | null> => {
    const v: Record<string, number | null> = {};
    for (const b of ready) v[b] = prod[b]!.vals[id] ?? null;
    if (reference) {
      const r = reference.metrics[id];
      if (r?.matched !== undefined) v.reference_matched = r.matched;
      if (r?.independent !== undefined) v.reference_independent = r.independent;
    }
    if (o.truth) v.truth = truthValue(id, o.truth, rec, cfg) ?? null;
    return v;
  };

  for (const id of ids) {
    const unit = UNITS[id] ?? '';
    const r: MetricResult = { id, unit, status: 'pass', values: {}, checks: [] };
    const isNoiseOnly = NOISE_ONLY.includes(id);
    const isFmOnly = FM_ONLY.includes(id);
    if (isNoiseOnly && rec.kind !== 'noise') {
      Object.assign(r, {
        status: 'na',
        naReason: 'a signal is present in the band; the noise floor is only defined for a terminated input',
      });
      results.push(r);
      continue;
    }
    if (isFmOnly && rec.kind !== 'fm') {
      Object.assign(r, { status: 'na', naReason: 'needs an FM carrier; the recording is declared as noise' });
      results.push(r);
      continue;
    }
    if (id === 'fm_deviation_plausible') {
      const dev = ts.vals.peak_dev_hz!;
      r.values = { ts: dev };
      r.checks.push({
        group: 'consistency',
        name: 'dominant deviation within the broadcast limit',
        against: `${cfg.fmMaxDevHz} Hz x 1.05`,
        status: dev <= cfg.fmMaxDevHz * 1.05 ? 'pass' : 'fail',
        diff: dev,
        tol: cfg.fmMaxDevHz * 1.05,
        rule: 'Broadcast FM peak deviation is limited to 75 kHz (ITU-R BS.450); the fitted dominant component cannot exceed the peak; 5 % allowance for the estimator.',
      });
      finish(r);
      results.push(r);
      continue;
    }
    r.values = sources(id);
    const reported = REPORTED.has(id);
    const add = (
      group: Group,
      name: string,
      against: string,
      a: number | undefined | null,
      b: number | undefined | null,
      tol: number,
      rule: string,
    ) => {
      if (a === undefined || a === null || b === undefined || b === null) return;
      const diff = Math.abs(a - b);
      r.checks.push({ group, name, against, status: reported ? 'reported' : diff <= tol ? 'pass' : 'fail', diff, tol, rule });
    };
    // Tolerances per metric.
    let tolBackend: number;
    let tolRefMatched: number;
    let tolRefIndep: number | null = null;
    let tolTruth: number | null = null;
    let ruleNum = 'f32 FFT rounding bound (TOLERANCES.md section 2)';
    switch (id) {
      case 'noise_psd_dbfs_hz':
        tolBackend = tolRefMatched = numDb;
        tolRefIndep = relDb(K_SIGMA * Math.hypot(sdPsdProd, sdPsdRef) + edge(hi - lo));
        tolTruth = relDb(K_SIGMA * sdPsdProd);
        break;
      case 'noise_psd_rect_dbfs_hz':
        tolBackend = tolRefMatched = numDb;
        break;
      case 'enbw_hann_vs_rect_db':
        tolBackend = tolRefMatched = 2 * numDb;
        break;
      case 'parseval_total_power_db':
        tolBackend = tolRefMatched = numDb;
        break;
      case 'channel_power_dbfs':
        tolBackend = tolRefMatched = numDb;
        tolRefIndep = relDb(K_SIGMA * Math.hypot(sdCh(centre), sdChRef(centre)) + edge(cfg.channelBwHz));
        tolTruth = relDb(K_SIGMA * sdCh(centre));
        break;
      case 'acr_upper_db':
      case 'acr_lower_db': {
        const adj = id === 'acr_upper_db' ? centre + cfg.channelBwHz : centre - cfg.channelBwHz;
        tolBackend = tolRefMatched = 2 * numDb;
        const s1 = Math.hypot(sdCh(centre), sdChRef(centre));
        const s2 = Math.hypot(sdCh(adj), sdChRef(adj));
        tolRefIndep = relDb(K_SIGMA * Math.hypot(s1, s2) + 2 * edge(cfg.channelBwHz));
        tolTruth = relDb(K_SIGMA * Math.hypot(sdCh(centre), sdCh(adj)));
        break;
      }
      case 'cfo_hz':
      case 'peak_dev_hz':
      case 'mod_freq_hz':
        tolBackend = tolRefMatched = numFreq;
        ruleNum = 'f32 rounding of the decimated IQ and f64 summation (TOLERANCES.md section 3)';
        if (id === 'mod_freq_hz') {
          tolRefIndep = ts.fsDec / ts.fmLen;
          tolTruth = ts.fsDec / ts.fmLen;
        } else if (o.truth?.carrierInChannel !== undefined && ts.fir) {
          // Noise on the increments (white bound): sigma_phi = sqrt(Pn / (2 A^2)), increment sigma = sqrt(2) sigma_phi / (2 pi) cps.
          const pn = (o.truth.noiseVar / fs) * ts.fir.noiseBw;
          const sPhi = Math.sqrt(pn / (2 * (o.truth.carrierPower ?? 1)));
          const sIncHz = (Math.SQRT2 * sPhi * ts.fsDec) / (2 * Math.PI);
          const ripple = firRipple(ts.fir.h, fs, (o.truth.peakDevHz ?? 0) + (o.truth.modHz ?? 0));
          tolTruth =
            id === 'cfo_hz'
              ? (K_SIGMA * sIncHz) / Math.sqrt(ts.fmLen)
              : K_SIGMA * sIncHz * Math.sqrt(2 / ts.fmLen) + ripple * (o.truth.peakDevHz ?? 0);
        }
        break;
      default:
        tolBackend = tolRefMatched = numDb; // reported metrics: tolerance shown for information only
    }
    if (id === 'enbw_hann_vs_rect_db') {
      // Self-consistency: the same noise must give the same PSD with either window once the ENBW is divided out.
      const v = r.values.ts as number;
      const tol = relDb(K_SIGMA * Math.hypot(sdPsdProd, sdPsdRect));
      r.checks.push({
        group: 'consistency',
        name: 'Hann and rectangular PSD agree (ENBW correction)',
        against: '0 dB',
        status: Math.abs(v) <= tol ? 'pass' : 'fail',
        diff: Math.abs(v),
        tol,
        rule: '5 sigma of the difference of two band means, treated as independent (conservative): sqrt(sd_hann^2 + sd_rect^2).',
      });
    }
    if (id === 'parseval_total_power_db') {
      const v = r.values.ts as number;
      const tol = relDb(K_SIGMA * Math.SQRT2 * sdPars);
      r.checks.push({
        group: 'consistency',
        name: 'sum of the Welch bins equals the time-domain power (Parseval, scaling)',
        against: '0 dB',
        status: Math.abs(v) <= tol ? 'pass' : 'fail',
        diff: Math.abs(v),
        tol,
        rule: '5 sigma of a mean power over L samples of a Gaussian process with the measured PSD, two estimators, independent (conservative).',
      });
    }
    for (const b of ready) if (b !== 'ts') add('backend-vs-ts', `${b} equals ts`, 'ts', r.values[b], r.values.ts, tolBackend, ruleNum);
    if (reference) {
      const m = reference.metrics[id];
      for (const b of ready) {
        if (m?.matched !== undefined)
          add(
            'reference-matched',
            `${b} equals the NumPy reference (same estimator)`,
            'reference',
            r.values[b],
            m.matched,
            tolRefMatched,
            ruleNum,
          );
        if (m?.independent !== undefined && tolRefIndep !== null)
          add(
            'reference-independent',
            `${b} equals the NumPy reference (independent Welch: N=${cfg.nRef}, 50 % overlap)`,
            'reference',
            r.values[b],
            m.independent,
            tolRefIndep,
            'Welch band variance of both estimators plus one bin at each band edge (TOLERANCES.md section 4).',
          );
      }
    }
    if (o.truth && r.values.truth !== undefined && r.values.truth !== null && tolTruth !== null)
      for (const b of ready)
        add(
          'truth',
          `${b} equals the known truth`,
          'truth',
          r.values[b],
          r.values.truth,
          tolTruth,
          'estimator statistics for the known noise and carrier (TOLERANCES.md section 5)',
        );
    if (o.truth && r.values.truth !== undefined && r.values.truth !== null && reported)
      for (const b of ready)
        add(
          'truth',
          `${b} against the known truth (reported only)`,
          'truth',
          r.values[b],
          r.values.truth,
          0,
          'RTL artefact: reported, not used to fail',
        );
    if (r.checks.length === 0) {
      r.status = 'na';
      r.naReason = reported ? 'reported only' : 'no comparison source for this metric in this run';
      if (reported) r.status = 'reported';
    } else finish(r);
    results.push(r);
  }

  const groups: Report['summary'] = {
    'backend-vs-ts': { pass: 0, fail: 0 },
    'reference-matched': { pass: 0, fail: 0 },
    'reference-independent': { pass: 0, fail: 0 },
    consistency: { pass: 0, fail: 0 },
    truth: { pass: 0, fail: 0 },
    na: 0,
    reported: 0,
    pass: 0,
    fail: 0,
    verdict: 'pass',
  };
  for (const m of results) {
    if (m.status === 'na') groups.na++;
    for (const c of m.checks) {
      if (c.status === 'reported') groups.reported++;
      else if (c.status === 'pass' || c.status === 'fail') {
        groups[c.group][c.status]++;
        groups[c.status]++;
      }
    }
  }
  groups.verdict = groups.fail === 0 && groups.pass > 0 ? 'pass' : 'fail';
  const report: Report = {
    schema: 'rftk-hw-report/1',
    recording: {
      name: rec.name,
      fs: rec.fs,
      kind: rec.kind,
      centerHz: rec.centerHz,
      channelHz: rec.channelHz,
      gainDb: rec.gainDb,
      hw: rec.hw,
      description: rec.description,
      sha256: rec.sha256,
      bytesLength: rec.bytes.length,
      samples: rec.bytes.length / 2,
    },
    config: cfg,
    backends: { ran: ready, notRun },
    reference: reference ? { ran: true } : { ran: false, reason: o.python ? 'python not found' : 'RFTK_PY is not set' },
    truth: Boolean(o.truth),
    noiseSdRel: sdPsdProd,
    metrics: results,
    summary: groups,
  };
  writeFileSync(`${o.outDir}/${rec.name}.report.json`, `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(`${o.outDir}/${rec.name}.report.md`, renderMarkdown(report));
  return report;
}

function finish(r: MetricResult): void {
  const s = r.checks.map((c) => c.status);
  r.status = s.includes('fail') ? 'fail' : s.includes('pass') ? 'pass' : 'reported';
}

/** Largest deviation of the filter gain from 1 over |f| <= extent (DFT of the taps at the signal extent). */
function firRipple(h: Float64Array, fs: number, extentHz: number): number {
  let worst = 0;
  for (let i = 0; i <= 50; i++) {
    const f = (extentHz * i) / 50;
    let re = 0;
    let im = 0;
    for (let k = 0; k < h.length; k++) {
      const ph = (-2 * Math.PI * f * (k - (h.length - 1) / 2)) / fs;
      re += h[k]! * Math.cos(ph);
      im += h[k]! * Math.sin(ph);
    }
    worst = Math.max(worst, Math.abs(Math.hypot(re, im) - 1));
  }
  return worst;
}

function truthValue(id: string, t: Truth, rec: Recording, cfg: HarnessConfig): number | undefined {
  const fs = rec.fs; // the truth of a recording is independent of the metadata, which may carry an injected error
  void fs;
  switch (id) {
    case 'noise_psd_dbfs_hz':
      return t.noisePsdDbfsHz;
    case 'dc_i':
      return t.dcI;
    case 'dc_q':
      return t.dcQ;
    case 'iq_gain_imbalance_db':
      return t.kind === 'noise' ? t.iqGainImbalanceDb : undefined;
    case 'iq_phase_error_deg':
      return t.kind === 'noise' ? t.iqPhaseErrorDeg : undefined;
    case 'cfo_hz':
      return t.cfoHz;
    case 'mod_freq_hz':
      return t.modHz;
    case 'peak_dev_hz':
      return t.peakDevHz;
    case 'channel_power_dbfs': {
      if (t.carrierInChannel === undefined) return undefined;
      const kAll = channelBins(cfg.nSeg, t.fs, 0, cfg.channelBwHz, 0).all; // bins of a channel of this width (centre does not change the count)
      const noise = (t.noiseVar / t.fs) * kAll * (t.fs / cfg.nSeg);
      return db10((t.carrierPower ?? 0) * t.carrierInChannel + noise);
    }
    case 'acr_upper_db':
    case 'acr_lower_db': {
      if (t.carrierInChannel === undefined) return undefined;
      const kAll = channelBins(cfg.nSeg, t.fs, 0, cfg.channelBwHz, 0).all;
      const noise = (t.noiseVar / t.fs) * kAll * (t.fs / cfg.nSeg);
      return db10(((t.carrierPower ?? 0) * t.carrierInChannel + noise) / noise);
    }
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------- report text

const fmt = (x: number | null | undefined) =>
  x === null || x === undefined ? '-' : Math.abs(x) >= 1e5 || (Math.abs(x) < 1e-3 && x !== 0) ? x.toExponential(4) : x.toFixed(4);

export function renderMarkdown(r: Report): string {
  const L: string[] = [];
  L.push(`# Hardware validation report: ${r.recording.name}`, '');
  L.push(
    `Verdict: **${r.summary.verdict.toUpperCase()}** (${r.summary.pass} pass, ${r.summary.fail} fail, ${r.summary.na} not applicable, ${r.summary.reported} reported)`,
    '',
  );
  L.push('| Check group | Pass | Fail |', '| --- | --- | --- |');
  for (const g of ['backend-vs-ts', 'reference-matched', 'reference-independent', 'consistency', 'truth'] as const)
    L.push(`| ${g} | ${r.summary[g].pass} | ${r.summary[g].fail} |`);
  L.push(
    '',
    `Recording: kind ${r.recording.kind}, ${r.recording.samples} samples at ${r.recording.fs} S/s, centre ${r.recording.centerHz} Hz, tuner gain ${r.recording.gainDb ?? 'unknown'} dB, sha256 ${r.recording.sha256}.`,
  );
  L.push(
    `Backends run: ${r.backends.ran.join(', ')}.${
      Object.keys(r.backends.notRun).length
        ? ` Not run: ${Object.entries(r.backends.notRun)
            .map(([k, v]) => `${k} (${v})`)
            .join('; ')}.`
        : ''
    }`,
  );
  L.push(
    `NumPy reference: ${r.reference.ran ? 'run' : `not run (${r.reference.reason})`}. Known truth: ${r.truth ? 'supplied (synthetic)' : 'none (real recording)'}.`,
    '',
  );
  L.push('Backend agreement (backend-vs-ts) and agreement with the reference are separate groups; read them separately.', '');
  for (const m of r.metrics) {
    L.push(`## ${m.id} [${m.unit}]: ${m.status.toUpperCase()}`);
    if (m.naReason) L.push('', `Not applicable: ${m.naReason}.`);
    if (Object.keys(m.values).length)
      L.push(
        '',
        Object.entries(m.values)
          .map(([k, v]) => `${k} ${fmt(v)}`)
          .join(', '),
      );
    if (m.checks.length) {
      L.push('', '| Group | Check | Status | Difference | Tolerance |', '| --- | --- | --- | --- | --- |');
      for (const c of m.checks) L.push(`| ${c.group} | ${c.name} | ${c.status} | ${fmt(c.diff)} | ${fmt(c.tol)} |`);
    }
    L.push('');
  }
  return `${L.join('\n')}\n`;
}

export interface SweepCheck {
  status: Status;
  rows: { name: string; gainDb: number; psdDbfsHz: number }[];
  slopes: { from: string; to: string; dbPsdPerDbGain: number }[];
  tolDb: number;
  rule: string;
}
/** Noise recordings at several tuner gains: the floor must not fall as the gain rises (reported slope per dB of gain, not graded). */
export function gainSweep(reports: Report[]): SweepCheck | null {
  const rs = reports
    .filter((r) => r.recording.kind === 'noise' && r.recording.gainDb !== null)
    .sort((a, b) => (a.recording.gainDb ?? 0) - (b.recording.gainDb ?? 0));
  if (rs.length < 2) return null;
  const psd = (r: Report) => r.metrics.find((m) => m.id === 'noise_psd_dbfs_hz')!.values.ts as number;
  const tol = relDb(K_SIGMA * Math.SQRT2 * Math.max(...rs.map((r) => r.noiseSdRel)));
  const slopes: SweepCheck['slopes'] = [];
  let ok = true;
  for (let i = 1; i < rs.length; i++) {
    const a = rs[i - 1]!;
    const b = rs[i]!;
    const d = psd(b) - psd(a);
    if (d < -tol) ok = false;
    slopes.push({
      from: a.recording.name,
      to: b.recording.name,
      dbPsdPerDbGain: d / ((b.recording.gainDb ?? 0) - (a.recording.gainDb ?? 0)),
    });
  }
  return {
    status: ok ? 'pass' : 'fail',
    rows: rs.map((r) => ({ name: r.recording.name, gainDb: r.recording.gainDb ?? 0, psdDbfsHz: psd(r) })),
    slopes,
    tolDb: tol,
    rule: 'A higher tuner gain must not lower the noise floor by more than 5 sigma of the difference of two band-mean estimates. The slope is reported: tuner gain steps are not exact and the 8-bit quantisation floor flattens it at low gain.',
  };
}
