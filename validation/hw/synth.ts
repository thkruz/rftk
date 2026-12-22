/**
 * Synthetic RTL-SDR style cu8 recordings (and HackRF style ci8 with `datatype: 'ci8'`) with known truth, for the harness self-test.
 * ci8 quantisation: two's complement, value = clamp(round(128 v)), decoded as value / 128; LSB options then mean 1/128.
 * Quantisation: 8-bit offset binary, byte = clamp(round(127.5 v + 127.5)), decoded as (byte - 127.5) / 127.5 (the same mapping
 * every RTL-SDR tool uses). Optional DC offset (in LSB, added before quantisation) and IQ imbalance
 * (q' = g (q cos(phi) + i sin(phi))). Deterministic: seeded generator, no wall clock.
 */
import { mkdirSync, writeFileSync } from 'node:fs';

export interface SynthOptions {
  kind: 'noise' | 'fm';
  /** Wire format, default cu8. */
  datatype?: 'cu8' | 'ci8';
  seconds: number;
  fs?: number;
  /** Per-component Gaussian standard deviation in LSB (1 LSB = 1/127.5 of full scale). */
  noiseSigmaLsb?: number;
  seed?: number;
  dcILsb?: number;
  dcQLsb?: number;
  iqGain?: number;
  iqPhaseRad?: number;
  /** FM only: station offset from the tuned centre, carrier frequency error, tone, peak deviation, carrier amplitude (full scale). */
  stationOffsetHz?: number;
  cfoHz?: number;
  modHz?: number;
  devHz?: number;
  amplitude?: number;
  gainDb?: number;
  /**
   * FM only: stereo multiplex instead of the single tone. Mono audio (six tones, each 4.8 kHz deviation, below the pilot so that the
   * pilot is the dominant line), the 19 kHz pilot, and a 38 kHz DSB-SC component modulated by two difference tones (1.5 kHz per
   * sideband line). All frequencies are whole Hz, so a record of whole seconds holds whole cycles.
   */
  multiplex?: {
    pilotHz?: number;
    /** Pilot deviation in Hz (default 9.5 % of 75 kHz). */
    pilotDevHz?: number;
    /** Scale of the audio and stereo-difference deviations (default 1). */
    programmeScale?: number;
    /**
     * Peak limit in Hz: the audio and stereo-difference deviations are scaled (programmeScale is ignored) until the largest
     * |instantaneous frequency| of the noise-free multiplex over the record is exactly this value (the pilot stays at its own deviation).
     */
    peakLimitHz?: number;
    /** Strong low-frequency programme tone (bass, hum): frequency and deviation in Hz. It can out-weigh the pilot as the dominant line. */
    lowToneHz?: number;
    lowToneDevHz?: number;
  };
}

export interface SynthTruth {
  kind: 'noise' | 'fm';
  fs: number;
  /** Power per complex sample of the recorded noise in FS^2 (analogue noise plus the 1/12 LSB^2 quantisation of both components). */
  noiseVar: number;
  noisePsdDbfsHz: number;
  dcI: number;
  dcQ: number;
  iqGainImbalanceDb: number;
  iqPhaseErrorDeg: number;
  amplitude?: number;
  /** Carrier power A^2 (1 + g^2) / 2 after the IQ imbalance (the imbalance scales Q, so the carrier power changes with it). */
  carrierPower?: number;
  stationOffsetHz?: number;
  cfoHz?: number;
  modHz?: number;
  peakDevHz?: number;
  /** Fraction of the carrier power (A^2) inside the 200 kHz channel, from the Bessel line amplitudes. */
  carrierInChannel?: number;
  /** Multiplex only: the pilot line, whether or not it is the dominant tone. */
  pilotHz?: number;
  pilotDevHz?: number;
  /** 99.9th percentile of |f - median| of the noise-free increments at the decimated rate (multiplex only), Hz. */
  peakSwingHz?: number;
}

const AUDIO_HZ = [1010, 1730, 2900, 4300, 7100, 9300];
const AUDIO_DEV_HZ = 4800;
const DIFF_HZ = [800, 2300];
const DIFF_LINE_DEV_HZ = 1500;
const SUBCARRIER_HZ = 38_000;
export const PILOT_NOMINAL_HZ = 19_000;
export const PILOT_NOMINAL_DEV_HZ = 0.095 * 75_000;

interface Component {
  hz: number;
  devHz: number;
  phase: number;
}
/** Modulating components (instantaneous frequency = sum of devHz cos(2 pi hz t + phase)). */
function multiplexComponents(m: NonNullable<SynthOptions['multiplex']>): Component[] {
  const k = m.programmeScale ?? 1;
  const c: Component[] = [];
  for (const [i, hz] of AUDIO_HZ.entries()) c.push({ hz, devHz: AUDIO_DEV_HZ * k, phase: 0.7 * (i + 1) });
  c.push({ hz: m.pilotHz ?? PILOT_NOMINAL_HZ, devHz: m.pilotDevHz ?? PILOT_NOMINAL_DEV_HZ, phase: 0 });
  if (m.lowToneHz !== undefined) c.push({ hz: m.lowToneHz, devHz: m.lowToneDevHz ?? 30_000, phase: 0.3 });
  for (const d of DIFF_HZ) {
    c.push({ hz: SUBCARRIER_HZ + d, devHz: DIFF_LINE_DEV_HZ * k, phase: 0 });
    c.push({ hz: SUBCARRIER_HZ - d, devHz: DIFF_LINE_DEV_HZ * k, phase: 0 });
  }
  return c;
}
const wrap1 = (x: number) => x - Math.floor(x);
/** Carrier cycles at sample i: fc t plus the integral of the modulation. */
function cyclesAt(i: number, fs: number, fc: number, comps: Component[]): number {
  let c = wrap1((fc / fs) * i);
  for (const k of comps) c += ((k.devHz / k.hz) * Math.sin(2 * Math.PI * wrap1((k.hz / fs) * i) + k.phase)) / (2 * Math.PI);
  return c;
}
/** p-quantile of |x - median| with linear interpolation. */
function quantileAbsDev(x: number[], p: number): number {
  const s = [...x].sort((a, b) => a - b);
  const med = s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
  const a = x.map((v) => Math.abs(v - med)).sort((u, v) => u - v);
  const pos = p * (a.length - 1);
  const i = Math.floor(pos);
  return a[i]! + (pos - i) * ((a[i + 1] ?? a[i]!) - a[i]!);
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bessel function of the first kind J_k(x) by the trapezoid rule on its integral form (exact for the periodic integrand to rounding). */
export function besselJ(k: number, x: number): number {
  const m = 4096;
  let s = 0;
  for (let i = 0; i < m; i++) {
    const t = (2 * Math.PI * i) / m;
    s += Math.cos(k * t - x * Math.sin(t));
  }
  return s / m;
}

export function synthesize(o: SynthOptions): { bytes: Uint8Array; truth: SynthTruth } {
  const fs = o.fs ?? 2_048_000;
  const n = Math.round(o.seconds * fs);
  const signed = o.datatype === 'ci8';
  const scale = signed ? 128 : 127.5;
  const sigma = (o.noiseSigmaLsb ?? 10) / scale;
  const g = o.iqGain ?? 1;
  const phi = o.iqPhaseRad ?? 0;
  const dcI = (o.dcILsb ?? 0) / scale;
  const dcQ = (o.dcQLsb ?? 0) / scale;
  const rand = rng(o.seed ?? 1);
  const bytes = new Uint8Array(2 * n);
  const amp = o.amplitude ?? 0.5;
  const fc = (o.stationOffsetHz ?? 250_000) + (o.cfoHz ?? 3200);
  const fm = o.modHz ?? 2000;
  const beta = (o.devHz ?? 25_000) / fm;
  let comps = o.multiplex ? multiplexComponents(o.multiplex) : [];
  const limit = o.multiplex?.peakLimitHz;
  if (o.multiplex && limit !== undefined) {
    // Every frequency is a whole Hz, so one second holds the whole record's extremes. P: the pilot, Q: the unit-scale programme, sampled at the file rate.
    const m = Math.min(n, Math.round(fs));
    const pilotOnly = multiplexComponents({ ...o.multiplex, programmeScale: 0 });
    const unit = multiplexComponents({ ...o.multiplex, programmeScale: 1 });
    const wave = (cs: Component[]) => {
      const w = new Float64Array(m);
      for (const k of cs) for (let i = 0; i < m; i++) w[i]! += k.devHz * Math.cos(2 * Math.PI * wrap1((k.hz / fs) * i) + k.phase);
      return w;
    };
    const wp = wave(pilotOnly);
    const wu = wave(unit);
    // The scale is a bisection on max |wp + k (wu - wp)|, increasing in k for k above the pilot-only peak.
    const peakAt = (k: number) => {
      let pk = 0;
      for (let i = 0; i < m; i++) pk = Math.max(pk, Math.abs(wp[i]! + k * (wu[i]! - wp[i]!)));
      return pk;
    };
    let lo = 0;
    let hi = (4 * limit) / AUDIO_DEV_HZ;
    for (let it = 0; it < 40; it++) {
      const mid = (lo + hi) / 2;
      if (peakAt(mid) < limit) lo = mid;
      else hi = mid;
    }
    comps = multiplexComponents({ ...o.multiplex, programmeScale: lo });
  }
  const q = signed
    ? (v: number) => Math.min(127, Math.max(-128, Math.round(v * 128))) & 0xff
    : (v: number) => Math.min(255, Math.max(0, Math.round(v * 127.5 + 127.5)));
  for (let i = 0; i < n; i++) {
    const u1 = Math.max(rand(), 1e-300);
    const u2 = rand();
    const u3 = Math.max(rand(), 1e-300);
    const u4 = rand();
    const r1 = Math.sqrt(-2 * Math.log(u1)) * sigma;
    const r2 = Math.sqrt(-2 * Math.log(u3)) * sigma;
    let vi = r1 * Math.cos(2 * Math.PI * u2);
    let vq = r2 * Math.cos(2 * Math.PI * u4);
    if (o.kind === 'fm') {
      const cyc = o.multiplex
        ? cyclesAt(i, fs, fc, comps)
        : (((fc / fs) * i) % 1) + (beta * Math.sin(2 * Math.PI * (((fm / fs) * i) % 1))) / (2 * Math.PI);
      vi += amp * Math.cos(2 * Math.PI * cyc);
      vq += amp * Math.sin(2 * Math.PI * cyc);
    }
    const qq = g * (vq * Math.cos(phi) + vi * Math.sin(phi));
    bytes[2 * i] = q(vi + dcI);
    bytes[2 * i + 1] = q(qq + dcQ);
  }
  const lsb2 = (1 / scale) ** 2 / 12;
  const noiseVar = sigma * sigma * (1 + g * g) + 2 * lsb2;
  const truth: SynthTruth = {
    kind: o.kind,
    fs,
    noiseVar,
    noisePsdDbfsHz: 10 * Math.log10(noiseVar / fs),
    dcI,
    dcQ,
    iqGainImbalanceDb: -20 * Math.log10(g),
    iqPhaseErrorDeg: (Math.asin(Math.sin(phi)) * 180) / Math.PI,
  };
  if (o.kind === 'fm') {
    let inCh = 0;
    const half = 100_000;
    const cfo = o.cfoHz ?? 3200;
    for (let k = -80; k <= 80; k++) if (Math.abs(cfo + k * fm) < half) inCh += besselJ(k, beta) ** 2;
    Object.assign(truth, {
      amplitude: amp,
      carrierPower: (amp * amp * (1 + g * g)) / 2,
      stationOffsetHz: o.stationOffsetHz ?? 250_000,
      cfoHz: cfo,
      modHz: fm,
      peakDevHz: o.devHz ?? 25_000,
      carrierInChannel: inCh,
    });
    if (o.multiplex) {
      // Truth of the multiplex: the pilot is the dominant tone; the swing is measured on the noise-free increments (8-sample phase steps).
      // The harness decimation: 8, reduced at a low sample rate so that the decimated rate holds the 110 kHz channel filter (see effectiveDecim).
      const decim = Math.max(1, Math.min(8, Math.floor(fs / (2.32 * 110_000))));
      const inc: number[] = [];
      for (let i = 0; i + decim < n; i += decim) {
        let d = cyclesAt(i + decim, fs, fc, comps) - cyclesAt(i, fs, fc, comps);
        d -= Math.round(d);
        inc.push((d * fs) / decim);
      }
      const pilot = comps.find((k) => k.hz < 20_000 && k.hz > 18_000)!;
      // The dominant tone is the component with the largest demodulated amplitude: deviation times the one-sample gain sin(x)/x.
      const fsDec = fs / decim;
      const gainAt = (hz: number) => Math.sin((Math.PI * hz) / fsDec) / ((Math.PI * hz) / fsDec);
      const dom = comps.reduce((a, b) => (b.devHz * gainAt(b.hz) > a.devHz * gainAt(a.hz) ? b : a));
      Object.assign(truth, {
        modHz: dom.hz,
        peakDevHz: dom.devHz,
        pilotHz: pilot.hz,
        pilotDevHz: pilot.devHz,
        carrierInChannel: undefined,
        peakSwingHz: quantileAbsDev(inc, 0.999),
      });
    }
  }
  return { bytes, truth };
}

export interface MetaOptions {
  fs?: number;
  centerHz: number;
  channelHz?: number;
  gainDb?: number;
  kind: 'noise' | 'fm';
  datatype?: 'cu8' | 'ci8';
}

/** SigMF metadata for a recording written by `synthesize` (the core:sample_rate can be altered by the caller to inject an error). */
export function sigmfMeta(m: MetaOptions): Record<string, unknown> {
  return {
    global: {
      'core:datatype': m.datatype ?? 'cu8',
      'core:sample_rate': m.fs ?? 2_048_000,
      'core:version': '1.0.0',
      'core:hw': m.datatype === 'ci8' ? 'synthetic HackRF model (self-test)' : 'synthetic RTL-SDR model (self-test)',
      'core:description': m.kind === 'noise' ? 'Synthetic terminated input' : 'Synthetic FM carrier plus noise',
      'rftk:kind': m.kind,
      'rftk:tuner_gain_db': m.gainDb ?? 20,
      'rftk:termination': m.kind === 'noise' ? '50 ohm load (synthetic)' : 'none',
      ...(m.channelHz === undefined ? {} : { 'rftk:channel_hz': m.channelHz }),
    },
    captures: [{ 'core:sample_start': 0, 'core:frequency': m.centerHz }],
    annotations: [],
  };
}

export function writeRecording(dir: string, name: string, bytes: Uint8Array, meta: Record<string, unknown>, truth?: SynthTruth): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}.sigmf-data`, bytes);
  writeFileSync(`${dir}/${name}.sigmf-meta`, `${JSON.stringify(meta, null, 2)}\n`);
  if (truth) writeFileSync(`${dir}/${name}.truth.json`, `${JSON.stringify(truth, null, 2)}\n`);
  return `${dir}/${name}.sigmf-meta`;
}
