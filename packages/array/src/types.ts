/**
 * Conventions shared by every function in this package.
 *
 * Complex buffers are interleaved: [re0, im0, re1, im1, ...]. A channel with n samples has length 2n.
 * A Hermitian matrix is `CMatrix`: n x n, row-major, interleaved, element (i, j) at data[2 (i n + j)], +1 imag.
 * A steering or weight vector for m elements is a Float64Array of length 2m.
 */
export type ComplexBuffer = Float32Array | Float64Array;

export interface CMatrix {
  /** Order n of the n x n matrix. */
  n: number;
  /** Row-major interleaved complex entries, length 2 n n. */
  data: Float64Array;
}

export const MAX_ELEMENTS = 8;

/** Number of complex samples in an interleaved buffer; throws on odd length. */
export function complexLength(x: ComplexBuffer, what = 'buffer'): number {
  if (x.length % 2 !== 0) throw new RangeError(`${what} has odd length ${x.length}; interleaved complex needs an even length`);
  return x.length / 2;
}

/** Checks every channel has the same complex length, 1..MAX_ELEMENTS channels. Returns that length. */
export function checkChannels(channels: readonly ComplexBuffer[], what = 'channels'): number {
  if (channels.length < 1 || channels.length > MAX_ELEMENTS) {
    throw new RangeError(`${what}: need 1..${MAX_ELEMENTS} channels, got ${channels.length}`);
  }
  const first = channels[0] as ComplexBuffer;
  const n = complexLength(first, `${what}[0]`);
  for (let k = 1; k < channels.length; k++) {
    const c = channels[k] as ComplexBuffer;
    if (c.length !== first.length) {
      throw new RangeError(`${what}: channel ${k} has length ${c.length}, channel 0 has ${first.length}`);
    }
  }
  return n;
}

export function emptyLike(x: ComplexBuffer, length: number): ComplexBuffer {
  return x instanceof Float32Array ? new Float32Array(length) : new Float64Array(length);
}
