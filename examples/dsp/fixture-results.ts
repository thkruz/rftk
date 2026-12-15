/**
 * Result emitter for the reference fixtures (research/dsp-engine/reference/fixtures): reads each fixture file, runs it through one
 * production backend (convert, then the production Pipeline for the spectrum) and reports the metrics those kernels cover, in the
 * rftk-dsp-ref-result/1 format that check.py reads. Expectations are never read here; check.py compares against the manifest.
 *
 * Intended metric set (everything else is reported as missing on purpose, because no kernel computes it):
 *   convert     dc_i, dc_q, clip_fraction, peak_component, zero_runs, n_zero_runs
 *   spectrum    total_power_dbfs, band_power_dbfs, mean_psd_dbfs_hz (rect window), tone_freqs_hz, tone_powers_dbfs, snr_db,
 *               carrier_freq_hz, carrier_power_dbfs, freq_offset_hz, tone_power_dbfs, signal_power_dbfs, image_power_dbfs,
 *               image_freq_hz, image_rejection_db (4-term Blackman-Harris, line power integrated over the +-4 bin main lobe and divided by the ENBW)
 *   measure     initial_phase_rad, am_mod_index, am_mod_freq_hz, sideband_dbc, fm carrier/modulation/beta/bessel lines,
 *               discontinuity_indices, phase_jump_rad, symbol_rate_hz, n_symbols, evm_rms, ber, bit_errors, qpsk freq_offset_hz and
 *               phase_offset_mod_quarter_turn_rad (packages/dsp/src/measurements.ts; wasm and native run the Rust twin)
 * Not covered (informational, no tolerance): leakage_amp_ratio_at_weak_tone, carson_bandwidth_hz.
 */
import { readFileSync } from 'node:fs';
import type { GraphSpec, IqData, IqFormat, WindowName } from '@rftk/dsp-types';
import { registeredBackend } from '../../packages/dsp/src/backends/registry.js';
import { getWasmBackend } from '../../packages/dsp/src/backends/wasm.js';
import { Pipeline } from '../../packages/dsp/src/index.js';
import { convertIq } from '../../packages/dsp/src/kernels.js';
import {
  measureAm,
  measureDigital,
  measureFm,
  measureJumps,
  measureQpskCarrier,
  measureTonePhase,
} from '../../packages/dsp/src/measure-signal.js';
import { measureToneFrequencies } from '../../packages/dsp/src/measure-tones.js';
import type { DigitalConfig } from '../../packages/dsp/src/measurements.js';

type Backend = 'ts' | 'wasm' | 'wasm-simd' | 'native';
type Meta = Record<string, unknown>;
type Metrics = Record<string, number | number[] | number[][]>;

const FMT_CTOR = { cf32: Float32Array, cs16: Int16Array, cs8: Int8Array, cu8: Uint8Array } as const;
const BYTES = { cf32: 4, cs16: 2, cs8: 1, cu8: 1 } as const;

export function readIq(path: string, fmt: IqFormat): IqData {
  const b = readFileSync(path);
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  return new FMT_CTOR[fmt](ab, 0, ab.byteLength / BYTES[fmt]);
}

function engineConvert(backend: Backend, fmt: IqFormat, data: IqData): Float32Array {
  if (backend === 'ts') {
    const out = new Float32Array(data.length);
    convertIq(fmt, data, out);
    return out;
  }
  const impl = (backend === 'native' ? registeredBackend('native')?.impl : getWasmBackend(backend)) as
    | { convert(f: IqFormat, w: Uint8Array): Float32Array }
    | undefined;
  if (!impl) throw new Error(`backend ${backend} is not loaded`);
  return impl.convert(fmt, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
}

function spectrumOf(backend: Backend, fmt: IqFormat, data: IqData, fs: number, window: WindowName): { p: Float64Array; enbw: number } {
  const n = data.length / 2;
  const spec: GraphSpec = {
    schema: 'rftk-dsp-graph/1',
    blocks: [
      { id: 'cv', kind: 'convert' },
      { id: 'mix', kind: 'nco-mix', freqHz: 0, phaseRad: 0 },
      { id: 'lp', kind: 'fir', taps: [1], decimation: 1, precision: 'high' },
      { id: 'sp', kind: 'spectrum', size: n, window, averaging: { mode: 'linear', frames: 1 }, detector: 'power-average' },
    ],
    edges: [
      { from: 'cv.out', to: 'mix.in' },
      { from: 'mix.out', to: 'lp.in' },
      { from: 'lp.out', to: 'sp.in' },
    ],
    outputs: ['sp'],
  };
  const pipe = new Pipeline(spec, { format: fmt, sampleRateHz: fs, centerFrequencyHz: null }, { backend });
  try {
    const out = pipe.push({ data, count: n, startSample: 0n });
    if (out.length !== 1) throw new Error(`expected one spectrum, got ${out.length}`);
    const db = out[0]!.dbfs;
    const p = new Float64Array(db.length);
    for (let i = 0; i < db.length; i++) p[i] = 10 ** (db[i]! / 10);
    return { p, enbw: out[0]!.enbwBins };
  } finally {
    pipe.dispose();
  }
}

const binHz = (k: number, n: number, fs: number) => ((k < n / 2 ? k : k - n) * fs) / n;
const dbf = (x: number) => 10 * Math.log10(Math.max(x, 1e-300));

/**
 * Peaks by repeated maximum with a +-6 bin exclusion; each line is then integrated over the +-4 bins of the 4-term
 * Blackman-Harris main lobe (a bin shared by two lines goes to the nearer one) and divided by the ENBW. The centre is the power
 * centroid of the same bins, recentred once on the first estimate.
 */
function lines(p: Float64Array, enbw: number, fs: number, count: number): { f: number; power: number; bins: number[] }[] {
  const n = p.length;
  const taken = new Uint8Array(n);
  const peaks: number[] = [];
  for (let t = 0; t < count; t++) {
    let kp = -1;
    for (let k = 0; k < n; k++) if (!taken[k] && (kp < 0 || p[k]! > p[kp]!)) kp = k;
    for (let d = -6; d <= 6; d++) taken[(kp + d + n) % n] = 1;
    peaks.push(kp);
  }
  const circ = (a: number, b: number) => {
    const d = Math.abs(a - b) % n;
    return Math.min(d, n - d);
  };
  return peaks
    .map((kp) => {
      const mine = (k: number) => peaks.every((q) => circ(k, q) >= circ(k, kp) || q === kp);
      let centre = kp;
      for (let pass = 0; pass < 2; pass++) {
        const c0 = Math.round(centre);
        let sum = 0;
        let wsum = 0;
        for (let d = -4; d <= 4; d++) {
          const k = (c0 + d + n) % n;
          if (!mine(k)) continue;
          sum += p[k]!;
          wsum += d * p[k]!;
        }
        centre = c0 + wsum / sum;
      }
      const c0 = Math.round(centre);
      let sum = 0;
      const bins: number[] = [];
      for (let d = -4; d <= 4; d++) {
        const k = (c0 + d + n) % n;
        if (mine(k)) {
          sum += p[k]!;
          bins.push(k);
        }
      }
      const kn = ((centre % n) + n) % n;
      return { f: binHz(Math.round(kn) % n, n, fs) + (kn - Math.round(kn)) * (fs / n), power: sum / enbw, bins };
    })
    .sort((a, b) => a.f - b.f);
}

/** Baseline switch: the 67/3/35 results were produced by the centroid. */
export const useCentroid = (): boolean => process.env.RFTK_FREQ_ESTIMATOR === 'centroid';

const total = (p: Float64Array) => p.reduce((a, b) => a + b, 0);

/**
 * The only fixture `meta` fields an emitter may read: what a receiver is told (band edges and tone count of the analysis setup,
 * constellation, bits per symbol, pulse taps, samples per symbol, matched-filter timing offset, transmit gain). Everything else in
 * `meta` (symbol count, offsets, noise variance, modulation indices, steps, drops, ...) is an answer or close to one and is stripped.
 * The sample rate comes from the manifest; the transmitted bits come from the declared test-pattern file.
 */
export const RECEIVER_META = [
  'bands_bins',
  'tones',
  'bits_per_symbol',
  'constellation',
  'samples_per_symbol',
  'rrc_taps',
  'first_symbol_index_after_matched_filter',
  'tx_gain_g',
] as const;

/** A copy of `meta` holding only the `RECEIVER_META` fields. Reads only those keys, so a trap on any other key is never hit. */
export function receiverMeta(meta: Meta): Meta {
  const out: Meta = {};
  for (const k of RECEIVER_META)
    if ((meta as Record<string, unknown>)[k] !== undefined) (out as Record<string, unknown>)[k] = (meta as Record<string, unknown>)[k];
  return out;
}

export function metricsFor(
  backend: Backend,
  name: string,
  fmt: IqFormat,
  path: string,
  fullMeta: Meta,
  fs: number,
  symbolsPath?: string,
): Metrics {
  const meta = receiverMeta(fullMeta);
  const raw = readIq(path, fmt);
  const iq = engineConvert(backend, fmt, raw);
  const n = iq.length / 2;
  const m: Metrics = {};
  // ---- convert-derived
  let si = 0;
  let sq = 0;
  let peak = 0;
  let clipped = 0;
  const rail = fmt === 'cs16' ? 1 - 1 / 32768 : fmt === 'cs8' ? 1 - 1 / 128 : 1 - 1e-6;
  const lowRail = fmt === 'cf32' || fmt === 'cu8' ? -(1 - 1e-6) : -1;
  const runs: number[][] = [];
  let runStart = -1;
  for (let i = 0; i < n; i++) {
    const a = iq[2 * i]!;
    const b = iq[2 * i + 1]!;
    si += a;
    sq += b;
    peak = Math.max(peak, Math.abs(a), Math.abs(b));
    if (a >= rail - 1e-9 || a <= lowRail + 1e-9 || b >= rail - 1e-9 || b <= lowRail + 1e-9) clipped++;
    const zero = a === 0 && b === 0;
    if (zero && runStart < 0) runStart = i;
    if (!zero && runStart >= 0) {
      runs.push([runStart, i - runStart]);
      runStart = -1;
    }
  }
  if (runStart >= 0) runs.push([runStart, n - runStart]);
  m.dc_i = si / n;
  m.dc_q = sq / n;
  m.clip_fraction = clipped / n;
  m.peak_component = peak;
  m.zero_runs = runs;
  m.n_zero_runs = runs.length;
  // ---- spectrum-derived
  const rect = spectrumOf(backend, fmt, raw, fs, 'rect');
  const tot = total(rect.p);
  m.total_power_dbfs = dbf(tot);
  m.mean_psd_dbfs_hz = dbf(tot / fs);
  const bands = meta.bands_bins as number[][] | undefined;
  if (bands) m.band_power_dbfs = bands.map(([lo, hi]) => dbf(sumBins(rect.p, lo!, hi!)));
  // Tone fixtures. The hann pass runs on the converted data with the mean removed for the dc_offset fixture.
  let toneData = raw;
  let toneFmt = fmt;
  if (name === 'dc_offset') {
    const c = new Float32Array(iq.length);
    for (let i = 0; i < n; i++) {
      c[2 * i] = iq[2 * i]! - m.dc_i;
      c[2 * i + 1] = iq[2 * i + 1]! - m.dc_q;
    }
    toneData = c;
    toneFmt = 'cf32';
  }
  const tones = (meta.tones as unknown[] | undefined)?.length ?? (name.startsWith('ws_') ? 2 : 1);
  const wantsTones =
    ['tone_single', 'tone_multi', 'am', 'dc_offset', 'tone_cfo_phase'].includes(name) || name.startsWith('ws_') || name.startsWith('iq_');
  if (wantsTones) {
    const hann = spectrumOf(backend, toneFmt, toneData, fs, 'blackman-harris-4');
    if (name.startsWith('iq_')) {
      const l = lines(hann.p, hann.enbw, fs, 2);
      const sig = l.reduce((a, b) => (b.power > a.power ? b : a));
      const img = l.find((x) => x !== sig)!;
      m.signal_power_dbfs = dbf(sig.power);
      m.image_power_dbfs = dbf(img.power);
      m.image_freq_hz = img.f;
      m.image_rejection_db = dbf(sig.power) - dbf(img.power);
    } else if (name === 'am') {
      const c = lines(hann.p, hann.enbw, fs, 1)[0]!;
      m.carrier_freq_hz = c.f;
      m.carrier_power_dbfs = dbf(c.power);
    } else if (name === 'dc_offset') {
      m.tone_power_dbfs = dbf(lines(hann.p, hann.enbw, fs, 1)[0]!.power);
    } else if (name === 'tone_cfo_phase') {
      m.freq_offset_hz = lines(hann.p, hann.enbw, fs, 1)[0]!.f;
    } else {
      const l = lines(hann.p, hann.enbw, fs, tones);
      // Frequency estimator: the production joint-ml (default) or the previous power centroid (RFTK_FREQ_ESTIMATOR=centroid) for the baseline.
      m.tone_freqs_hz = useCentroid() ? l.map((x) => x.f) : measureToneFrequencies(backend, iq, tones, fs).freqsHz;
      m.tone_powers_dbfs = l.map((x) => dbf(x.power));
      // Noise per bin from the bins that are not within 8 bins of a line, scaled to the whole band: sigma^2 = mean(P) * N / ENBW.
      const near = new Uint8Array(hann.p.length);
      for (const x of l) for (const k of x.bins) for (let d = -8; d <= 8; d++) near[(k + d + hann.p.length) % hann.p.length] = 1;
      let ns = 0;
      let nc = 0;
      for (let k = 0; k < hann.p.length; k++)
        if (!near[k]) {
          ns += hann.p[k]!;
          nc++;
        }
      const noise = ((ns / nc) * hann.p.length) / hann.enbw;
      m.snr_db = dbf(l.reduce((a, b) => a + b.power, 0)) - dbf(noise);
    }
  }
  Object.assign(m, measureMetrics(backend, name, iq, meta, fs, symbolsPath));
  return m;
}

/** What a receiver is told about a digital fixture: constellation, pulse, timing (and the transmitted bits for the data-aided metrics). */
function digitalConfig(meta: Meta, bits: Uint8Array): DigitalConfig {
  const lv = (meta.constellation as { levels_per_axis?: [number, number[]][] } | undefined)?.levels_per_axis ?? [
    [1, [0]],
    [-1, [1]],
  ];
  return {
    bitsPerSymbol: (meta.bits_per_symbol as number | undefined) ?? 2,
    levels: lv.map(([amp, b]) => ({ amp, label: b.reduce((a, x) => a * 2 + x, 0) })),
    samplesPerSymbol: meta.samples_per_symbol as number,
    firstSymbolIndex: meta.first_symbol_index_after_matched_filter as number,
    nSymbols: bits.length / ((meta.bits_per_symbol as number | undefined) ?? 2), // length of the known test pattern, not a meta field
    txGain: (meta.tx_gain_g as number | undefined) ?? 1,
    taps: meta.rrc_taps as number[],
    bits,
  };
}

/** Metrics of the measurement kernels (packages/dsp/src/measurements.ts, or the Rust twin on wasm and native). Expectations are never read. */
function measureMetrics(
  backend: Backend,
  name: string,
  iq: Float32Array,
  meta: Meta,
  fs: number,
  symbolsPath: string | undefined,
): Metrics {
  const m: Metrics = {};
  if (name === 'tone_cfo_phase') m.initial_phase_rad = measureTonePhase(backend, iq).phaseRad;
  else if (name === 'am') {
    const a = measureAm(backend, iq);
    m.am_mod_index = a.modIndex;
    m.am_mod_freq_hz = a.modFreqCps * fs;
    m.sideband_dbc = a.sidebandDbc;
  } else if (name === 'fm') {
    const f = measureFm(backend, iq);
    m.carrier_freq_hz = f.carrierCps * fs;
    m.fm_mod_freq_hz = f.modFreqCps * fs;
    m.fm_peak_deviation_hz = f.peakDeviationCps * fs;
    m.fm_beta = f.beta;
    m.bessel_lines_dbfs_k_minus5_to_5 = f.linesDbfs;
  } else if (name === 'phase_step' || name === 'drop_removed') {
    const j = measureJumps(backend, iq);
    m.discontinuity_indices = j.map((e) => e.index);
    m.phase_jump_rad = j.map((e) => e.stepRad);
  } else if (name === 'bpsk' || name === 'qpsk' || name === 'qam16') {
    if (!symbolsPath) throw new Error('transmitted bits file missing');
    const d = measureDigital(backend, iq, digitalConfig(meta, Uint8Array.from(readFileSync(symbolsPath))));
    m.symbol_rate_hz = d.symbolRateCps * fs;
    m.n_symbols = d.nSymbols;
    m.evm_rms = d.evmRms;
    m.bit_errors = d.bitErrors;
    m.ber = d.ber;
  } else if (name === 'qpsk_cfo_phase') {
    if (!symbolsPath) throw new Error('transmitted bits file missing');
    const q = measureQpskCarrier(backend, iq, digitalConfig(meta, Uint8Array.from(readFileSync(symbolsPath))));
    m.freq_offset_hz = q.freqCps * fs;
    m.phase_offset_mod_quarter_turn_rad = q.phaseOffsetRad;
  }
  return m;
}

function sumBins(p: Float64Array, lo: number, hi: number): number {
  const n = p.length;
  let s = 0;
  for (let b = lo; b < hi; b++) s += p[((b % n) + n) % n]!;
  return s;
}

export interface FixtureManifest {
  sample_rate_hz: number;
  fixtures: Record<string, { meta: Meta; expect: Record<string, Record<string, unknown>>; extra_files?: Record<string, { file: string }> }>;
}

/** Builds the full result document for one backend. `ids` lists every fixture file the manifest expects metrics for. */
export function emitResults(
  backend: Backend,
  dataDir: string,
  manifest: FixtureManifest,
): { doc: Record<string, unknown>; errors: string[] } {
  const results: Record<string, Metrics> = {};
  const errors: string[] = [];
  for (const [name, fx] of Object.entries(manifest.fixtures)) {
    for (const fmt of Object.keys(fx.expect) as IqFormat[]) {
      const id = `${name}.${fmt}`;
      try {
        const sym = fx.extra_files?.symbols?.file;
        results[id] = metricsFor(
          backend,
          name,
          fmt,
          `${dataDir}/${id}`,
          fx.meta,
          manifest.sample_rate_hz,
          sym ? `${dataDir}/../${sym}` : undefined,
        );
      } catch (e) {
        errors.push(`${id}: ${(e as Error).message}`);
      }
    }
  }
  return {
    doc: {
      schema: 'rftk-dsp-ref-result/1',
      backend: `rftk-${backend}`,
      estimators: { tone_freqs_hz: useCentroid() ? 'centroid' : 'joint-ml' },
      results,
    },
    errors,
  };
}
