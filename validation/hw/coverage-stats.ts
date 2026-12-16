/** Statistics of the coverage test (TOLERANCES.md section 10): no dependency on the harness, so unit tests can import it. */

export const K = 5;

/** Regularised lower incomplete gamma P(a, x) (series below a + 1, continued fraction above). */
export function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  const lg = lgamma(a);
  if (x < a + 1) {
    let sum = 1 / a;
    let term = sum;
    for (let n = 1; n < 1000; n++) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - lg);
  }
  let b = x + 1 - a;
  let c = 1 / 1e-300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - lg) * h;
}
function lgamma(z: number): number {
  const g = [76.18009172947, -86.50532032942, 24.01409824083, -1.23173957245, 0.12086509739e-2, -0.5395239385e-5];
  let y = z;
  const t = z + 5.5 - (z + 0.5) * Math.log(z + 5.5);
  let ser = 1.000000000190015;
  for (const c of g) ser += c / ++y;
  return -t + Math.log((2.506628274631 * ser) / z);
}
/** Two-sided p-value of a chi-square statistic with k degrees of freedom. */
export function chi2TwoSided(stat: number, k: number): number {
  const cdf = gammaP(k / 2, stat / 2);
  return Math.min(1, 2 * Math.min(cdf, 1 - cdf));
}

export interface Row {
  group: string;
  metric: string;
  unit: string;
  n: number;
  mean: number;
  sdEmpirical: number;
  sdPredicted: number;
  ratio: number;
  chi2: number;
  dof: number;
  pTwoSided: number;
  fractionBeyondK: number;
  tolerance: number;
  toleranceOverEmpiricalSd: number;
  lag1: number;
  /** Standard deviation from successive differences, sqrt(mean((v[i] - v[i-1])^2) / 2): insensitive to slow drift. */
  sdSuccessive: number;
  ratioSuccessive: number;
}

export function summarise(group: string, metric: string, unit: string, v: number[], sd: number[]): Row {
  const n = v.length;
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const s2 = v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
  const sdPred = Math.sqrt(sd.reduce((a, b) => a + b * b, 0) / n);
  const chi2 = ((n - 1) * s2) / (sdPred * sdPred);
  let beyond = 0;
  for (let i = 0; i < n; i++) if (Math.abs(v[i]! - mean) > K * sd[i]!) beyond++;
  let num = 0;
  for (let i = 1; i < n; i++) num += (v[i]! - mean) * (v[i - 1]! - mean);
  const lag1 = num / (s2 * (n - 1));
  let dd = 0;
  for (let i = 1; i < n; i++) dd += (v[i]! - v[i - 1]!) ** 2;
  const sdSuccessive = Math.sqrt(dd / (2 * (n - 1)));
  return {
    group,
    metric,
    unit,
    n,
    mean,
    sdEmpirical: Math.sqrt(s2),
    sdPredicted: sdPred,
    ratio: Math.sqrt(s2) / sdPred,
    chi2,
    dof: n - 1,
    pTwoSided: chi2TwoSided(chi2, n - 1),
    fractionBeyondK: beyond / n,
    tolerance: K * sdPred,
    toleranceOverEmpiricalSd: (K * sdPred) / Math.sqrt(s2),
    lag1,
    sdSuccessive,
    ratioSuccessive: sdSuccessive / sdPred,
  };
}
