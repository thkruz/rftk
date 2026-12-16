/**
 * Synthetic RTL-SDR style cu8 recordings with known truth, for the harness self-test.
 * Quantisation: 8-bit offset binary, byte = clamp(round(127.5 v + 127.5)), decoded as (byte - 127.5) / 127.5 (the same mapping
 * every RTL-SDR tool uses). Optional DC offset (in LSB, added before quantisation) and IQ imbalance
 * (q' = g (q cos(phi) + i sin(phi))). Deterministic: seeded generator, no wall clock.
 */
import { mkdirSync, writeFileSync } from 'node:fs';

export interface SynthOptions {
  kind: 'noise' | 'fm';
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
  const sigma = (o.noiseSigmaLsb ?? 10) / 127.5;
  const g = o.iqGain ?? 1;
  const phi = o.iqPhaseRad ?? 0;
  const dcI = (o.dcILsb ?? 0) / 127.5;
  const dcQ = (o.dcQLsb ?? 0) / 127.5;
  const rand = rng(o.seed ?? 1);
  const bytes = new Uint8Array(2 * n);
  const amp = o.amplitude ?? 0.5;
  const fc = (o.stationOffsetHz ?? 250_000) + (o.cfoHz ?? 3200);
  const fm = o.modHz ?? 2000;
  const beta = (o.devHz ?? 25_000) / fm;
  const q = (v: number) => Math.min(255, Math.max(0, Math.round(v * 127.5 + 127.5)));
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
      const cyc = (((fc / fs) * i) % 1) + (beta * Math.sin(2 * Math.PI * (((fm / fs) * i) % 1))) / (2 * Math.PI);
      vi += amp * Math.cos(2 * Math.PI * cyc);
      vq += amp * Math.sin(2 * Math.PI * cyc);
    }
    const qq = g * (vq * Math.cos(phi) + vi * Math.sin(phi));
    bytes[2 * i] = q(vi + dcI);
    bytes[2 * i + 1] = q(qq + dcQ);
  }
  const lsb2 = (1 / 127.5) ** 2 / 12;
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
  }
  return { bytes, truth };
}

export interface MetaOptions {
  fs?: number;
  centerHz: number;
  channelHz?: number;
  gainDb?: number;
  kind: 'noise' | 'fm';
}

/** SigMF metadata for a recording written by `synthesize` (the core:sample_rate can be altered by the caller to inject an error). */
export function sigmfMeta(m: MetaOptions): Record<string, unknown> {
  return {
    global: {
      'core:datatype': 'cu8',
      'core:sample_rate': m.fs ?? 2_048_000,
      'core:version': '1.0.0',
      'core:hw': 'synthetic RTL-SDR model (self-test)',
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
