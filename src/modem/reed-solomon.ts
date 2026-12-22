/**
 * Reed-Solomon block decoding failure from the symbol error rate.
 * An RS(n, k) code over GF(2^m) has minimum distance d = n - k + 1 = 2t + 1 (it meets the Singleton bound), so a
 * bounded-distance decoder corrects up to t = floor((n - k) / 2) symbol errors in a block of n symbols and fails
 * (miscorrects or flags an uncorrectable block) when more than t symbols are in error. The symbol errors are assumed
 * independent and equally likely (ideal interleaving), the assumption the handbook states for the concatenated case.
 * Source: ITU-R Handbook on Satellite Communications (Fixed-Satellite Service), 3rd ed. (2002), Appendix 3.2,
 * section AP3.2-3.2 (definitions k = n - 2t, d = n - k + 1 = 2t + 1; independent uniformly distributed symbol errors).
 * Derivation: docs/validation/derivations.md#reed-solomon-block-failure.
 * Code parameters (n, k) are inputs: this module holds no standard's values.
 */
import { RftkDomainError, requireFinite } from '../core/validate';

function checkCode(n: number, k: number): void {
  if (!Number.isInteger(n) || !Number.isInteger(k)) throw new RftkDomainError(`n = ${n} and k = ${k} must be integers`);
  if (!(k >= 1 && k <= n)) throw new RftkDomainError(`k = ${k} must satisfy 1 <= k <= n = ${n}`);
}

/** Number of symbol errors an RS(n, k) bounded-distance decoder corrects: t = floor((n - k) / 2). */
export function reedSolomonCorrectableSymbols(params: { n: number; k: number }): number {
  checkCode(params.n, params.k);
  return Math.floor((params.n - params.k) / 2);
}

/** ln(n!) by exact summation of logarithms for 0 <= n <= 1e6 integers. */
function lnFactorials(n: number): Float64Array {
  const t = new Float64Array(n + 1);
  for (let i = 2; i <= n; i++) t[i] = (t[i - 1] ?? 0) + Math.log(i);
  return t;
}

/**
 * Probability that an RS(n, k) block is not decoded correctly: P = sum_{j = t+1}^{n} C(n, j) p^j (1 - p)^(n - j),
 * p the symbol error probability at the decoder input. Terms are summed in the logarithmic domain, smallest first.
 * p = 0 gives 0 and p = 1 gives 1 (for t < n). n is limited to 1e6.
 */
export function reedSolomonBlockFailureProbability(params: { n: number; k: number; symbolErrorProbability: number }): number {
  const { n, k, symbolErrorProbability: p } = params;
  checkCode(n, k);
  if (n > 1_000_000) throw new RftkDomainError(`n = ${n} exceeds 1e6`);
  requireFinite('symbolErrorProbability', p);
  if (p < 0 || p > 1) throw new RftkDomainError(`symbolErrorProbability = ${p} must be in [0, 1]`);
  const t = Math.floor((n - k) / 2);
  if (t >= n) return 0;
  if (p === 0) return 0;
  if (p === 1) return 1;
  const lf = lnFactorials(n);
  const lp = Math.log(p);
  const lq = Math.log1p(-p);
  let sum = 0;
  for (let j = n; j > t; j--) {
    sum += Math.exp((lf[n] ?? 0) - (lf[j] ?? 0) - (lf[n - j] ?? 0) + j * lp + (n - j) * lq);
  }
  return Math.min(1, sum);
}

/**
 * Symbol error probability at which an RS(n, k) block fails with probability `blockFailureProbability` (the
 * inverse of {@link reedSolomonBlockFailureProbability}, found by bisection on log p; the failure probability
 * increases monotonically with p). The target must be in (0, 1).
 */
export function reedSolomonSymbolErrorForBlockFailure(params: { n: number; k: number; blockFailureProbability: number }): number {
  const { n, k, blockFailureProbability: target } = params;
  checkCode(n, k);
  requireFinite('blockFailureProbability', target);
  if (!(target > 0 && target < 1)) throw new RftkDomainError(`blockFailureProbability = ${target} must be in (0, 1)`);
  const t = Math.floor((n - k) / 2);
  if (t >= n) throw new RftkDomainError('a code with t >= n never fails');
  let lo = Math.log(1e-300);
  let hi = 0;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const f = reedSolomonBlockFailureProbability({ n, k, symbolErrorProbability: Math.exp(mid) });
    if (f < target) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-15) break;
  }
  return Math.exp((lo + hi) / 2);
}
