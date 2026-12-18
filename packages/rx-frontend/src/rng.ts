/**
 * Counter-based Gaussian noise: sample n of stream s under seed k is a pure function of (k, s, n), so the output does
 * not depend on how the stream is cut into blocks. Hash: three rounds of the murmur3 32-bit finaliser over the counter
 * words and keyed words. Simulation quality only (not cryptographic).
 */

export function fmix32(x: number): number {
  let h = x | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h;
}

const TWO_POW_32 = 4294967296;
const GOLDEN = 0x9e3779b9 | 0;

export interface NoiseKey {
  k0: number;
  k1: number;
  k2: number;
}

/** Key words from a 32-bit seed and a stream number. */
export function noiseKey(seed: number, stream: number): NoiseKey {
  if (!Number.isInteger(seed) || seed < -(2 ** 31) || seed >= 2 ** 32) throw new RangeError('seed must be a 32-bit integer');
  const s = seed | 0;
  const k0 = fmix32(s ^ Math.imul(stream + 1, GOLDEN));
  const k1 = fmix32(k0 + 0x6a09e667);
  const k2 = fmix32(k1 ^ 0x3c6ef372);
  return { k0, k1, k2 };
}

/** Two uniform 32-bit words for counter n (a non-negative safe integer). */
export function hashPair(key: NoiseKey, n: number, out: Uint32Array): void {
  const lo = n >>> 0;
  const hi = Math.floor(n / TWO_POW_32) | 0;
  const a = fmix32(fmix32(lo ^ key.k0) + (hi ^ key.k1));
  out[0] = fmix32(a ^ key.k2);
  out[1] = fmix32(a + GOLDEN + key.k2);
}

const words = new Uint32Array(2);

/**
 * Writes one complex Gaussian sample with unit variance per component (Box-Muller on the two words) into out[0..1].
 * Tails are limited to about 6.7 sigma by the 32-bit uniform.
 */
export function gaussianPair(key: NoiseKey, n: number, out: Float64Array): void {
  hashPair(key, n, words);
  const u1 = ((words[0] as number) + 1) / (TWO_POW_32 + 1);
  const u2 = (words[1] as number) / TWO_POW_32;
  const r = Math.sqrt(-2 * Math.log(u1));
  const t = 2 * Math.PI * u2;
  out[0] = r * Math.cos(t);
  out[1] = r * Math.sin(t);
}

/** One uniform in [0, 1) for counter n (used for random phases). */
export function uniform(key: NoiseKey, n: number): number {
  hashPair(key, n, words);
  return (words[0] as number) / TWO_POW_32;
}
