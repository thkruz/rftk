// Pure helpers for scripts/dsp-perf.mjs (latency statistics and rate bisection).

/** Percentile by nearest rank on an unsorted array (q in 0..1). */
export function percentile(values, q) {
  if (values.length === 0) return Number.NaN;
  const s = [...values].sort((a, b) => a - b);
  const rank = Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1));
  return s[rank];
}

/** Median, p95 and max of a trial list. */
export function summarize(values) {
  return { n: values.length, median: percentile(values, 0.5), p95: percentile(values, 0.95), max: Math.max(...values) };
}

/**
 * Highest passing rate in [lo, hi] to within `tol` (absolute). `pass(rate)` is async and returns a boolean.
 * Assumes lo passes and hi may not; returns `{ best, tested }`. If hi passes, best is hi.
 */
export async function bisectRate(pass, lo, hi, tol) {
  const tested = [];
  const check = async (r) => {
    const ok = await pass(r);
    tested.push({ rate: r, pass: ok });
    return ok;
  };
  if (await check(hi)) return { best: hi, tested };
  let best = null;
  let a = lo;
  let b = hi;
  while (b - a > tol) {
    const mid = (a + b) / 2;
    if (await check(mid)) {
      best = mid;
      a = mid;
    } else b = mid;
  }
  return { best, tested };
}

/** A run passes when RTF is below 1 with no lost and no late blocks. */
export function runPasses(res) {
  return res.rtfMean < 1 && res.blocksLost === 0 && res.blocksLate === 0;
}
