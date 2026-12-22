/**
 * Deterministic complex Gaussian noise as complex baseband samples. Signal synthesis for a simulator only.
 *
 * Truth: sample(n) is a function of (seed, n) alone. A 64-bit counter n and a 64-bit key are mixed by a 4-round
 * Feistel network on two 32-bit halves whose round function is the murmur3 32-bit finaliser (see README). The two
 * output words are mapped to one complex Gaussian sample (I and Q each with variance powerLin / 2).
 */

export type NoiseMethod = 'exact' | 'fast';

export interface GaussianNoiseConfig {
  /** 32-bit integer (negative values are taken modulo 2^32) or a bigint (taken modulo 2^64). */
  seed: number | bigint;
  /** Total complex noise power relative to full scale, dB (I and Q carry half each). Finite. */
  powerDbfs: number;
  /**
   * 'exact' (default): Box-Muller on the two hash words, Math.log, Math.sqrt, Math.cos, Math.sin per sample.
   * 'fast': 65536-entry inverse-CDF table, one lookup per component; output limited to +-4.32 sigma (Phi^-1(0.5 / 65536)).
   */
  method?: NoiseMethod;
}

const TWO_POW_32 = 4294967296;
const TWO_PI_OVER_2_32 = (2 * Math.PI) / TWO_POW_32;
const MASK_32 = 0xffffffffn;
const GOLDEN = 0x9e3779b9;
/** A number seed s (32 bits) has key words k0 = s and k1 = fmix32(s xor this constant), so all four round keys differ. */
const NUMBER_SEED_CONSTANT = 0xa5a5a5a5 | 0;
const TABLE_BITS = 16;
const TABLE_SIZE = 1 << TABLE_BITS;

/** murmur3 32-bit finaliser; a bijection of 32-bit integers. Returns a signed int32. */
export function fmix32(x: number): number {
  let h = x | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h;
}

/** Round keys from a 64-bit key (k0 low word, k1 high word; a number seed supplies k1 = fmix32(k0 ^ 0xA5A5A5A5)): rk[r] = fmix32(k[r & 1] + (r + 1) * 0x9E3779B9). */
export function noiseRoundKeys(seed: number | bigint): [number, number, number, number] {
  let k0: number;
  let k1: number;
  if (typeof seed === 'bigint') {
    const s = BigInt.asUintN(64, seed);
    k0 = Number(s & MASK_32) | 0;
    k1 = Number((s >> 32n) & MASK_32) | 0;
  } else {
    if (!Number.isInteger(seed)) throw new RangeError('seed must be an integer');
    if (seed < -(2 ** 31) || seed >= 2 ** 32) throw new RangeError('seed must be a 32-bit integer (use a bigint above)');
    k0 = seed | 0;
    k1 = fmix32(k0 ^ NUMBER_SEED_CONSTANT);
  }
  const rk = (r: number) => fmix32(((r & 1 ? k1 : k0) + Math.imul(r + 1, GOLDEN)) | 0);
  return [rk(0), rk(1), rk(2), rk(3)];
}

/** The two 32-bit output words (as unsigned numbers) for counter (hi, lo) under the given round keys. */
export function noiseHash(rk: readonly number[], hi: number, lo: number): [number, number] {
  let l = lo | 0;
  let r = hi | 0;
  for (let i = 0; i < 4; i++) {
    const t = l ^ fmix32((r + (rk[i] as number)) | 0);
    l = r;
    r = t;
  }
  return [l >>> 0, r >>> 0];
}

// Inverse normal CDF, Acklam's rational approximation (relative error below 1.15e-9), good for the table.
function inverseNormalCdf(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (p > 1 - plow) return -inverseNormalCdf(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
  );
}

let tableCache: Float32Array | undefined;

/** Table entry k = Phi^-1((k + 0.5) / 65536), divided by the table's own RMS so that the variance is exactly 1. */
export function noiseTable(): Float32Array {
  if (tableCache) return tableCache;
  const v = new Float64Array(TABLE_SIZE);
  let sum2 = 0;
  for (let k = 0; k < TABLE_SIZE; k++) {
    v[k] = inverseNormalCdf((k + 0.5) / TABLE_SIZE);
    sum2 += (v[k] as number) ** 2;
  }
  const norm = Math.sqrt(sum2 / TABLE_SIZE);
  const t = new Float32Array(TABLE_SIZE);
  for (let k = 0; k < TABLE_SIZE; k++) t[k] = (v[k] as number) / norm;
  tableCache = t;
  return t;
}

function validate(cfg: GaussianNoiseConfig): void {
  if (typeof cfg.powerDbfs !== 'number' || !Number.isFinite(cfg.powerDbfs)) throw new RangeError('powerDbfs must be a finite number');
  if (cfg.method !== undefined && cfg.method !== 'exact' && cfg.method !== 'fast') throw new RangeError("method must be 'exact' or 'fast'");
  noiseRoundKeys(cfg.seed);
}

export class GaussianNoiseSource {
  private cfg: Required<GaussianNoiseConfig>;
  private rk: [number, number, number, number];
  private sd: number;
  private table: Float32Array | undefined;

  constructor(cfg: GaussianNoiseConfig) {
    validate(cfg);
    this.cfg = { ...cfg, method: cfg.method ?? 'exact' };
    this.rk = noiseRoundKeys(cfg.seed);
    this.sd = Math.sqrt(10 ** (cfg.powerDbfs / 10) / 2);
    this.table = this.cfg.method === 'fast' ? noiseTable() : undefined;
  }

  get config(): Readonly<Required<GaussianNoiseConfig>> {
    return this.cfg;
  }

  /** Takes effect at the next fill or addTo; does not change the underlying unit-variance sequence. */
  setPowerDbfs(db: number): void {
    if (typeof db !== 'number' || !Number.isFinite(db)) throw new RangeError('powerDbfs must be a finite number');
    this.cfg = { ...this.cfg, powerDbfs: db };
    this.sd = Math.sqrt(10 ** (db / 10) / 2);
  }

  /** Overwrites `iq` (interleaved I, Q float32) with samples startSample, startSample + 1, ... */
  fill(iq: Float32Array, startSample: bigint): void {
    this.render(iq, startSample, false);
  }

  /** Adds the noise into `iq`. The noise for sample n depends only on (seed, n), never on the block cut. */
  addTo(iq: Float32Array, startSample: bigint): void {
    this.render(iq, startSample, true);
  }

  private render(iq: Float32Array, startSample: bigint, add: boolean): void {
    if (typeof startSample !== 'bigint') throw new TypeError('startSample must be a bigint (for example 0n), not a number');
    if (startSample < 0n) throw new RangeError('startSample must be >= 0');
    const count = iq.length >> 1;
    const n0 = BigInt.asUintN(64, startSample);
    let lo = Number(n0 & MASK_32) | 0;
    let hi = Number((n0 >> 32n) & MASK_32) | 0;
    const rk0 = this.rk[0];
    const rk1 = this.rk[1];
    const rk2 = this.rk[2];
    const rk3 = this.rk[3];
    const sd = this.sd;
    const table = this.table;
    if (table) {
      this.renderFast(iq, n0, count, add, table);
      return;
    }
    for (let s = 0; s < count; s++) {
      // 4-round Feistel, inlined (same as noiseHash)
      let l = lo;
      let r = hi;
      let t = l ^ fmix32((r + rk0) | 0);
      l = r;
      r = t;
      t = l ^ fmix32((r + rk1) | 0);
      l = r;
      r = t;
      t = l ^ fmix32((r + rk2) | 0);
      l = r;
      r = t;
      t = l ^ fmix32((r + rk3) | 0);
      l = r;
      r = t;
      let re: number;
      let im: number;
      const rad = Math.sqrt(-2 * Math.log(((l >>> 0) + 0.5) / TWO_POW_32)) * sd;
      const ang = (r >>> 0) * TWO_PI_OVER_2_32;
      re = rad * Math.cos(ang);
      im = rad * Math.sin(ang);
      const k = s << 1;
      if (add) {
        iq[k] = (iq[k] as number) + re;
        iq[k + 1] = (iq[k + 1] as number) + im;
      } else {
        iq[k] = re;
        iq[k + 1] = im;
      }
      lo = (lo + 1) | 0;
      if (lo === 0) hi = (hi + 1) | 0;
    }
  }

  /**
   * 'fast' method: one hash of counter c = n >> 1 gives four 16-bit table indices: sample 2c takes (I, Q) from the high
   * and low halves of word A, sample 2c + 1 from word B. Still a function of (seed, n) alone.
   */
  private renderFast(iq: Float32Array, n0: bigint, count: number, add: boolean, table: Float32Array): void {
    const c0 = n0 >> 1n;
    let lo = Number(c0 & MASK_32) | 0;
    let hi = Number((c0 >> 32n) & MASK_32) | 0;
    const rk0 = this.rk[0];
    const rk1 = this.rk[1];
    const rk2 = this.rk[2];
    const rk3 = this.rk[3];
    const sd = this.sd;
    let odd = (n0 & 1n) === 1n;
    let k = 0;
    const end = count << 1;
    while (k < end) {
      let l = lo;
      let r = hi;
      let t = l ^ fmix32((r + rk0) | 0);
      l = r;
      r = t;
      t = l ^ fmix32((r + rk1) | 0);
      l = r;
      r = t;
      t = l ^ fmix32((r + rk2) | 0);
      l = r;
      r = t;
      t = l ^ fmix32((r + rk3) | 0);
      l = r;
      r = t;
      if (!odd) {
        const re = (table[l >>> 16] as number) * sd;
        const im = (table[l & 0xffff] as number) * sd;
        if (add) {
          iq[k] = (iq[k] as number) + re;
          iq[k + 1] = (iq[k + 1] as number) + im;
        } else {
          iq[k] = re;
          iq[k + 1] = im;
        }
        k += 2;
      }
      odd = false;
      if (k < end) {
        const re = (table[r >>> 16] as number) * sd;
        const im = (table[r & 0xffff] as number) * sd;
        if (add) {
          iq[k] = (iq[k] as number) + re;
          iq[k + 1] = (iq[k + 1] as number) + im;
        } else {
          iq[k] = re;
          iq[k + 1] = im;
        }
        k += 2;
      }
      lo = (lo + 1) | 0;
      if (lo === 0) hi = (hi + 1) & 0x7fffffff; // the sample index wraps at 2^64, so the pair counter wraps at 2^63
    }
  }
}
