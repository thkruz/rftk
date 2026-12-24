/** A rate 1/n binary convolutional code without feedback. */
export interface ConvolutionalCode {
  /** K, 2..9: an output depends on the newest bit and the K - 1 before it. */
  readonly constraintLength: number;
  /** One per output, 1..8 of them, the newest bit in the most significant of K bits, e.g. 0o171. */
  readonly polynomials: readonly number[];
}

/** The K = 7, rate 1/2 code of CCSDS 131.0-B, without that standard's inversion of the second output. */
export const CCSDS_K7_RATE_HALF: ConvolutionalCode = Object.freeze({ constraintLength: 7, polynomials: Object.freeze([0o171, 0o133]) });

export interface ViterbiOptions {
  /** Steps between a bit and the decision on it. Default 16 K. Punctured codes need more. */
  readonly tracebackDepth?: number;
  /** 'zero' (default) when the encoder is known to start with zeros, 'unknown' when joining a running stream. */
  readonly start?: 'zero' | 'unknown';
}

function checkCode({ constraintLength: k, polynomials }: ConvolutionalCode): void {
  if (!Number.isInteger(k) || k < 2 || k > 9) throw new RangeError(`constraintLength must be an integer in 2..9, got ${k}`);
  if (polynomials.length < 1 || polynomials.length > 8) throw new RangeError(`need 1..8 polynomials, got ${polynomials.length}`);
  for (const p of polynomials) {
    if (!Number.isInteger(p) || p < 1 || p >= 2 ** k) throw new RangeError(`polynomial ${p} does not fit constraint length ${k}`);
  }
}

function parity(v: number): number {
  let p = 0;
  for (let x = v; x; x &= x - 1) p ^= 1;
  return p;
}

/**
 * Encodes from the all-zero state, n output bits for each input bit in the order of `polynomials`. `terminate` adds
 * K - 1 zeros to the input, which bring the encoder back to zero.
 */
export function convolutionalEncode(code: ConvolutionalCode, bits: ArrayLike<number>, { terminate = false } = {}): Uint8Array {
  checkCode(code);
  const { constraintLength: k, polynomials } = code;
  const n = polynomials.length;
  const steps = bits.length + (terminate ? k - 1 : 0);
  const out = new Uint8Array(steps * n);
  let register = 0;
  for (let i = 0; i < steps; i++) {
    const bit = i < bits.length ? (bits[i] as number) : 0;
    if (bit !== 0 && bit !== 1) throw new RangeError(`bit ${i} is ${bit}, not 0 or 1`);
    register = (bit << (k - 1)) | (register >> 1);
    for (let p = 0; p < n; p++) out[i * n + p] = parity(register & (polynomials[p] as number));
  }
  return out;
}

/** Soft values are held as integers of 1/256, up to 64 either way, so 32-bit sums cannot overflow. */
const SCALE = 256;
const LIMIT = 64 * SCALE;
/** Bits decided per traceback. */
const BATCH = 512;
/** Lower than any path from the known start can fall within K - 1 steps. */
const EXCLUDED = -(2 ** 24);

/**
 * Maximum-likelihood sequence decoder for a stream of soft values: positive for a sent 1, negative for a 0, larger
 * for more certain, 0 for an erased or punctured bit. Scale them so that a clean bit is about 1: values are rounded
 * to 1/256 and limited to +-64.
 */
export class ViterbiDecoder {
  private readonly code: ConvolutionalCode;
  private readonly depth: number;
  private readonly start: 'zero' | 'unknown';
  private readonly states: number;
  /** For each new state, the outputs expected (as an index into `gains`) when the oldest bit was 0 or 1. */
  private readonly expect0: Uint8Array;
  private readonly expect1: Uint8Array;
  private readonly gains: Int32Array;
  /** Every output uses the newest and the oldest bit, so a change of either inverts them all. True of the usual codes. */
  private readonly symmetric: boolean;
  /** The oldest bit of the better path into each state, for each step held. */
  private readonly choice: Uint8Array;
  private metric: Int32Array;
  private next: Int32Array;
  private held = 0;

  constructor(code: ConvolutionalCode, { tracebackDepth, start = 'zero' }: ViterbiOptions = {}) {
    checkCode(code);
    const { constraintLength: k, polynomials } = code;
    const depth = tracebackDepth ?? 16 * k;
    if (!Number.isInteger(depth) || depth < k || depth > 4096)
      throw new RangeError(`tracebackDepth must be an integer in ${k}..4096, got ${depth}`);
    if (start !== 'zero' && start !== 'unknown') throw new RangeError(`start must be 'zero' or 'unknown', got ${String(start)}`);
    this.code = code;
    this.depth = depth;
    this.start = start;
    this.states = 2 ** (k - 1);
    const outputs = (register: number) => polynomials.reduce((sum, p, i) => sum | (parity(register & p) << i), 0);
    this.expect0 = Uint8Array.from({ length: this.states }, (_, s) => outputs(s << 1));
    this.expect1 = Uint8Array.from({ length: this.states }, (_, s) => outputs((s << 1) | 1));
    this.gains = new Int32Array(2 ** polynomials.length);
    this.symmetric = polynomials.every((p) => p & 1 && p >> (k - 1));
    this.choice = new Uint8Array((depth + BATCH) * this.states);
    this.metric = new Int32Array(this.states);
    this.next = new Int32Array(this.states);
    this.reset();
  }

  /** Forgets everything, for a new stream. */
  reset(): void {
    this.held = 0;
    this.metric.fill(this.start === 'zero' ? EXCLUDED : 0);
    this.metric[0] = 0;
  }

  /** Takes whole steps of n soft values. Returns the bits decided by now, in batches, at least the traceback depth behind. */
  push(soft: ArrayLike<number>): Uint8Array {
    const n = this.code.polynomials.length;
    if (soft.length % n) throw new RangeError(`need a multiple of ${n} soft values, got ${soft.length}`);
    for (let i = 0; i < soft.length; i++) if (Number.isNaN(soft[i])) throw new RangeError(`soft value ${i} is not a number`);
    const steps = soft.length / n;
    const full = this.depth + BATCH;
    const out = new Uint8Array(Math.max(0, Math.floor((this.held + steps - this.depth) / BATCH)) * BATCH);
    let written = 0;
    for (let i = 0; i < steps; i++) {
      this.step(soft, i * n);
      if (this.held < full) continue;
      out.set(this.trace(this.best(), BATCH), written);
      written += BATCH;
      this.choice.copyWithin(0, BATCH * this.states);
      this.held = this.depth;
      // Only differences between metrics matter. Taking the best off keeps them small
      const top = this.metric[this.best()] as number;
      for (let s = 0; s < this.states; s++) this.metric[s] = (this.metric[s] as number) - top;
    }
    return out;
  }

  /** The bits still held, and a reset. `terminated`: the encoder ended with K - 1 zeros, which are decoded as bits too. */
  finish({ terminated = false } = {}): Uint8Array {
    const out = this.trace(terminated ? 0 : this.best(), this.held);
    this.reset();
    return out;
  }

  private step(soft: ArrayLike<number>, from: number): void {
    const { metric, next, choice, expect0, expect1, gains, states } = this;
    const n = this.code.polynomials.length;
    // Correlation of the soft values with each pattern of outputs, built up one output at a time
    gains[0] = 0;
    for (let p = 0, size = 1; p < n; p++, size *= 2) {
      const v = Math.max(-LIMIT, Math.min(LIMIT, Math.round((soft[from + p] as number) * SCALE)));
      for (let i = 0; i < size; i++) {
        const g = gains[i] as number;
        gains[i] = g - v;
        gains[size + i] = g + v;
      }
    }
    const row = this.held++ * states;
    // The greater of two sums is taken without a branch, as the outcome cannot be predicted
    if (this.symmetric) {
      // Two new states share two old ones, and one gain with either sign serves all four sums
      const half = states >> 1;
      for (let s = 0; s < half; s++) {
        const gain = gains[expect0[s] as number] as number;
        const zero = metric[2 * s] as number;
        const one = metric[2 * s + 1] as number;
        const d = (zero - one + 2 * gain) | 0;
        const m = d >> 31;
        next[s] = one - gain + (d & ~m);
        choice[row + s] = m & 1;
        const e = (zero - one - 2 * gain) | 0;
        const n = e >> 31;
        next[s + half] = one + gain + (e & ~n);
        choice[row + s + half] = n & 1;
      }
    } else {
      const mask = states - 1;
      for (let s = 0; s < states; s++) {
        const before = (s << 1) & mask;
        const zero = (metric[before] as number) + (gains[expect0[s] as number] as number);
        const one = (metric[before + 1] as number) + (gains[expect1[s] as number] as number);
        const d = zero - one;
        const sign = d >> 31;
        next[s] = one + (d & ~sign);
        choice[row + s] = sign & 1;
      }
    }
    this.metric = next;
    this.next = metric;
  }

  private best(): number {
    let best = 0;
    for (let s = 1; s < this.states; s++) if ((this.metric[s] as number) > (this.metric[best] as number)) best = s;
    return best;
  }

  /** Follows the path that ends in `state` back through every step held and gives its first `count` bits. */
  private trace(state: number, count: number): Uint8Array {
    const { states, choice } = this;
    const newest = this.code.constraintLength - 2;
    const out = new Uint8Array(count);
    for (let i = this.held - 1, s = state; i >= 0; i--) {
      if (i < count) out[i] = s >> newest;
      s = ((s << 1) & (states - 1)) | (choice[i * states + s] as number);
    }
    return out;
  }
}

/** Decodes a whole block. With `terminated`, the K - 1 zeros at its end are checked for by the path and left out. */
export function viterbiDecode(code: ConvolutionalCode, soft: ArrayLike<number>, { terminated = false } = {}): Uint8Array {
  const decoder = new ViterbiDecoder(code);
  const first = decoder.push(soft);
  const last = decoder.finish({ terminated });
  const tail = terminated ? code.constraintLength - 1 : 0;
  const total = first.length + last.length - tail;
  if (total < 0) throw new RangeError('a terminated block must hold at least the terminating steps');
  const out = new Uint8Array(first.length + last.length);
  out.set(first);
  out.set(last, first.length);
  return out.subarray(0, total);
}
