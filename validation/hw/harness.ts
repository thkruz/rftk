/**
 * Hardware validation harness, round 1: RTL-SDR cu8 (or HackRF ci8) recordings through the production DSP pipeline on every available backend,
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
import { assessFitness, type FitBand, type FitEffect, type Fitness, judgeFitness } from './fitness.js';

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
  /** Predicted standard deviation of one recording of this metric, in the metric's unit, from the estimator statistics the tolerances use (TOLERANCES.md section 10). Absent where no formula exists. */
  sd1?: number;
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
  /** Deviation that is 100 % modulation of a broadcast FM transmitter (ITU-R BS.450-4: 75 kHz). */
  fmFullDevHz: number;
  /** ITU-R BS.450-4 pilot injection window, percent of fmFullDevHz. */
  pilotInjectionPct: [number, number];
  /** ITU-R BS.450-4 pilot frequency tolerance about 19 kHz. */
  pilotFreqTolHz: number;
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
  fmFullDevHz: 75_000,
  pilotInjectionPct: [8, 10],
  pilotFreqTolHz: 2,
};

/** Wire format of a recording: SigMF `cu8` (RTL-SDR, offset binary) or SigMF `ci8` (HackRF, two's complement; rftk calls it cs8). */
export type SampleFormat = 'cu8' | 'cs8';

/**
 * The decimated rate must hold the channel filter: the pass band (cutoff each side of 0 Hz) needs a rate of at least 2 x cutoff, and
 * the transition band (about 16 % of the cutoff for the 301-tap Hann-windowed sinc) must not fold back into it. The configured
 * decimation is a ceiling; at a lower input rate it is reduced so that fs / decim stays at or above 2.32 x cutoff. Left fixed at 8,
 * a 1.024 MS/s recording decimates to 128 kHz, below the 220 kHz the broadcast channel filter passes, so the filter pass band folds
 * onto itself and the demodulated deviation is clipped and aliased (observed: pilot deviation 4402 Hz against 7252 Hz at 2.048 MS/s).
 */
export const MIN_DECIMATED_RATE_OVER_CUTOFF = 2.32;
export function effectiveDecim(fs: number, cfg: HarnessConfig): number {
  return Math.max(1, Math.min(cfg.decim, Math.floor(fs / (MIN_DECIMATED_RATE_OVER_CUTOFF * cfg.firCutoffHz))));
}
/** Reason an FM channel at this offset cannot be extracted or graded at this input rate, or null when it can. */
export function fmChannelNa(fs: number, offsetHz: number, cfg: HarnessConfig): { channel: string | null; acr: string | null } {
  const half = fs / 2;
  const channel =
    fs < MIN_DECIMATED_RATE_OVER_CUTOFF * cfg.firCutoffHz
      ? `the sample rate ${fs} Hz is below ${MIN_DECIMATED_RATE_OVER_CUTOFF} x the ${cfg.firCutoffHz} Hz channel filter cutoff, so no decimation holds the channel`
      : Math.abs(offsetHz) + cfg.firCutoffHz > half
        ? `the channel at ${offsetHz} Hz offset with a ${cfg.firCutoffHz} Hz filter cutoff does not fit inside the +-${half} Hz band`
        : null;
  const reach = Math.abs(offsetHz) + 1.5 * cfg.channelBwHz;
  const acr =
    channel ?? (reach > half ? `the adjacent channel (out to ${reach} Hz from the tuned centre) is outside the +-${half} Hz band` : null);
  return { channel, acr };
}

export interface Recording {
  name: string;
  /** SigMF core:datatype as written in the metadata. */
  datatype: 'cu8' | 'ci8';
  /** The rftk IqFormat the bytes are converted with. */
  format: SampleFormat;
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
  /** Deviation of the dominant modulating tone (the 19 kHz pilot for a stereo multiplex without strong low-frequency programme). */
  peakDevHz?: number;
  /** Stereo multiplex only: frequency and deviation of the pilot line, whatever the dominant tone is. */
  pilotHz?: number;
  pilotDevHz?: number;
  /** 99.9th percentile of |f - median| of the noise-free increments at the decimated rate, Hz (multiplex synthetic only). */
  peakSwingHz?: number;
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
  /** Stationarity of the recording over buffer-length sample periods (fitness.ts, TOLERANCES.md section 11). */
  fitness: Fitness;
  summary: Record<Group, { pass: number; fail: number }> & {
    na: number;
    reported: number;
    fail: number;
    pass: number;
    /** 'unfit': the recording is not stationary enough to judge the library with; the check results are kept but are not evidence about it. */
    verdict: 'pass' | 'fail' | 'unfit';
  };
}

// ---------------------------------------------------------------- recording

export function readRecording(metaPath: string): Recording {
  const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
  const g = meta.global ?? {};
  const datatype = g['core:datatype'];
  if (datatype !== 'cu8' && datatype !== 'ci8') throw new Error(`core:datatype must be cu8 or ci8, got ${String(datatype)}`);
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
    datatype,
    format: datatype === 'ci8' ? 'cs8' : 'cu8',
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

export async function loadBackends(want: BackendId[]): Promise<{ ready: BackendId[]; notRun: Record<string, string> }> {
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
export function convertChunk(backend: BackendId, bytes: Uint8Array, format: SampleFormat = 'cu8'): Float32Array {
  if (backend === 'ts') {
    const out = new Float32Array(bytes.length);
    // convertIq reads element values: signed samples need a signed view of the same bytes.
    convertIq(format, format === 'cs8' ? new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length) : bytes, out);
    return out;
  }
  const impl = (backend === 'native' ? registeredBackend('native')?.impl : getWasmBackend(backend)) as
    | { convert(f: string, w: Uint8Array): Float32Array }
    | undefined;
  if (!impl) throw new Error(`backend ${backend} is not loaded`);
  return impl.convert(format, bytes);
}

/** Calls `fn(iq, firstSample)` for consecutive bounded chunks of the first `count` samples, converted by `backend`, in order. */
function forEachConverted(
  backend: BackendId,
  bytes: Uint8Array,
  count: number,
  format: SampleFormat,
  fn: (iq: Float32Array, first: number) => void,
): void {
  for (let s0 = 0; s0 < count; s0 += chunkSamples) {
    const c = Math.min(chunkSamples, count - s0);
    fn(convertChunk(backend, bytes.subarray(2 * s0, 2 * (s0 + c)), format), s0);
  }
}

/** Linear Welch spectrum P_k = |FFT(w x)|^2 / (sum w)^2 over `frames` segments of `n` samples, from the production Pipeline. */
export function pipelineSpectrum(
  backend: BackendId,
  bytes: Uint8Array,
  fs: number,
  window: WindowName,
  n: number,
  frames: number,
  format: SampleFormat = 'cu8',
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
  // The engine checks the typed array against the format: signed samples go in as a signed view of the same bytes.
  const view = format === 'cs8' ? new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length) : bytes;
  const pipe = new Pipeline(spec, { format, sampleRateHz: fs, centerFrequencyHz: null }, { backend });
  try {
    const count = frames * n;
    // Push in whole-frame chunks: a full recording exceeds the engine's per-frame input limit.
    const chunk = Math.max(1, Math.floor(chunkSamples / n)) * n;
    const out = [];
    for (let s0 = 0; s0 < count; s0 += chunk) {
      const c = Math.min(chunk, count - s0);
      out.push(...pipe.push({ data: view.subarray(2 * s0, 2 * (s0 + c)), count: c, startSample: BigInt(s0) }));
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

// ---------------------------------------------------------------- FM statistics: swing quantile and the 19 kHz pilot line

/** Quadrature demodulation of the decimated channel IQ: phase increment between consecutive samples, cycles per sample (f64). */
function incrementsOf(iq: Float32Array): Float64Array {
  const n = iq.length / 2;
  const out = new Float64Array(n - 1);
  for (let k = 1; k < n; k++) {
    const re = iq[2 * k]!;
    const im = iq[2 * k + 1]!;
    const pr = iq[2 * k - 2]!;
    const pi = iq[2 * k - 1]!;
    out[k - 1] = Math.atan2(im * pr - re * pi, re * pr + im * pi) / (2 * Math.PI);
  }
  return out;
}

const SWING_P = 0.999;
/** Quantile with linear interpolation between order statistics (NumPy's default). `sorted` ascending. */
function quantileSorted(sorted: Float64Array, p: number): number {
  const pos = p * (sorted.length - 1);
  const i = Math.floor(pos);
  const f = pos - i;
  return sorted[i]! + (i + 1 < sorted.length ? f * (sorted[i + 1]! - sorted[i]!) : 0);
}
const lowerBound = (a: Float64Array, v: number): number => {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m]! < v) lo = m + 1;
    else hi = m;
  }
  return lo;
};

/** Empirical peak swing: 99.9th percentile of |f - median f| in Hz (production side: the harness computes it from the production IQ, see TOLERANCES.md section 6). */
export function swingOf(inc: Float64Array, fsDec: number): { swing: number; abs: Float64Array } {
  const s = Float64Array.from(inc).sort();
  const n = s.length;
  const med = n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
  const abs = new Float64Array(n);
  for (let i = 0; i < n; i++) abs[i] = Math.abs(inc[i]! - med) * fsDec;
  const sorted = Float64Array.from(abs).sort();
  return { swing: quantileSorted(sorted, SWING_P), abs };
}

export interface FmStats {
  /** Standard deviation (Hz) of the p = 0.999 quantile of |f - median|, clustered exceedances (TOLERANCES.md section 6). */
  sdSwingHz: number;
  /** Local decay rate of the tail density, 1/Hz. */
  lambda: number;
  /** Declustered exceedance count used as the effective sample. */
  clusters: number;
  /** Per-sample noise standard deviation of the increments near the pilot, Hz (guard-band median). */
  noiseSdHz: number;
  pilot: { detected: boolean; peakPower: number; threshold: number; minDetectableHz: number; bins: number };
}

function fftPow2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a]! += tr;
        im[a]! += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

export const PILOT_HZ = 19_000;
/** Half width of the pilot search and fit window, Hz (TOLERANCES.md section 7 gives the basis). */
export const PILOT_WINDOW_HZ = 50;

export interface PilotFit {
  /** Fitted frequency of the line, Hz. */
  freqHz: number;
  /** Fitted amplitude of the increments at that frequency, Hz (before dividing out the demodulator gain). */
  ampHz: number;
  /** True when the fit ended within 1 Hz of the window edge: no line inside the window, the maximum is the edge. */
  atEdge: boolean;
}

/** Least squares inc[n] ~ c + a cos(2 pi f n) + b sin(2 pi f n) at f (cycles per sample); returns the amplitude in the unit of inc. */
function lsAmplitude(inc: Float64Array, f: number): number {
  const n = inc.length;
  let sc = 0;
  let ss = 0;
  let scc = 0;
  let sss = 0;
  let scs = 0;
  let sy = 0;
  let syc = 0;
  let sys = 0;
  for (let i = 0; i < n; i++) {
    const ph = 2 * Math.PI * ((f * i) % 1);
    const c = Math.cos(ph);
    const sn = Math.sin(ph);
    const y = inc[i]!;
    sc += c;
    ss += sn;
    scc += c * c;
    sss += sn * sn;
    scs += c * sn;
    sy += y;
    syc += y * c;
    sys += y * sn;
  }
  // Normal equations for (c, a, b), solved by Cramer's rule.
  const m = [
    [n, sc, ss],
    [sc, scc, scs],
    [ss, scs, sss],
  ] as const;
  const det3 = (a: readonly (readonly number[])[]) =>
    a[0]![0]! * (a[1]![1]! * a[2]![2]! - a[1]![2]! * a[2]![1]!) -
    a[0]![1]! * (a[1]![0]! * a[2]![2]! - a[1]![2]! * a[2]![0]!) +
    a[0]![2]! * (a[1]![0]! * a[2]![1]! - a[1]![1]! * a[2]![0]!);
  const rhs = [sy, syc, sys];
  const d = det3(m);
  const col = (k: number) => det3(m.map((row, r) => row.map((v, c) => (c === k ? rhs[r]! : v))));
  return Math.hypot(col(1) / d, col(2) / d);
}

/**
 * Least squares sinusoid fit to the demodulated increments in PILOT_WINDOW_HZ about 19 kHz (production output, any backend).
 * Coarse: the increments are mixed to the window centre and summed in blocks of 512 (500 Hz sampling at 256 kS/s), a 0.05 Hz DFT scan of
 * the block series finds the line; fine: golden-section on the least squares amplitude over the whole record, within +/- max(0.2 Hz, 1 / T).
 */
export function fitPilot(inc: Float64Array, fsDec: number): PilotFit {
  const n = inc.length;
  const block = 512;
  const nb = Math.floor(n / block);
  const br = new Float64Array(nb);
  const bi = new Float64Array(nb);
  for (let k = 0; k < nb; k++) {
    let r = 0;
    let q = 0;
    for (let i = k * block; i < (k + 1) * block; i++) {
      const ph = 2 * Math.PI * (((PILOT_HZ / fsDec) * i) % 1);
      r += inc[i]! * Math.cos(ph);
      q -= inc[i]! * Math.sin(ph);
    }
    br[k] = r;
    bi[k] = q;
  }
  const tb = block / fsDec;
  let best = -1;
  let fBest = PILOT_HZ;
  const step = 0.05;
  for (let df = -PILOT_WINDOW_HZ; df <= PILOT_WINDOW_HZ + 1e-9; df += step) {
    let r = 0;
    let q = 0;
    for (let k = 0; k < nb; k++) {
      const ph = 2 * Math.PI * ((df * k * tb) % 1);
      const c = Math.cos(ph);
      const sn = Math.sin(ph);
      r += br[k]! * c + bi[k]! * sn;
      q += bi[k]! * c - br[k]! * sn;
    }
    const pw = r * r + q * q;
    if (pw > best) {
      best = pw;
      fBest = PILOT_HZ + df;
    }
  }
  const half = Math.max(0.2, fsDec / n);
  let a = Math.max(PILOT_HZ - PILOT_WINDOW_HZ, fBest - half) / fsDec;
  let b = Math.min(PILOT_HZ + PILOT_WINDOW_HZ, fBest + half) / fsDec;
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a);
  let d = a + g * (b - a);
  let fc = lsAmplitude(inc, c);
  let fd = lsAmplitude(inc, d);
  for (let it = 0; it < 40; it++) {
    if (fc > fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - g * (b - a);
      fc = lsAmplitude(inc, c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + g * (b - a);
      fd = lsAmplitude(inc, d);
    }
  }
  const f = ((a + b) / 2) * fsDec;
  return { freqHz: f, ampHz: lsAmplitude(inc, (a + b) / 2) * fsDec, atEdge: Math.abs(f - PILOT_HZ) > PILOT_WINDOW_HZ - 1 };
}
const PILOT_FALSE_ALARM = 1e-6;
/** Guard bands either side of the pilot where a stereo broadcast carries no programme (above the 15 kHz audio, below the 23 kHz stereo band). */
const GUARD_HZ: [number, number][] = [
  [16_000, 18_000],
  [20_000, 22_000],
];

/** Swing quantile uncertainty and pilot-line detection from the increments of the decimated channel (TOLERANCES.md sections 6 and 7). */
export function fmStats(inc: Float64Array, fsDec: number, abs: Float64Array, swing: number): FmStats {
  const n = abs.length;
  const sorted = Float64Array.from(abs).sort();
  const eta = 0.05;
  const cnt = (a: number, b: number) => lowerBound(sorted, b) - lowerBound(sorted, a);
  const dens = Math.max(cnt(swing * (1 - eta), swing * (1 + eta)), 1) / (n * 2 * eta * swing);
  const cl = Math.max(cnt(swing * (1 - 2 * eta), swing), 1);
  const cr = Math.max(cnt(swing, swing * (1 + 2 * eta)), 0.5);
  const lambda = Math.max(0, Math.log(cl / cr) / (2 * eta * swing));
  const gap = Math.ceil(fsDec / 30_000);
  let clusters = 0;
  let last = -Infinity;
  for (let i = 0; i < n; i++)
    if (abs[i]! > swing) {
      if (i - last > gap) clusters++;
      last = i;
    }
  const nEff = Math.min(n, Math.max(clusters, 1) / (1 - SWING_P));
  const sdSwingHz = Math.sqrt((SWING_P * (1 - SWING_P)) / nEff) / dens;

  // Pilot line: Hann periodogram of the mean-removed increments (Hz), single periodogram of the largest power-of-two prefix.
  const m = 2 ** Math.floor(Math.log2(inc.length));
  let mean = 0;
  for (let i = 0; i < m; i++) mean += inc[i]!;
  mean /= m;
  const re = new Float64Array(m);
  const im = new Float64Array(m);
  let sw = 0;
  let sw2 = 0;
  for (let i = 0; i < m; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / m);
    sw += w;
    sw2 += w * w;
    re[i] = (inc[i]! - mean) * fsDec * w;
  }
  fftPow2(re, im);
  const binHz = fsDec / m;
  const pw = (k: number) => re[k]! * re[k]! + im[k]! * im[k]!;
  const guard: number[] = [];
  for (const [a, b] of GUARD_HZ) for (let k = Math.ceil(a / binHz); k <= Math.floor(b / binHz); k++) guard.push(pw(k));
  guard.sort((x, y) => x - y);
  const med = guard.length ? guard[Math.floor(guard.length / 2)]! : 0;
  // For Gaussian noise |X_k|^2 is exponential with mean sigma^2 sum(w^2): the median is mean ln 2.
  const noiseVar = med / Math.LN2 / sw2; // Hz^2 per sample
  const k0 = Math.round((PILOT_HZ - PILOT_WINDOW_HZ) / binHz);
  const k1 = Math.round((PILOT_HZ + PILOT_WINDOW_HZ) / binHz);
  let peak = 0;
  for (let k = k0; k <= k1; k++) peak = Math.max(peak, pw(k));
  const bins = k1 - k0 + 1;
  const threshold = noiseVar * sw2 * Math.log(bins / PILOT_FALSE_ALARM);
  return {
    sdSwingHz,
    lambda,
    clusters,
    noiseSdHz: Math.sqrt(noiseVar),
    pilot: {
      detected: guard.length > 0 && peak > threshold,
      peakPower: peak,
      threshold,
      minDetectableHz: (2 * Math.sqrt(threshold)) / sw,
      bins,
    },
  };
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
  /** FM only, ts backend only: swing quantile and pilot-line statistics. */
  stats: FmStats | null;
  /** FM only, every backend: least squares pilot fit to that backend's demodulated increments. */
  pilot: PilotFit | null;
}

function production(backend: BackendId, rec: Recording, bytes: Uint8Array, cfg: HarnessConfig): Production {
  const fs = rec.fs;
  const n = cfg.nSeg;
  const frames = Math.floor(bytes.length / 2 / n);
  const used = frames * n;
  const hann = pipelineSpectrum(backend, bytes, fs, 'hann', n, frames, rec.format);
  const rect = pipelineSpectrum(backend, bytes, fs, 'rect', n, frames, rec.format);
  // Streamed in bounded chunks; the running sums keep one accumulator each, so the result equals the one-shot loop bit for bit.
  const keepIq = rec.kind === 'fm' ? new Float32Array(2 * used) : null;
  let si = 0;
  let sq = 0;
  let pw = 0;
  forEachConverted(backend, bytes, used, rec.format, (iq, first) => {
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
  forEachConverted(backend, bytes, used, rec.format, (iq) => {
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
  let stats: FmStats | null = null;
  let pilot: PilotFit | null = null;
  const chNa = rec.kind === 'fm' ? fmChannelNa(fs, (rec.channelHz ?? rec.centerHz) - rec.centerHz, cfg) : null;
  if (rec.kind === 'fm' && chNa?.channel === null) {
    const centre = (rec.channelHz ?? rec.centerHz) - rec.centerHz;
    const ch = (c: number) => channelPower(hann.p, hann.enbw, n, fs, c, cfg.channelBwHz, cfg.excludeHz);
    v.channel_power_dbfs = db10(ch(centre));
    if (chNa.acr === null) {
      v.acr_upper_db = db10(ch(centre) / ch(centre + cfg.channelBwHz));
      v.acr_lower_db = db10(ch(centre) / ch(centre - cfg.channelBwHz));
    }
    const ex = channelExtract(keepIq!, fs, centre, cfg);
    fsDec = ex.fsDec;
    fmLen = ex.iq.length / 2;
    fir = ex.fir;
    const m = measureFm(backend, ex.iq);
    v.cfo_hz = m.carrierCps * fsDec;
    v.mod_freq_hz = m.modFreqCps * fsDec;
    // The dominant-tone result of measureFm: reported, never used by the pilot rule (a programme tone can dominate the pilot).
    v.tone_deviation_hz = m.peakDeviationCps * fsDec;
    // Production-side increments: the harness computes them from the production IQ (the backend demod/increments kernel is not exported).
    const inc = incrementsOf(ex.iq);
    // The pilot is measured directly: least squares sinusoid in a narrow window about 19 kHz, on this backend's output.
    pilot = fitPilot(inc, fsDec);
    v.pilot_frequency_hz = pilot.freqHz;
    v.pilot_deviation_hz = pilot.ampHz;
    const { swing, abs } = swingOf(inc, fsDec);
    v.peak_dev_empirical_hz = swing;
    if (backend === 'ts') stats = fmStats(inc, fsDec, abs, swing);
  }
  return { vals: v, p: hann.p, enbw: hann.enbw, pRect: rect.p, fsDec, fmLen, fir, stats, pilot };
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

function runReference(
  python: string,
  rec: Recording,
  cfg: HarnessConfig,
  outDir: string,
  fm: { toneHz: number | null; pilotHz: number | null } | null,
): RefOut {
  const channelOffset = rec.channelHz === null ? 0 : rec.channelHz - rec.centerHz;
  const c = {
    data: rec.dataPath,
    datatype: rec.datatype,
    fs: rec.fs,
    // A channel the rate cannot hold is not extracted (the metrics are not applicable), so the reference runs its noise path only.
    kind: rec.kind === 'fm' && fmChannelNa(rec.fs, channelOffset, cfg).channel !== null ? 'noise' : rec.kind,
    n_seg: cfg.nSeg,
    n_ref: cfg.nRef,
    noise_band_hz: [(cfg.noiseBandFrac[0] * rec.fs) / 2, (cfg.noiseBandFrac[1] * rec.fs) / 2],
    exclude_hz: cfg.excludeHz,
    channel_offset_hz: channelOffset,
    channel_bw_hz: cfg.channelBwHz,
    decim: cfg.decim,
    fir_taps: cfg.firTaps,
    fir_cutoff_hz: cfg.firCutoffHz,
    pilot_centre_hz: PILOT_HZ,
    pilot_window_hz: PILOT_WINDOW_HZ,
    ...(fm?.toneHz == null ? {} : { fm_hz: fm.toneHz }),
    ...(fm?.pilotHz == null ? {} : { pilot_hz: fm.pilotHz }),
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

const REPORTED = new Set(['dc_i', 'dc_q', 'dc_spike_db', 'iq_gain_imbalance_db', 'iq_phase_error_deg']);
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
  tone_deviation_hz: 'Hz',
  pilot_deviation_hz: 'Hz',
  pilot_frequency_hz: 'Hz',
  peak_dev_empirical_hz: 'Hz',
};
const NOISE_ONLY = ['noise_psd_dbfs_hz', 'noise_psd_rect_dbfs_hz', 'enbw_hann_vs_rect_db'];
const FM_ONLY = [
  'channel_power_dbfs',
  'acr_upper_db',
  'acr_lower_db',
  'cfo_hz',
  'mod_freq_hz',
  'tone_deviation_hz',
  'pilot_deviation_hz',
  'pilot_frequency_hz',
  'peak_dev_empirical_hz',
];

export async function runHarness(o: HarnessOptions): Promise<Report> {
  const cfg0: HarnessConfig = { ...DEFAULT_CONFIG, ...o.config };
  chunkSamples = o.chunkSamples ?? DEFAULT_CHUNK_SAMPLES;
  const rec = readRecording(o.meta);
  const cfg: HarnessConfig = { ...cfg0, decim: effectiveDecim(rec.fs, cfg0) };
  mkdirSync(o.outDir, { recursive: true });
  const { ready, notRun } = await loadBackends(o.backends ?? ['ts', 'wasm', 'wasm-simd', 'native']);
  let bytes = rec.bytes;
  if (o.inject?.productionScale !== undefined) {
    const s = o.inject.productionScale;
    bytes =
      rec.format === 'cs8'
        ? Uint8Array.from(rec.bytes, (b) => Math.min(127, Math.max(-128, Math.round(((b << 24) >> 24) * s))) & 0xff)
        : Uint8Array.from(rec.bytes, (b) => Math.min(255, Math.max(0, Math.round(127.5 + (b - 127.5) * s))));
  }
  const prod: Record<string, Production> = {};
  for (const b of ready) {
    prod[b] = production(b, rec, bytes, cfg);
    const bias = o.inject?.backendBiasDb?.[b];
    if (bias) {
      for (const id of ['noise_psd_dbfs_hz', 'channel_power_dbfs']) if (id in prod[b]!.vals) prod[b]!.vals[id]! += bias;
      for (const id of ['pilot_deviation_hz', 'tone_deviation_hz']) if (id in prod[b]!.vals) prod[b]!.vals[id]! *= 10 ** (bias / 20);
    }
  }
  const ts = prod.ts!;
  const n = cfg.nSeg;
  const fs = rec.fs;
  const frames = Math.floor(bytes.length / 2 / n);
  const reference =
    o.python && existsSync(o.python)
      ? runReference(
          o.python,
          rec,
          cfg,
          o.outDir,
          rec.kind === 'fm' ? { toneHz: ts.vals.mod_freq_hz ?? null, pilotHz: ts.vals.pilot_frequency_hz ?? null } : null,
        )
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
    'tone_deviation_hz',
    'pilot_deviation_hz',
    'pilot_frequency_hz',
    'peak_dev_empirical_hz',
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

  const DB_PER_REL = 10 / Math.LN10;
  /** One-recording standard deviation of each metric (small-sd limit of the dB conversion), the quantity the K = 5 tolerances multiply. */
  const predictedSd = (id: string): number | undefined => {
    switch (id) {
      case 'noise_psd_dbfs_hz':
        return DB_PER_REL * sdPsdProd;
      case 'noise_psd_rect_dbfs_hz':
        return DB_PER_REL * sdPsdRect;
      case 'enbw_hann_vs_rect_db':
        return DB_PER_REL * Math.hypot(sdPsdProd, sdPsdRect);
      case 'parseval_total_power_db':
        return DB_PER_REL * Math.SQRT2 * sdPars;
      case 'channel_power_dbfs':
        return DB_PER_REL * sdCh(centre);
      case 'pilot_frequency_hz':
        return ts.stats && ts.pilot ? pilotUncertainty(ts.stats, ts, fs, ts.pilot.ampHz, numFreq).sdF : undefined;
      case 'pilot_deviation_hz':
        return ts.stats && ts.pilot ? pilotUncertainty(ts.stats, ts, fs, ts.pilot.ampHz, numFreq).sdAmp : undefined;
      case 'peak_dev_empirical_hz':
        return ts.stats?.sdSwingHz;
      default:
        return undefined;
    }
  };

  const chNaAll = rec.kind === 'fm' ? fmChannelNa(fs, (rec.channelHz ?? rec.centerHz) - rec.centerHz, cfg) : null;
  const fmNa = (id: string): string | null => (id.startsWith('acr_') ? chNaAll?.acr : chNaAll?.channel) ?? null;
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
    const fmReason = fmNa(id);
    if (isFmOnly && fmReason) {
      Object.assign(r, { status: 'na', naReason: fmReason });
      results.push(r);
      continue;
    }
    if (id === 'pilot_frequency_hz' || id === 'pilot_deviation_hz') {
      // The pilot metrics exist only where a stereo pilot is present in the window about 19 kHz.
      const na = pilotNa(ts.stats!, ts.pilot!);
      if (na) {
        Object.assign(r, { status: 'na', naReason: na });
        results.push(r);
        continue;
      }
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
    let ruleIndep = 'Welch band variance of both estimators plus one bin at each band edge (TOLERANCES.md section 4).';
    let ruleTruth = 'estimator statistics for the known noise and carrier (TOLERANCES.md section 5)';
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
      case 'pilot_frequency_hz':
      case 'pilot_deviation_hz': {
        // Fit of the same estimator to each backend's increments: rounding bound. Reference: its own search, same data. Truth: estimator uncertainty (TOLERANCES.md section 7).
        tolBackend = tolRefMatched = tolRefIndep = numFreq;
        ruleNum = 'f32 rounding of the decimated IQ and f64 summation (TOLERANCES.md section 3)';
        ruleIndep =
          'Same least squares line, separate implementation (FFT peak, golden section) on the same samples: rounding bound (TOLERANCES.md section 7).';
        const unc = pilotUncertainty(ts.stats!, ts, fs, ts.pilot!.ampHz, numFreq);
        tolTruth = id === 'pilot_frequency_hz' ? unc.freq : unc.ampRaw;
        ruleTruth =
          '5 sigma of the least squares estimator in the measured noise plus the channel filter gain error at 19 kHz and rounding (TOLERANCES.md section 7)';
        break;
      }
      case 'cfo_hz':
      case 'tone_deviation_hz':
      case 'mod_freq_hz':
        tolBackend = tolRefMatched = numFreq;
        ruleNum = 'f32 rounding of the decimated IQ and f64 summation (TOLERANCES.md section 3)';
        if (id === 'mod_freq_hz') {
          tolRefIndep = ts.fsDec / ts.fmLen;
          tolTruth = ts.fsDec / ts.fmLen;
        } else if (o.truth?.carrierPower !== undefined && ts.fir) {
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
      case 'peak_dev_empirical_hz': {
        const st = ts.stats!;
        // Matched estimator on the same increments: the quantile is 1-Lipschitz in the sup norm, so rounding bounds the difference.
        tolBackend = tolRefMatched = numFreq;
        // Independent: the reference uses decimation phase 4 of 8 (another sample set); two estimates, variance at most twice one (TOLERANCES.md section 6).
        tolRefIndep = K_SIGMA * Math.SQRT2 * st.sdSwingHz + numFreq;
        ruleIndep =
          'Order-statistic variance of the 99.9th percentile of both estimates (clustered exceedances, density from the data), 5 sigma of the difference, sqrt(2) x one (TOLERANCES.md section 6).';
        if (o.truth?.carrierPower !== undefined && ts.fir) {
          const pn = (o.truth.noiseVar / fs) * ts.fir.noiseBw;
          const sPhi = Math.sqrt(pn / (2 * (o.truth.carrierPower ?? 1)));
          const sIncHz = (Math.SQRT2 * sPhi * ts.fsDec) / (2 * Math.PI);
          const swing = o.truth.peakSwingHz ?? 0;
          const ripple = firRipple(ts.fir.h, fs, swing + 60_000);
          // Noise displaces the quantile by lambda sigma^2 / 2 (tail e^(-lambda x) convolved with N(0, sigma^2)) and by sigma / sqrt(clusters) (mean displacement of the points near it); plus sampling (other decimation phase, trimmed record) and filter gain error.
          tolTruth =
            K_SIGMA * st.sdSwingHz +
            (st.lambda * sIncHz * sIncHz) / 2 +
            (K_SIGMA * sIncHz) / Math.sqrt(Math.max(st.clusters, 1)) +
            ripple * swing;
          ruleTruth =
            'order-statistic variance of the 99.9th percentile plus the noise displacement of the quantile and the filter gain error (TOLERANCES.md section 6)';
        }
        break;
      }
      default:
        tolBackend = tolRefMatched = numDb; // reported metrics: tolerance shown for information only
    }
    r.sd1 = predictedSd(id);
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
    if (id === 'pilot_frequency_hz') {
      // Broadcast rule on the pilot frequency.
      const f = ts.pilot!.freqHz;
      const unc = pilotUncertainty(ts.stats!, ts, fs, ts.pilot!.ampHz, numFreq);
      const diff = Math.max(0, Math.abs(f - PILOT_HZ) - cfg.pilotFreqTolHz);
      r.checks.push({
        group: 'consistency',
        name: `pilot frequency within ${PILOT_HZ} Hz +/- ${cfg.pilotFreqTolHz} Hz`,
        against: `${PILOT_HZ} Hz`,
        status: diff <= unc.freq ? 'pass' : 'fail',
        diff,
        tol: unc.freq,
        rule: 'Broadcast rule (ITU-R BS.450-4): the stereo pilot is 19 kHz +/- 2 Hz. diff is the distance outside that window; tol is only the estimator uncertainty, 5 sigma of the Cramer-Rao bound for a sinusoid in the measured noise plus numerical rounding (TOLERANCES.md section 7).',
      });
    }
    if (id === 'pilot_deviation_hz') {
      const lo = cfg.pilotInjectionPct[0] * 0.01 * cfg.fmFullDevHz;
      const hi = cfg.pilotInjectionPct[1] * 0.01 * cfg.fmFullDevHz;
      // The demodulator attenuates 19 kHz by sin(x)/x (0.991 at 256 kS/s); the rule is on the deviation, so divide it out (value and uncertainty).
      const gain = demodGain(ts.pilot!.freqHz, ts.fsDec);
      const dev = ts.pilot!.ampHz / gain;
      const unc = pilotUncertainty(ts.stats!, ts, fs, ts.pilot!.ampHz, numFreq);
      const diff = Math.max(0, lo - dev, dev - hi);
      r.checks.push({
        group: 'consistency',
        name: `pilot injection ${cfg.pilotInjectionPct[0]}-${cfg.pilotInjectionPct[1]} % of ${cfg.fmFullDevHz} Hz`,
        against: `${lo}-${hi} Hz`,
        status: diff <= unc.ampRaw / gain ? 'pass' : 'fail',
        diff,
        tol: unc.ampRaw / gain,
        rule: 'Broadcast rule (ITU-R BS.450-4): the stereo pilot deviates the carrier 8 to 10 % of the 75 kHz full deviation, 6.0 to 7.5 kHz (the fitted amplitude and its uncertainty are divided by the demodulator gain sin(x)/x first). diff is the distance outside that window; tol is only the estimator uncertainty: 5 sigma of the least-squares amplitude in the measured noise, plus the channel filter gain error at 19 kHz and rounding (TOLERANCES.md section 7).',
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
            id === 'peak_dev_empirical_hz'
              ? `${b} equals the NumPy reference (independent sample set: decimation phase 4 of ${cfg.decim})`
              : `${b} equals the NumPy reference (independent Welch: N=${cfg.nRef}, 50 % overlap)`,
            'reference',
            r.values[b],
            m.independent,
            tolRefIndep,
            ruleIndep,
          );
      }
    }
    if (o.truth && r.values.truth !== undefined && r.values.truth !== null && tolTruth !== null)
      for (const b of ready) add('truth', `${b} equals the known truth`, 'truth', r.values[b], r.values.truth, tolTruth, ruleTruth);
    if (o.truth && r.values.truth !== undefined && r.values.truth !== null && reported)
      for (const b of ready)
        add(
          'truth',
          `${b} against the known truth (reported only)`,
          'truth',
          r.values[b],
          r.values.truth,
          0,
          'front-end artefact: reported, not used to fail',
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
  // Recording fitness: a level change locked to a buffer-length sample period, and what it alone does to each graded power check.
  const fitBands: FitBand[] =
    rec.kind === 'fm'
      ? [
          { name: 'channel', loHz: centre - cfg.channelBwHz / 2, hiHz: centre + cfg.channelBwHz / 2 },
          { name: 'upper adjacent', loHz: centre + cfg.channelBwHz / 2, hiHz: centre + 1.5 * cfg.channelBwHz },
          { name: 'lower adjacent', loHz: centre - 1.5 * cfg.channelBwHz, hiHz: centre - cfg.channelBwHz / 2 },
        ]
      : [
          { name: 'noise band, upper side', loHz: lo, hiHz: hi },
          { name: 'noise band, lower side', loHz: -hi, hiHz: -lo },
        ];
  fitBands.push({ name: 'whole recording', loHz: -fs / 2, hiHz: fs / 2 });
  const fit0 = assessFitness({ bytes: rec.bytes, format: rec.format, fs, bands: fitBands, nSeg: cfg.nSeg, nRef: cfg.nRef });
  const fb = (name: string) => fit0.bands.find((x) => x.band === name);
  const noisePr = ((fb('noise band, upper side')?.prodVsRefDb ?? 0) + (fb('noise band, lower side')?.prodVsRefDb ?? 0)) / 2;
  const noisePm = ((fb('noise band, upper side')?.prodVsMeanDb ?? 0) + (fb('noise band, lower side')?.prodVsMeanDb ?? 0)) / 2;
  // Band (or band difference) behind each power check: against the reference (different Welch layout) and against truth or the
  // time-domain power (a plain mean over time).
  const fitMap: [string, Group, number][] = [
    ['channel_power_dbfs', 'reference-independent', fb('channel')?.prodVsRefDb ?? 0],
    ['acr_upper_db', 'reference-independent', (fb('channel')?.prodVsRefDb ?? 0) - (fb('upper adjacent')?.prodVsRefDb ?? 0)],
    ['acr_lower_db', 'reference-independent', (fb('channel')?.prodVsRefDb ?? 0) - (fb('lower adjacent')?.prodVsRefDb ?? 0)],
    ['noise_psd_dbfs_hz', 'reference-independent', noisePr],
    ['channel_power_dbfs', 'truth', fb('channel')?.prodVsMeanDb ?? 0],
    ['noise_psd_dbfs_hz', 'truth', noisePm],
    ['parseval_total_power_db', 'consistency', fb('whole recording')?.prodVsMeanDb ?? 0],
  ];
  const effects: FitEffect[] = [];
  for (const [metric, group, predicted] of fitMap) {
    const c = results.find((m) => m.id === metric)?.checks.find((x) => x.group === group && (x.status === 'pass' || x.status === 'fail'));
    if (c && c.tol !== null) effects.push({ metric, group, predictedDb: Math.abs(predicted), tolDb: c.tol });
  }
  const fitness = judgeFitness(fit0, effects);
  groups.verdict = fitness.status === 'unfit' ? 'unfit' : groups.fail === 0 && groups.pass > 0 ? 'pass' : 'fail';
  const report: Report = {
    schema: 'rftk-hw-report/1',
    recording: {
      name: rec.name,
      fs: rec.fs,
      kind: rec.kind,
      centerHz: rec.centerHz,
      channelHz: rec.channelHz,
      gainDb: rec.gainDb,
      datatype: rec.datatype,
      format: rec.format,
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
    fitness,
    summary: groups,
  };
  writeFileSync(`${o.outDir}/${rec.name}.report.json`, `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(`${o.outDir}/${rec.name}.report.md`, renderMarkdown(report));
  return report;
}

/** Gain of the phase-increment demodulator at modulating frequency f: the increment is the mean frequency over one sample, sin(x)/x with x = pi f / fsDec. */
export function demodGain(f: number, fsDec: number): number {
  const x = (Math.PI * f) / fsDec;
  return x === 0 ? 1 : Math.sin(x) / x;
}

/** Reason the pilot metrics do not apply, or null when a pilot line is present in the window about 19 kHz. */
function pilotNa(st: FmStats, fit: PilotFit): string | null {
  if (!st.pilot.detected)
    return `no pilot line detected at ${PILOT_HZ} Hz +/- ${PILOT_WINDOW_HZ} Hz (peak power ${st.pilot.peakPower.toExponential(2)} under the threshold ${st.pilot.threshold.toExponential(2)}, false alarm 1e-6); mono or not a stereo broadcast`;
  if (fit.atEdge)
    return `the pilot fit ended at the edge of the +/- ${PILOT_WINDOW_HZ} Hz window (${fit.freqHz.toFixed(1)} Hz): no line inside the window`;
  return null;
}

/** Estimator uncertainty (Hz) of the pilot frequency and amplitude: 5 sigma, noise from the guard bands of the increments' periodogram. */
function pilotUncertainty(
  st: FmStats,
  ts: Production,
  fsIn: number,
  devHz: number,
  numFreq: number,
): { freq: number; ampRaw: number; sdF: number; sdAmp: number } {
  const n = ts.fmLen - 1;
  const s2 = st.noiseSdHz * st.noiseSdHz;
  const sdAmp = Math.sqrt((2 * s2) / n);
  // Cramer-Rao bound for the frequency of a real sinusoid (Kay): var = 24 sigma^2 / ((2 pi)^2 A^2 N (N^2 - 1)) in (cycles/sample)^2.
  const sdF = ts.fsDec * Math.sqrt((24 * s2) / ((2 * Math.PI) ** 2 * devHz * devHz * n * (n * n - 1)));
  const fir = ts.fir;
  const gainErr = fir ? firGainError(fir.h, fsIn, PILOT_HZ) : 0;
  return { freq: K_SIGMA * sdF + numFreq, ampRaw: K_SIGMA * sdAmp + gainErr * devHz + numFreq, sdF, sdAmp };
}

function finish(r: MetricResult): void {
  const s = r.checks.map((c) => c.status);
  r.status = s.includes('fail') ? 'fail' : s.includes('pass') ? 'pass' : 'reported';
}

/** |gain - 1| of the taps at one frequency (DFT of the taps; fs is the input rate). */
function firGainError(h: Float64Array, fs: number, f: number): number {
  let re = 0;
  let im = 0;
  for (let k = 0; k < h.length; k++) {
    const ph = (-2 * Math.PI * f * (k - (h.length - 1) / 2)) / fs;
    re += h[k]! * Math.cos(ph);
    im += h[k]! * Math.sin(ph);
  }
  return Math.abs(Math.hypot(re, im) - 1);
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
    case 'tone_deviation_hz':
      // What the quadrature demodulator reports: the deviation times its one-sample transfer gain (TOLERANCES.md section 5).
      return t.peakDevHz === undefined || t.modHz === undefined ? t.peakDevHz : t.peakDevHz * demodGain(t.modHz, t.fs / cfg.decim);
    case 'pilot_frequency_hz':
      return t.pilotHz;
    case 'pilot_deviation_hz':
      return t.pilotDevHz === undefined || t.pilotHz === undefined ? undefined : t.pilotDevHz * demodGain(t.pilotHz, t.fs / cfg.decim);
    case 'peak_dev_empirical_hz':
      return t.peakSwingHz;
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
    `Verdict: **${r.summary.verdict.toUpperCase()}**${r.fitness.status === 'marginal' ? ', marginal recording' : ''} (${r.summary.pass} pass, ${r.summary.fail} fail, ${r.summary.na} not applicable, ${r.summary.reported} reported)`,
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
  const ft = r.fitness;
  L.push(`## Recording fitness: ${ft.status.toUpperCase()}`, '', `${ft.reason[0]?.toUpperCase()}${ft.reason.slice(1)}.`);
  if (ft.status === 'marginal')
    L.push(
      '',
      'The verdict comes from the checks, but the level change uses more than half of the tolerance of at least one of them (table below). A pass on this recording is weaker evidence than a pass on a fit one, and a failure may be the recording; retake it if you can.',
    );
  if (ft.status === 'unfit')
    L.push(
      '',
      'The recording is not stationary over the sample period named above, so the tolerances below do not apply to it. Failed checks in this report are not evidence about the library; retake the recording.',
    );
  if (ft.bands.length) {
    L.push(
      '',
      `Power in ${ft.blockSamples}-sample blocks folded over power-of-two periods from ${ft.periodsTested[0]} to ${ft.periodsTested.at(-1)} samples; a folded bin counts at ${ft.sigma} standard errors. The recording is marginal when the predicted effect on a check exceeds ${ft.tolFraction * 100} % of that check's tolerance, and unfit when it exceeds the whole tolerance.`,
      '',
      '| Band | Significant | Largest z | Period [samples] | Depth [dB] | Production vs reference layout [dB] | Production vs plain mean [dB] |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const b of ft.bands)
      L.push(
        b.significant
          ? `| ${b.band} | yes | ${b.z.toFixed(1)} | ${b.periodSamples} | ${b.depthDb.toFixed(3)} | ${b.prodVsRefDb.toFixed(4)} | ${b.prodVsMeanDb.toFixed(4)} |`
          : `| ${b.band} | no | ${b.z.toFixed(1)} | - | - | - | - |`,
      );
    if (ft.effects.some((e) => e.predictedDb > 0)) {
      L.push('', '| Check | Predicted effect [dB] | Tolerance [dB] | Share of tolerance |', '| --- | --- | --- | --- |');
      for (const e of ft.effects)
        L.push(
          `| ${e.metric} (${e.group}) | ${e.predictedDb.toFixed(4)} | ${e.tolDb.toFixed(4)} | ${((100 * e.predictedDb) / e.tolDb).toFixed(0)} % |`,
        );
    }
  }
  L.push('');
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
  // The noise floor depends on the sample rate (the RTL2832 decimator folds more out-of-band noise in at a lower rate: 0.4 to 0.6 dB between
  // 1.024 and 2.048 MS/s on the hardware), so a sweep compares recordings of one sample rate only. Recordings at a rate that has no second
  // gain are left out; the rate with the most recordings is graded.
  const noise = reports.filter((r) => r.recording.kind === 'noise' && r.recording.gainDb !== null);
  const byRate = new Map<number, Report[]>();
  for (const r of noise) byRate.set(r.recording.fs, [...(byRate.get(r.recording.fs) ?? []), r]);
  const group = [...byRate.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  const rs = group.sort((a, b) => (a.recording.gainDb ?? 0) - (b.recording.gainDb ?? 0));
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
    rule: 'Recordings of one sample rate only. A higher tuner gain must not lower the noise floor by more than 5 sigma of the difference of two band-mean estimates. The slope is reported: tuner gain steps are not exact and the 8-bit quantisation floor flattens it at low gain.',
  };
}
