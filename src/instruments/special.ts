/**
 * Error-function helpers for the spectrum-analyzer response (module-private; not part of the public API).
 * erfc is the one implementation in modem/error-rate (series below x = 2, continued fraction above, relative error
 * about 1e-14); this module adds the infinite limits and rejects NaN, which the public erfc does not accept.
 */
import { RftkDomainError } from '../core/validate';
import { erfc as erfcFinite, qFunction } from '../modem/error-rate';

/** Complementary error function erfc(x) = 1 - erf(x); erfc(+Infinity) = 0 and erfc(-Infinity) = 2; NaN throws. */
export function erfc(x: number): number {
  if (Number.isNaN(x)) throw new RftkDomainError('erfc argument is NaN');
  if (x === Number.POSITIVE_INFINITY) return 0;
  if (x === Number.NEGATIVE_INFINITY) return 2;
  return erfcFinite(x);
}

/**
 * Standard normal upper tail Q(z) = 1 - Phi(z): the public qFunction, which this delegates to for finite z, plus the
 * limits Q(+Infinity) = 0 and Q(-Infinity) = 1; NaN throws.
 */
export function normalUpperTail(z: number): number {
  if (Number.isNaN(z)) throw new RftkDomainError('normalUpperTail argument is NaN');
  if (z === Number.POSITIVE_INFINITY) return 0;
  if (z === Number.NEGATIVE_INFINITY) return 1;
  return qFunction(z);
}

/**
 * Probability that a standard normal lies in [lo, hi], computed from tails so far-tail values keep their relative
 * accuracy. Requires lo <= hi (infinite bounds allowed); a reversed or NaN interval throws.
 */
export function normalIntervalProbability(lo: number, hi: number): number {
  if (Number.isNaN(lo) || Number.isNaN(hi)) throw new RftkDomainError('normalIntervalProbability bounds must not be NaN');
  if (lo > hi) throw new RftkDomainError(`normalIntervalProbability needs lo <= hi, got lo = ${lo}, hi = ${hi}`);
  if (lo > 0) return normalUpperTail(lo) - normalUpperTail(hi);
  if (hi < 0) return normalUpperTail(-hi) - normalUpperTail(-lo);
  return 1 - normalUpperTail(hi) - normalUpperTail(-lo);
}

/**
 * Scaled complementary error function erfcx(x) = exp(x^2) erfc(x) for x >= 5, from the continued fraction
 * erfcx(x) = 1 / (sqrt(pi) (x + (1/2)/(x + 1/(x + (3/2)/(x + ...))))) (60 terms, converged to double precision for
 * x >= 5). It does not underflow where erfc does, so far-tail Gaussian integrals stay representable. Smaller x throws.
 */
export function erfcxLargeArgument(x: number): number {
  if (!(x >= 5)) throw new RftkDomainError(`erfcxLargeArgument needs x >= 5, got ${x}`);
  if (x === Number.POSITIVE_INFINITY) return 0;
  let t = x;
  for (let k = 60; k >= 1; k -= 1) t = x + k / 2 / t;
  return 1 / (Math.sqrt(Math.PI) * t);
}
