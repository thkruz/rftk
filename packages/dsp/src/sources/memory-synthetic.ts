import type { IqData, IqFormat } from '@rftk/dsp-types';
import type { IqStreamInfo } from '@rftk/dsp-types';
import { MemorySource, type MemorySourceOptions } from './memory.js';

export interface SyntheticTone {
  readonly freqHz: number;
  readonly amp: number;
  readonly phaseRad?: number;
}

/** Round half to even, like numpy.rint, so the wire codes match the Python generator. */
function rint(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}
const clip = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Wire encoding from API.md 2.1.1 (written independently of the receiver's decoder). */
export function encodeIq(format: IqFormat, x: Float64Array): IqData {
  switch (format) {
    case 'cf32':
      return Float32Array.from(x);
    case 'cs16':
      return Int16Array.from(x, (v) => clip(rint(32768 * v), -32768, 32767));
    case 'cs8':
      return Int8Array.from(x, (v) => clip(rint(128 * v), -128, 127));
    case 'cu8':
      return Uint8Array.from(x, (v) => clip(rint(127.5 + 127.5 * v), 0, 255));
  }
}

export interface SyntheticOptions extends MemorySourceOptions {
  readonly format: IqFormat;
  readonly sampleRateHz: number;
  readonly samples: number;
  readonly tones: readonly SyntheticTone[];
  readonly centerFrequencyHz?: number | null;
  readonly label?: string;
}

/** Closed-form complex tones, quantised to the wire format. No randomness: the same options give the same bytes. */
export function syntheticToneSource(o: SyntheticOptions): MemorySource {
  const x = new Float64Array(2 * o.samples);
  for (let k = 0; k < o.samples; k++) {
    let re = 0;
    let im = 0;
    for (const t of o.tones) {
      const a = (2 * Math.PI * t.freqHz * k) / o.sampleRateHz + (t.phaseRad ?? 0);
      re += t.amp * Math.cos(a);
      im += t.amp * Math.sin(a);
    }
    x[2 * k] = re;
    x[2 * k + 1] = im;
  }
  const info: IqStreamInfo = { format: o.format, sampleRateHz: o.sampleRateHz, centerFrequencyHz: o.centerFrequencyHz ?? null, label: o.label ?? 'synthetic-tones' };
  return new MemorySource(encodeIq(o.format, x), info, { ...o, identity: { adapter: 'synthetic', ...o.identity } });
}
