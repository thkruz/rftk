import { DspError, type IqData, type IqFormat } from '@rftk/dsp-types';

export const BYTES_PER_COMPONENT: Record<IqFormat, number> = { cf32: 4, cs16: 2, cs8: 1, cu8: 1 };
export const bytesPerSample = (f: IqFormat): number => 2 * BYTES_PER_COMPONENT[f];

/** Round half to even (API.md 2.1.1 encoders). */
export function rint(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export function allocate(format: IqFormat, samples: number): IqData {
  switch (format) {
    case 'cf32':
      return new Float32Array(2 * samples);
    case 'cs16':
      return new Int16Array(2 * samples);
    case 'cs8':
      return new Int8Array(2 * samples);
    case 'cu8':
      return new Uint8Array(2 * samples);
  }
}

/** Encodes a full-scale float component: rint(128 x) clipped, rint(32768 x) clipped, rint(127.5 + 127.5 x) clipped. */
export function encodeComponent(format: IqFormat, x: number): number {
  switch (format) {
    case 'cf32':
      return x;
    case 'cs16':
      return Math.min(32767, Math.max(-32768, rint(32768 * x)));
    case 'cs8':
      return Math.min(127, Math.max(-128, rint(128 * x)));
    case 'cu8':
      return Math.min(255, Math.max(0, rint(127.5 + 127.5 * x)));
  }
}

/** Decodes little-endian wire bytes of whole IQ pairs into the typed array of the format, copying (the frame owns its data). */
export function decodeBytes(format: IqFormat, bytes: Uint8Array): IqData {
  const comps = bytes.length / BYTES_PER_COMPONENT[format];
  if (!Number.isInteger(comps) || comps % 2 !== 0) throw new DspError('SourceFailed', 'truncated IQ pair');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = allocate(format, comps / 2);
  switch (format) {
    case 'cf32':
      for (let i = 0; i < comps; i++) (out as Float32Array)[i] = dv.getFloat32(4 * i, true);
      break;
    case 'cs16':
      for (let i = 0; i < comps; i++) (out as Int16Array)[i] = dv.getInt16(2 * i, true);
      break;
    case 'cs8':
      for (let i = 0; i < comps; i++) (out as Int8Array)[i] = dv.getInt8(i);
      break;
    case 'cu8':
      (out as Uint8Array).set(bytes);
      break;
  }
  return out;
}

/** Inverse of decodeBytes; used by tests and writers of fixtures. */
export function encodeBytes(format: IqFormat, data: IqData): Uint8Array {
  const w = BYTES_PER_COMPONENT[format];
  const out = new Uint8Array(data.length * w);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (format === 'cf32') dv.setFloat32(4 * i, v, true);
    else if (format === 'cs16') dv.setInt16(2 * i, v, true);
    else if (format === 'cs8') dv.setInt8(i, v);
    else out[i] = v;
  }
  return out;
}
