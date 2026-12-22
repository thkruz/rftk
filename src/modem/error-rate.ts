/**
 * Complementary error function, Gaussian tail Q(x) and uncoded (pre-FEC) error rates over AWGN with ideal
 * coherent detection and Gray mapping. Reference for the forms: Proakis and Salehi, Digital Communications,
 * 5th ed., ch. 4 (BPSK, QPSK, M-PSK and square QAM error probabilities); re-derived here.
 * No result is clamped: very small probabilities underflow to 0 only below about 1e-308.
 */
import { requireFinite, requireRange } from '../core/validate';

const TWO_OVER_SQRT_PI = 2 / Math.sqrt(Math.PI);

/**
 * erfc(x). Series erf(x) = 2/sqrt(pi) exp(-x^2) sum 2^n x^(2n+1) / (2n+1)!! (all terms positive, stable) for
 * |x| < 2, then the continued fraction erfc(x) = exp(-x^2) / (sqrt(pi) (x + (1/2)/(x + 1/(x + (3/2)/(x + ...)))))
 * for x >= 2. Relative error about 1e-14 or better over the whole real line.
 */
export function erfc(x: number): number {
  requireFinite('x', x);
  if (x < 0) return 2 - erfc(-x);
  if (x < 2) {
    let term = x;
    let sum = x;
    for (let n = 1; n < 200; n++) {
      term *= (2 * x * x) / (2 * n + 1);
      sum += term;
      if (term < sum * 1e-17) break;
    }
    return 1 - TWO_OVER_SQRT_PI * Math.exp(-x * x) * sum;
  }
  let t = x;
  for (let k = 120; k >= 1; k--) t = x + k / 2 / t;
  return Math.exp(-x * x) / (Math.sqrt(Math.PI) * t);
}

/**
 * Error function erf(x) = 2/sqrt(pi) integral from 0 to x of e^(-t^2) dt (DLMF 7.2.1). The same series as erfc for
 * |x| < 2, summed directly (no cancellation near 0, so the relative error stays about 1e-14 there), and 1 - erfc(x)
 * beyond. Odd: erf(-x) = -erf(x). Saturates to +-1 for |x| above about 6.
 */
export function erf(x: number): number {
  requireFinite('x', x);
  if (x < 0) return -erf(-x);
  if (x < 2) {
    let term = x;
    let sum = x;
    for (let n = 1; n < 200; n++) {
      term *= (2 * x * x) / (2 * n + 1);
      sum += term;
      if (term < sum * 1e-17) break;
    }
    return TWO_OVER_SQRT_PI * Math.exp(-x * x) * sum;
  }
  return 1 - erfc(x);
}

/**
 * Standard normal cumulative distribution Phi(z) = P(N(0,1) <= z) = erfc(-z / sqrt 2) / 2 (the lower tail is evaluated
 * through erfc, so it keeps its relative accuracy far below 1e-16; compare qFunction for the upper tail).
 */
export function standardNormalCdf(z: number): number {
  return 0.5 * erfc(-z / Math.SQRT2);
}

/** Gaussian tail probability Q(x) = P(N(0,1) > x) = erfc(x / sqrt 2) / 2. */
export function qFunction(x: number): number {
  return 0.5 * erfc(x / Math.SQRT2);
}

const lin = (db: number): number => 10 ** (db / 10);

/** Uncoded BPSK bit error rate: Pb = Q(sqrt(2 Eb/N0)). Exact for coherent detection. */
export function bpskBitErrorRate(params: { ebN0Db: number }): number {
  requireFinite('ebN0Db', params.ebN0Db);
  return qFunction(Math.sqrt(2 * lin(params.ebN0Db)));
}

/** Uncoded QPSK bit error rate, Gray mapping: Pb = Q(sqrt(2 Eb/N0)) = Q(sqrt(Es/N0)), Es = 2 Eb. Exact. */
export function qpskBitErrorRate(params: { esN0Db: number }): number {
  requireFinite('esN0Db', params.esN0Db);
  return qFunction(Math.sqrt(lin(params.esN0Db)));
}

/** Uncoded QPSK symbol error rate: 1 - (1 - Q(sqrt(Es/N0)))^2. Exact. */
export function qpskSymbolErrorRate(params: { esN0Db: number }): number {
  requireFinite('esN0Db', params.esN0Db);
  const q = qFunction(Math.sqrt(lin(params.esN0Db)));
  return 2 * q - q * q;
}

/**
 * M-PSK symbol error rate, M >= 4 a power of two, nearest-neighbour approximation 2 Q(sqrt(2 Es/N0) sin(pi/M)).
 * Accurate when the result is below about 0.1 (it ignores far-neighbour overlap and can exceed 1 at very
 * low Es/N0); for M = 4 it differs from the exact 2Q - Q^2 by the Q^2 term.
 */
export function mpskSymbolErrorRateApprox(params: { esN0Db: number; m: number }): number {
  requireFinite('esN0Db', params.esN0Db);
  requirePowerOfTwo(params.m, 4);
  return 2 * qFunction(Math.sqrt(2 * lin(params.esN0Db)) * Math.sin(Math.PI / params.m));
}

/** M-PSK bit error rate with Gray mapping: SER / log2(M) (one bit error per symbol error to a neighbour). */
export function mpskBitErrorRateApprox(params: { esN0Db: number; m: number }): number {
  return mpskSymbolErrorRateApprox(params) / Math.log2(params.m);
}

/**
 * Square M-QAM symbol error rate, M = 4^k (4, 16, 64, ...): 1 - (1 - Pc)^2 with
 * Pc = 2 (1 - 1/sqrt(M)) Q(sqrt(3 Es / ((M - 1) N0))), the per-dimension error rate. Exact for ideal
 * square-constellation detection.
 */
export function squareQamSymbolErrorRate(params: { esN0Db: number; m: number }): number {
  requireFinite('esN0Db', params.esN0Db);
  requirePowerOfTwo(params.m, 4);
  const root = Math.sqrt(params.m);
  if (!Number.isInteger(root)) throw new RangeError(`m = ${params.m} is not a perfect square`);
  const pc = 2 * (1 - 1 / root) * qFunction(Math.sqrt((3 * lin(params.esN0Db)) / (params.m - 1)));
  // 1 - (1 - pc)^2 = pc (2 - pc), identical algebra without the cancellation at small pc.
  return pc * (2 - pc);
}

/** Square M-QAM bit error rate with Gray mapping, SER / log2(M) (accurate when SER is small). */
export function squareQamBitErrorRateApprox(params: { esN0Db: number; m: number }): number {
  return squareQamSymbolErrorRate(params) / Math.log2(params.m);
}

function requirePowerOfTwo(m: number, min: number): void {
  requireRange('m', m, min, 2 ** 20, 'symbols');
  if (!Number.isInteger(Math.log2(m))) throw new RangeError(`m = ${m} must be a power of two`);
}
