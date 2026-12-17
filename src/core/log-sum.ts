/**
 * Log-domain sums and differences that never form 10^(x/10) of the extreme value, so a level of -4000 dB or
 * +4000 dB passes through unchanged and the small differences between close levels keep their relative precision.
 */

/** 10 ln(10) / 100: converts a level in dB to the natural-log exponent of its power ratio is x * LN10_OVER_10. */
export const LN10_OVER_10 = Math.LN10 / 10;

/**
 * 10 log10(sum 10^(x_i/10)) for finite levels, referenced to the largest level: m + 10 log10(sum 10^((x_i - m)/10)).
 * Every term is in (0, 1] so nothing overflows, and a single level returns itself exactly. Needs at least one level.
 */
export function powerSumDb(levelsDb: readonly number[]): number {
  let m = Number.NEGATIVE_INFINITY;
  for (const x of levelsDb) if (x > m) m = x;
  if (m === Number.NEGATIVE_INFINITY || m === Number.POSITIVE_INFINITY) return m;
  let sum = 0;
  for (const x of levelsDb) sum += 10 ** ((x - m) / 10);
  return m + 10 * Math.log10(sum);
}

/**
 * 10 log10(10^(a/10) - 10^(b/10)) for finite a > b: a + 10 log10(1 - 10^((b - a)/10)), with the bracket evaluated
 * by expm1 when the levels are close and by log1p when they are far apart.
 */
export function powerDifferenceDb(aDb: number, bDb: number): number {
  const x = (bDb - aDb) * LN10_OVER_10; // < 0
  const ln1m = x > -Math.LN2 ? Math.log(-Math.expm1(x)) : Math.log1p(-Math.exp(x));
  return aDb + ln1m / LN10_OVER_10;
}
