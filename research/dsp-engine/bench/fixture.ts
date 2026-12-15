// RFXF v1 fixture format and the seeded generators. The format is specified in research/dsp-engine/DESIGN.md.
import { readFileSync, writeFileSync } from 'node:fs';

export type Dtype = 'u8' | 'i8' | 'i16' | 'u32' | 'f32' | 'f64';
export type TypedArray = Uint8Array | Int8Array | Int16Array | Uint32Array | Float32Array | Float64Array;
const CODES: Record<Dtype, number> = { u8: 0, i8: 1, i16: 2, u32: 3, f32: 4, f64: 5 };
const CTORS = [Uint8Array, Int8Array, Int16Array, Uint32Array, Float32Array, Float64Array] as const;
const DTYPES = Object.keys(CODES) as Dtype[];

export function dtypeOf(a: TypedArray): Dtype {
  const i = CTORS.findIndex((c) => a instanceof c);
  return DTYPES[i] as Dtype;
}

const pad8 = (n: number) => (n + 7) & ~7;

export function writeFixture(path: string, entries: Record<string, TypedArray>): void {
  const names = Object.keys(entries);
  let size = 16;
  for (const n of names) size += 16 + pad8(Buffer.byteLength(n)) + pad8((entries[n] as TypedArray).byteLength);
  const buf = Buffer.alloc(size);
  buf.write('RFXF', 0, 'ascii');
  buf.writeUInt32LE(1, 4);
  buf.writeUInt32LE(names.length, 8);
  let o = 16;
  for (const n of names) {
    const a = entries[n] as TypedArray;
    const nb = Buffer.byteLength(n);
    buf.writeUInt32LE(nb, o);
    buf.writeUInt32LE(CODES[dtypeOf(a)], o + 4);
    buf.writeBigUInt64LE(BigInt(a.length), o + 8);
    buf.write(n, o + 16, 'utf8');
    o += 16 + pad8(nb);
    Buffer.from(a.buffer, a.byteOffset, a.byteLength).copy(buf, o);
    o += pad8(a.byteLength);
  }
  writeFileSync(path, buf);
}

export function readFixture(path: string): Record<string, TypedArray> {
  const raw = readFileSync(path);
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const dv = new DataView(ab);
  if (new TextDecoder().decode(new Uint8Array(ab, 0, 4)) !== 'RFXF') throw new Error('bad magic');
  if (dv.getUint32(4, true) !== 1) throw new Error('bad version');
  const count = dv.getUint32(8, true);
  const out: Record<string, TypedArray> = {};
  let o = 16;
  for (let i = 0; i < count; i++) {
    const nb = dv.getUint32(o, true);
    const ctor = CTORS[dv.getUint32(o + 4, true)] as (typeof CTORS)[number];
    const n = Number(dv.getBigUint64(o + 8, true));
    const name = new TextDecoder().decode(new Uint8Array(ab, o + 16, nb));
    o += 16 + pad8(nb);
    out[name] = new ctor(ab, o, n) as TypedArray;
    o += pad8(n * ctor.BYTES_PER_ELEMENT);
  }
  return out;
}

/** xoshiro128** (Blackman and Vigna), seeded through splitmix32. Returns floats in [0,1) with 32 bits of resolution. */
export function makeRng(seed: number): { next(): number; gauss(): number } {
  let s = seed >>> 0;
  const sm = () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  const st = [sm(), sm(), sm(), sm()] as [number, number, number, number];
  const rotl = (x: number, k: number) => ((x << k) | (x >>> (32 - k))) >>> 0;
  const u32 = () => {
    const r = Math.imul(rotl(Math.imul(st[1], 5) >>> 0, 7), 9) >>> 0;
    const t = (st[1] << 9) >>> 0;
    st[2] ^= st[0];
    st[3] ^= st[1];
    st[1] ^= st[2];
    st[0] ^= st[3];
    st[2] ^= t;
    st[3] = rotl(st[3], 11);
    return r;
  };
  let spare: number | null = null;
  const next = () => u32() / 4294967296;
  const gauss = () => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    const u = 1 - next();
    const r = Math.sqrt(-2 * Math.log(u));
    const th = 2 * Math.PI * next();
    spare = r * Math.sin(th);
    return r * Math.cos(th);
  };
  return { next, gauss };
}

/** Interleaved complex float32 test signal: three tones plus Gaussian noise, peak below 1.0. fs-normalised frequencies. */
export function makeSignal(nComplex: number, seed: number): Float32Array {
  const rng = makeRng(seed);
  const out = new Float32Array(2 * nComplex);
  const tones: [number, number][] = [
    [0.0123, 0.3],
    [-0.1337, 0.2],
    [0.2501, 0.1],
  ];
  for (let n = 0; n < nComplex; n++) {
    let re = 0.05 * rng.gauss();
    let im = 0.05 * rng.gauss();
    for (const [f, a] of tones) {
      const ph = 2 * Math.PI * ((f * n) % 1);
      re += a * Math.cos(ph);
      im += a * Math.sin(ph);
    }
    out[2 * n] = re;
    out[2 * n + 1] = im;
  }
  return out;
}

/** RTL-SDR style offset-binary bytes: round(127.5 + 127.5 x), clipped to 0..255. */
export function quantizeU8(x: Float32Array): Uint8Array {
  const o = new Uint8Array(x.length);
  for (let i = 0; i < x.length; i++) o[i] = Math.max(0, Math.min(255, Math.round(127.5 + 127.5 * (x[i] as number))));
  return o;
}
/** HackRF style signed bytes (cs8): round(128 x), clipped to -128..127. */
export function quantizeI8(x: Float32Array): Int8Array {
  const o = new Int8Array(x.length);
  for (let i = 0; i < x.length; i++) o[i] = Math.max(-128, Math.min(127, Math.round(128 * (x[i] as number))));
  return o;
}

/** Windowed-sinc low-pass FIR (Hamming), unity DC gain. cutoff is in cycles per sample (0..0.5). Float64. */
export function designLowpass(numTaps: number, cutoff: number): Float64Array {
  const h = new Float64Array(numTaps);
  const m = (numTaps - 1) / 2;
  let sum = 0;
  for (let i = 0; i < numTaps; i++) {
    const x = i - m;
    const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
    const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (numTaps - 1));
    h[i] = sinc * w;
    sum += h[i] as number;
  }
  for (let i = 0; i < numTaps; i++) h[i] = (h[i] as number) / sum;
  return h;
}
