/**
 * Error-function helpers for the spectrum-analyzer response (module-private; not part of the public API).
 * erfc is accurate to better than 1e-13 relative over the whole line: a positive-term series below x = 2.5 and a
 * continued fraction above it (the tails matter, because a signal far outside the RBW is a small difference of
 * two cumulative values).
 */

const SQRT_PI = Math.sqrt(Math.PI);

/** erf(x) for 0 <= x < 2.5 by erf(x) = 2/sqrt(pi) exp(-x^2) sum_{n>=0} 2^n x^(2n+1) / (1 3 5 ... (2n+1)). */
function erfSeriesNonNegative(x: number): number {
  let term = x;
  let sum = x;
  for (let n = 1; n < 200; n += 1) {
    term *= (2 * x * x) / (2 * n + 1);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return (2 / SQRT_PI) * Math.exp(-x * x) * sum;
}

/** erfc(x) for x >= 2.5 by the continued fraction erfc(x) = exp(-x^2) / (sqrt(pi) (x + (1/2)/(x + 1/(x + (3/2)/(x + ...))))). */
function erfcContinuedFraction(x: number): number {
  let k = x;
  for (let n = 80; n >= 1; n -= 1) {
    k = x + n / 2 / k;
  }
  return Math.exp(-x * x) / (SQRT_PI * k);
}

/** Complementary error function erfc(x) = 1 - erf(x), any finite x. */
export function erfc(x: number): number {
  if (x < 0) return 2 - erfc(-x);
  if (x < 2.5) return 1 - erfSeriesNonNegative(x);
  return erfcContinuedFraction(x);
}

/** Standard normal upper tail Q(z) = 1 - Phi(z). */
export function normalUpperTail(z: number): number {
  return 0.5 * erfc(z / Math.SQRT2);
}

/** Probability that a standard normal lies in [lo, hi], lo <= hi, computed from tails so far-tail values keep their relative accuracy. */
export function normalIntervalProbability(lo: number, hi: number): number {
  if (lo > 0) return normalUpperTail(lo) - normalUpperTail(hi);
  if (hi < 0) return normalUpperTail(-hi) - normalUpperTail(-lo);
  return 1 - normalUpperTail(hi) - normalUpperTail(-lo);
}
