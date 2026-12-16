/**
 * Synthetic RTL-style single-tone cu8 recordings with known truth, for the tone self-test (round 2).
 * The tone sits at (toneHz - centerHz) minus the dongle clock error: a dongle clock that is `ppm` fast (relative to the generator)
 * moves the tone down by ppm * 1e-6 * toneHz. Same quantisation as synth.ts: byte = clamp(round(127.5 v + 127.5)).
 */
import { mkdirSync, writeFileSync } from 'node:fs';

export interface ToneSynthOptions {
  name: string;
  toneHz: number;
  centerHz: number;
  fs?: number;
  seconds: number;
  /** Tone amplitude in dBFS (a complex exponential of amplitude A is 20 log10 A). */
  amplitudeDbfs: number;
  /** Dongle clock error relative to the generator, ppm (positive: dongle fast, tone appears lower). */
  ppm: number;
  noiseSigmaLsb?: number;
  dcILsb?: number;
  dcQLsb?: number;
  /** Image rejection of the receiver at -f, dB (image amplitude = tone amplitude 10^(-irr/20)). */
  imageRejectionDb?: number;
  /** Extra spur: offset from the centre in Hz and level in dB below the tone. */
  spur?: { offsetHz: number; dbc: number };
  gainDb?: number;
  /** Commanded generator level and path attenuation, written to the metadata. */
  generatorLevelDbm?: number;
  attenuationDb?: number;
  seed?: number;
}

export interface ToneTruth {
  fs: number;
  toneHz: number;
  centerHz: number;
  /** True measured offset from the centre, Hz (what a perfect estimator returns). */
  offsetHz: number;
  ppm: number;
  amplitudeDbfs: number;
  imageRejectionDb: number | null;
  spurDbc: number | null;
  spurOffsetHz: number | null;
  noiseSigmaLsb: number;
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

export function synthesizeTone(o: ToneSynthOptions): { bytes: Uint8Array; truth: ToneTruth; meta: Record<string, unknown> } {
  const fs = o.fs ?? 2_048_000;
  const n = Math.round(o.seconds * fs);
  const sigma = (o.noiseSigmaLsb ?? 0.8) / 127.5;
  const offsetHz = o.toneHz - o.centerHz - o.ppm * 1e-6 * o.toneHz;
  const a = 10 ** (o.amplitudeDbfs / 20);
  const aImg = o.imageRejectionDb === undefined ? 0 : a * 10 ** (-o.imageRejectionDb / 20);
  const aSpur = o.spur ? a * 10 ** (-o.spur.dbc / 20) : 0;
  const dcI = (o.dcILsb ?? 0) / 127.5;
  const dcQ = (o.dcQLsb ?? 0) / 127.5;
  const rand = rng(o.seed ?? 1);
  const bytes = new Uint8Array(2 * n);
  const w = (2 * Math.PI * offsetHz) / fs;
  const ws = o.spur ? (2 * Math.PI * o.spur.offsetHz) / fs : 0;
  const q = (v: number) => Math.min(255, Math.max(0, Math.round(v * 127.5 + 127.5)));
  for (let i = 0; i < n; i++) {
    const u1 = Math.max(rand(), 1e-300);
    const u2 = rand();
    const u3 = Math.max(rand(), 1e-300);
    const u4 = rand();
    const r1 = Math.sqrt(-2 * Math.log(u1)) * sigma;
    const r2 = Math.sqrt(-2 * Math.log(u3)) * sigma;
    const ph = (w * i) % (2 * Math.PI);
    let re = a * Math.cos(ph) + aImg * Math.cos(-ph) + dcI + r1 * Math.cos(2 * Math.PI * u2);
    let im = a * Math.sin(ph) + aImg * Math.sin(-ph) + dcQ + r2 * Math.cos(2 * Math.PI * u4);
    if (aSpur > 0) {
      const sp = (ws * i) % (2 * Math.PI);
      re += aSpur * Math.cos(sp);
      im += aSpur * Math.sin(sp);
    }
    bytes[2 * i] = q(re);
    bytes[2 * i + 1] = q(im);
  }
  const truth: ToneTruth = {
    fs,
    toneHz: o.toneHz,
    centerHz: o.centerHz,
    offsetHz,
    ppm: o.ppm,
    amplitudeDbfs: o.amplitudeDbfs,
    imageRejectionDb: o.imageRejectionDb ?? null,
    spurDbc: o.spur ? o.spur.dbc : null,
    spurOffsetHz: o.spur ? o.spur.offsetHz : null,
    noiseSigmaLsb: o.noiseSigmaLsb ?? 0.8,
  };
  const meta = toneMeta({
    fs,
    centerHz: o.centerHz,
    toneHz: o.toneHz,
    levelDbm: o.generatorLevelDbm ?? -20,
    attenuationDb: o.attenuationDb ?? 60,
    gainDb: o.gainDb ?? 20,
    description: 'Synthetic tone plus noise (self-test)',
    hw: 'synthetic RTL-SDR model (self-test)',
  });
  return { bytes, truth, meta };
}

export interface ToneMetaOptions {
  fs: number;
  centerHz: number;
  toneHz: number;
  levelDbm: number;
  attenuationDb: number;
  gainDb: number;
  description: string;
  hw: string;
  datetime?: string;
}

/** SigMF metadata of a tone recording (kind tone, commanded frequency and level, path attenuation, tuner gain). */
export function toneMeta(m: ToneMetaOptions): Record<string, unknown> {
  return {
    global: {
      'core:datatype': 'cu8',
      'core:sample_rate': m.fs,
      'core:version': '1.0.0',
      'core:hw': m.hw,
      'core:description': m.description,
      'rftk:kind': 'tone',
      'rftk:tuner_gain_db': m.gainDb,
      'rftk:tone_hz': m.toneHz,
      'rftk:generator_level_dbm': m.levelDbm,
      'rftk:attenuation_db': m.attenuationDb,
    },
    captures: [{ 'core:sample_start': 0, 'core:frequency': m.centerHz, ...(m.datetime ? { 'core:datetime': m.datetime } : {}) }],
    annotations: [],
  };
}

export function writeToneRecording(dir: string, name: string, bytes: Uint8Array, meta: Record<string, unknown>, truth?: ToneTruth): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}.sigmf-data`, bytes);
  writeFileSync(`${dir}/${name}.sigmf-meta`, `${JSON.stringify(meta, null, 2)}\n`);
  if (truth) writeFileSync(`${dir}/${name}.truth.json`, `${JSON.stringify(truth, null, 2)}\n`);
  return `${dir}/${name}.sigmf-meta`;
}
