/**
 * ITU-R P.618-14 rain statistics beyond a single path: long-term frequency scaling (section 2.2.1.3), site diversity
 * (section 2.2.4) and the non-geostationary exceedance sum (section 8), with the Gaussian helpers they need.
 *
 * Log-normal parameters (mu, sigma of ln A) and rain probabilities are caller inputs, as in the Recommendation, where
 * they come from the single-site prediction of section 2.2.1.1 or from measured statistics. No policy constant is
 * defaulted and nothing is clamped: inputs outside a printed validity range throw RftkDomainError.
 */

import { RftkDomainError, requireFinite, requirePositive, requireRange } from '../core/validate';
import { qFunction } from '../modem/error-rate';

// 16-point Gauss-Legendre nodes and weights on [-1, 1] (positive half; the rule is symmetric).
const GL_X = [
  0.0950125098376374, 0.2816035507792589, 0.4580167776572274, 0.6178762444026438, 0.755404408355003, 0.8656312023878318, 0.9445750230732326,
  0.9894009349916499,
];
const GL_W = [
  0.1894506104550685, 0.1826034150449236, 0.1691565193950025, 0.1495959888165767, 0.1246289712555339, 0.0951585116824928,
  0.0622535239386479, 0.0271524594117541,
];

function glPanel(f: (t: number) => number, lo: number, hi: number): number {
  const mid = 0.5 * (lo + hi);
  const half = 0.5 * (hi - lo);
  let sum = 0;
  for (let k = 0; k < GL_X.length; k++) {
    const off = half * (GL_X[k] as number);
    sum += half * (GL_W[k] as number) * (f(mid - off) + f(mid + off));
  }
  return sum;
}

/**
 * Composite 16-point Gauss-Legendre rule on panels of at most maxPanelWidth, then each panel is bisected until its
 * halves agree with it to 1e-15 of the whole-interval estimate (so a feature much narrower than a panel, as at a
 * near-singular correlation, is resolved instead of being missed). The recursion depth is limited to 60 halvings.
 */
function integrate(f: (t: number) => number, lo: number, hi: number, maxPanelWidth: number): number {
  const panels = Math.max(1, Math.ceil(Math.abs(hi - lo) / maxPanelWidth));
  const w = (hi - lo) / panels;
  const whole: number[] = [];
  let scale = 0;
  for (let p = 0; p < panels; p++) {
    const v = glPanel(f, lo + p * w, lo + (p + 1) * w);
    whole.push(v);
    scale += Math.abs(v);
  }
  const tol = 1e-15 * scale;
  const refine = (a: number, b: number, v: number, depth: number): number => {
    const m = 0.5 * (a + b);
    const left = glPanel(f, a, m);
    const right = glPanel(f, m, b);
    if (depth >= 60 || Math.abs(left + right - v) <= tol) return left + right;
    return refine(a, m, left, depth + 1) + refine(m, b, right, depth + 1);
  };
  let sum = 0;
  for (let p = 0; p < panels; p++) sum += refine(lo + p * w, lo + (p + 1) * w, whole[p] as number, 0);
  return sum;
}

const SQRT_2PI = Math.sqrt(2 * Math.PI);

/**
 * Inverse of the complementary cumulative normal distribution, Q^-1(p) with Q(x) = P(N(0,1) > x) (P.618-14 equations
 * 33, 35 and 36 define Q and use Q^-1). Defined for 0 < p < 1. Newton iteration on ln Q(x) from the Abramowitz and
 * Stegun 26.2.23 estimate, using this library's `qFunction`; p > 0.5 uses the symmetry Q^-1(p) = -Q^-1(1 - p).
 */
export function inverseQFunction(p: number): number {
  requireFinite('p', p);
  if (!(p > 0 && p < 1)) throw new RftkDomainError(`p = ${p} must be in the open interval (0, 1)`);
  if (p === 0.5) return 0;
  if (p > 0.5) return -inverseQFunction(1 - p);
  const t = Math.sqrt(-2 * Math.log(p));
  let x = t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);
  const lnp = Math.log(p);
  for (let i = 0; i < 60; i++) {
    const q = qFunction(x);
    const dens = Math.exp(-0.5 * x * x) / SQRT_2PI;
    const dx = (Math.log(q) - lnp) * (q / dens);
    x += dx;
    if (Math.abs(dx) <= 1e-15 * (1 + Math.abs(x))) break;
  }
  return x;
}

/**
 * Upper-orthant probability of the standard bivariate normal distribution, P(X > h, Y > k) for correlation rho
 * (the integral of equations 28 and 30 of P.618-14, written with the thresholds as limits). Plackett's identity
 * dL/drho = phi2(h, k; rho) integrated from 0 with the substitution rho = sin t:
 * L = Q(h) Q(k) + (1 / 2 pi) integral_0^asin(rho) exp(-(h^2 - 2 h k sin t + k^2) / (2 cos^2 t)) dt,
 * by composite 16-point Gauss-Legendre quadrature (for rho < 0 and h + k >= 0 the integral runs from rho = -1 instead,
 * where L = 0, to avoid cancellation). Requires |rho| < 1.
 */
export function bivariateNormalUpperTail(h: number, k: number, rho: number): number {
  requireFinite('h', h);
  requireFinite('k', k);
  requireFinite('rho', rho);
  if (!(Math.abs(rho) < 1)) throw new RftkDomainError(`rho = ${rho} must satisfy |rho| < 1`);
  // The Plackett integrand exp(-(h^2 - 2hk sin t + k^2) / (2 cos^2 t)) is integrated in s = pi/2 - |t|, where cos t = sin s
  // and 1 - sin|t| = 2 sin^2(s/2), so that the numerator is (h -+ k)^2 +- 4 h k sin^2(s/2) with no cancellation and the
  // lower limit acos|rho| is exact however close |rho| is to 1 (the integrand then has a narrow peak that the adaptive
  // rule resolves).
  const absRho = Math.abs(rho);
  const sLow = absRho > 0.5 ? 2 * Math.asin(Math.sqrt((1 - absRho) / 2)) : Math.acos(absRho);
  const peak =
    (d: number, b: number) =>
    (s: number): number => {
      const sn = Math.sin(s);
      const half = Math.sin(0.5 * s);
      return Math.exp(-(d * d + b * half * half) / (2 * sn * sn));
    };
  if (rho >= 0) return qFunction(h) * qFunction(k) + integrate(peak(h - k, 4 * h * k), sLow, Math.PI / 2, 0.05) / (2 * Math.PI);
  // For rho < 0 and h + k >= 0 the region is small and Q(h) Q(k) minus the integral would cancel; integrate up from
  // rho = -1 instead, where the probability is 0 (the two half-planes do not overlap), i.e. over u = pi/2 + t in [0, acos|rho|].
  if (h + k >= 0) return integrate(peak(h + k, -4 * h * k), 0, sLow, 0.05) / (2 * Math.PI);
  return qFunction(h) * qFunction(k) - integrate(peak(h + k, -4 * h * k), sLow, Math.PI / 2, 0.05) / (2 * Math.PI);
}

/** Valid frequency range of the empirical scaling of section 2.2.1.3.2, GHz. */
export const P618_RAIN_SCALING_FREQUENCY_RANGE_GHZ = [7, 55] as const;

export interface RainFrequencyScalingP618Input {
  /** Rain attenuation at frequency 1 for the equiprobable exceedance, dB. */
  attenuation1Db: number;
  frequency1GHz: number;
  frequency2GHz: number;
}

/**
 * Long-term empirical frequency scaling of rain attenuation on the same path, P.618-14 section 2.2.1.3.2 equations
 * 24 to 26: A2 = A1 (phi2/phi1)^(1 - H), phi(f) = f^2 / (1 + 1e-4 f^2),
 * H = 1.12e-3 (phi2/phi1)^0.5 (phi1 A1)^0.55. Valid 7 to 55 GHz on both frequencies; A1 >= 0.
 */
export function rainFrequencyScalingP618(input: RainFrequencyScalingP618Input): number {
  const { attenuation1Db: a1, frequency1GHz: f1, frequency2GHz: f2 } = input;
  const [lo, hi] = P618_RAIN_SCALING_FREQUENCY_RANGE_GHZ;
  requireRange('frequency1GHz', f1, lo, hi, 'GHz');
  requireRange('frequency2GHz', f2, lo, hi, 'GHz');
  requireFinite('attenuation1Db', a1);
  if (a1 < 0) throw new RftkDomainError(`attenuation1Db = ${a1} dB must be >= 0`);
  const phi = (f: number): number => (f * f) / (1 + 1e-4 * f * f);
  const phi1 = phi(f1);
  const phi2 = phi(f2);
  const ratio = phi2 / phi1;
  const h = 1.12e-3 * Math.sqrt(ratio) * (phi1 * a1) ** 0.55;
  return a1 * ratio ** (1 - h);
}

/** Log-normal description of a path's rain attenuation: ln A = sigma Q^-1(P / Prain) + mu (equation 34). */
export interface LogNormalRainP618 {
  /** Mean of ln A (A in dB). */
  mu: number;
  /** Standard deviation of ln A. */
  sigma: number;
}

export interface RainAttenuationPairP618 {
  /** Exceedance probability P_i, percent of time; must not exceed the rain probability. */
  percent: number;
  /** Rain attenuation exceeded for that percentage, dB, > 0. */
  attenuationDb: number;
}

/**
 * Least-squares log-normal fit of rain attenuation against probability, P.618-14 section 2.2.1.3.1 steps 2 to 5 (and
 * section 2.2.4.1, steps 2 to 4): ordinary least squares of ln A_i on Q^-1(P_i / Prain) gives sigma (slope) and mu
 * (intercept). Needs at least two pairs with distinct probabilities, each P_i <= Prain.
 */
export function fitLogNormalRainP618(input: {
  rainProbabilityPercent: number;
  pairs: readonly RainAttenuationPairP618[];
}): LogNormalRainP618 {
  const { rainProbabilityPercent: prain, pairs } = input;
  requirePositive('rainProbabilityPercent', prain, '%');
  if (pairs.length < 2) throw new RftkDomainError('at least two [P_i, A_i] pairs are needed');
  const xs: number[] = [];
  const ys: number[] = [];
  for (const pair of pairs) {
    requirePositive('percent', pair.percent, '%');
    requirePositive('attenuationDb', pair.attenuationDb, 'dB');
    if (pair.percent > prain) throw new RftkDomainError(`percent = ${pair.percent} exceeds the rain probability ${prain}`);
    if (pair.percent === prain) throw new RftkDomainError('percent equal to the rain probability gives Q^-1(1), undefined');
    xs.push(inverseQFunction(pair.percent / prain));
    ys.push(Math.log(pair.attenuationDb));
  }
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += ((xs[i] as number) - mx) ** 2;
    sxy += ((xs[i] as number) - mx) * ((ys[i] as number) - my);
  }
  if (!(sxx > 0)) throw new RftkDomainError('the probabilities must not all be equal');
  const sigma = sxy / sxx;
  return { mu: my - sigma * mx, sigma };
}

export interface ConditionalRainScalingP618Input {
  /** Log-normal parameters of the rain attenuation at frequency 1 and frequency 2 (same path). */
  fit1: LogNormalRainP618;
  fit2: LogNormalRainP618;
  frequency1GHz: number;
  frequency2GHz: number;
  /** Instantaneous rain attenuation at frequency 1 that the distribution is conditioned on, dB, > 0. */
  attenuation1Db: number;
}

export interface ConditionalRainDistributionP618 {
  /** Correlation coefficient of the two attenuations, equation 19. */
  xi: number;
  /** Mean of ln A2 given A1 = a1, equation 20. */
  muGiven1: number;
  /** Standard deviation of ln A2 given A1, equation 21. */
  sigmaGiven1: number;
}

/**
 * Conditional log-normal distribution of the rain attenuation at f2 given A1 = a1, P.618-14 section 2.2.1.3.1
 * equations 19 to 21: xi = 0.19 (f2/f1 - 1)^0.57, mu2|1 = (sigma2/sigma1) sqrt(1 - xi^2) ln a1 +
 * (mu2 - sigma2 mu1/sigma1 sqrt(1 - xi^2)), sigma2|1 = sigma2 xi. The printed correlation law is used for f2 > f1
 * (the equation has a real value only for f2 >= f1). Equation 19 gives xi > 1 above a frequency ratio of
 * 1 + (1 / 0.19)^(1 / 0.57) = 19.42233, where sqrt(1 - xi^2) is undefined; that throws RftkDomainError. At f2 = f1, xi = 0 and
 * the conditional distribution is a point mass at exp(mu2|1).
 */
export function conditionalRainDistributionP618(input: ConditionalRainScalingP618Input): ConditionalRainDistributionP618 {
  const { fit1, fit2, frequency1GHz: f1, frequency2GHz: f2, attenuation1Db: a1 } = input;
  requirePositive('frequency1GHz', f1, 'GHz');
  requirePositive('frequency2GHz', f2, 'GHz');
  requirePositive('attenuation1Db', a1, 'dB');
  for (const [name, v] of [
    ['fit1.mu', fit1.mu],
    ['fit2.mu', fit2.mu],
  ] as const) {
    requireFinite(name, v);
  }
  requirePositive('fit1.sigma', fit1.sigma, '');
  requirePositive('fit2.sigma', fit2.sigma, '');
  if (f2 < f1) throw new RftkDomainError(`frequency2GHz = ${f2} must be >= frequency1GHz = ${f1} (equation 19 needs f2 >= f1)`);
  const xi = 0.19 * (f2 / f1 - 1) ** 0.57;
  if (!(xi <= 1)) {
    throw new RftkDomainError(
      `frequency ratio ${f2 / f1} gives the correlation xi = ${xi} > 1 in equation 19; sqrt(1 - xi^2) is undefined above a ratio of 1 + (1 / 0.19)^(1 / 0.57) = 19.42233`,
    );
  }
  const root = Math.sqrt(1 - xi * xi);
  const muGiven1 = (fit2.sigma / fit1.sigma) * root * Math.log(a1) + (fit2.mu - ((fit2.sigma * fit1.mu) / fit1.sigma) * root);
  return { xi, muGiven1, sigmaGiven1: fit2.sigma * xi };
}

/** P(A2 > a2 | A1 = a1) as a fraction, equation 22: Q((ln a2 - mu2|1) / sigma2|1). */
export function conditionalRainExceedanceP618(input: ConditionalRainScalingP618Input & { attenuation2Db: number }): number {
  requirePositive('attenuation2Db', input.attenuation2Db, 'dB');
  const d = conditionalRainDistributionP618(input);
  // xi = 0 (equal frequencies): sigma2|1 = 0 and ln A2 equals mu2|1 with certainty, a point mass. P(A2 > a2) is 1
  // below the atom and 0 at or above it, so no division by sigma2|1 is made.
  if (d.sigmaGiven1 === 0) return Math.log(input.attenuation2Db) < d.muGiven1 ? 1 : 0;
  return qFunction((Math.log(input.attenuation2Db) - d.muGiven1) / d.sigmaGiven1);
}

/** Attenuation a2 at frequency 2 exceeded with conditional probability P (a fraction in (0, 1)), equation 23. */
export function conditionalRainAttenuationP618(input: ConditionalRainScalingP618Input & { probability: number }): number {
  const d = conditionalRainDistributionP618(input);
  // inverseQFunction also refuses a probability outside (0, 1) for the point mass at xi = 0, where every quantile is the atom.
  return Math.exp(d.sigmaGiven1 * inverseQFunction(input.probability) + d.muGiven1);
}

/** Largest separation for which the simplified diversity gain of section 2.2.4.2 is specified, km. */
export const P618_DIVERSITY_GAIN_MAX_SEPARATION_KM = 20;

export interface SiteDiversityGainP618Input {
  /** Separation between the two sites, km, 0 to 20. */
  separationKm: number;
  /** Single-site path rain attenuation, dB, >= 0. */
  attenuationDb: number;
  frequencyGHz: number;
  /** Path elevation angle, degrees, 0 to 90. */
  elevationDeg: number;
  /** Angle between the azimuth of the path and the baseline between the sites, degrees, 0 to 90. */
  baselineAngleDeg: number;
}

export interface SiteDiversityGainP618Result {
  /** Net diversity gain, dB (equation 41). */
  gainDb: number;
  a: number;
  b: number;
  /** Spatial-separation gain, equation 37. */
  gd: number;
  /** Frequency factor, equation 38. */
  gf: number;
  /** Elevation factor, equation 39. */
  gTheta: number;
  /** Baseline factor, equation 40. */
  gPsi: number;
}

/**
 * Diversity gain of a balanced pair of sites, P.618-14 section 2.2.4.2 equations 37 to 41:
 * Gd = a (1 - exp(-b d)), a = 0.78 A - 1.94 (1 - exp(-0.11 A)), b = 0.59 (1 - exp(-0.1 A)); Gf = exp(-0.025 f);
 * Gtheta = 1 + 0.006 theta; Gpsi = 1 + 0.002 psi; G = Gd Gf Gtheta Gpsi. For separations up to 20 km.
 */
export function siteDiversityGainP618(input: SiteDiversityGainP618Input): SiteDiversityGainP618Result {
  const { separationKm: d, attenuationDb: att, frequencyGHz: f, elevationDeg: theta, baselineAngleDeg: psi } = input;
  requireRange('separationKm', d, 0, P618_DIVERSITY_GAIN_MAX_SEPARATION_KM, 'km');
  requireFinite('attenuationDb', att);
  if (att < 0) throw new RftkDomainError(`attenuationDb = ${att} dB must be >= 0`);
  requirePositive('frequencyGHz', f, 'GHz');
  requireRange('elevationDeg', theta, 0, 90, 'deg');
  requireRange('baselineAngleDeg', psi, 0, 90, 'deg');
  const a = 0.78 * att - 1.94 * (1 - Math.exp(-0.11 * att));
  const b = 0.59 * (1 - Math.exp(-0.1 * att));
  const gd = a * (1 - Math.exp(-b * d));
  const gf = Math.exp(-0.025 * f);
  const gTheta = 1 + 0.006 * theta;
  const gPsi = 1 + 0.002 * psi;
  return { gainDb: gd * gf * gTheta * gPsi, a, b, gd, gf, gTheta, gPsi };
}

export interface SiteDiversityJointProbabilityP618Input {
  /** Separation between the two sites, km, >= 0. */
  separationKm: number;
  /** Probability of rain at each site, percent of time, in (0, 100). */
  rainProbability1Percent: number;
  rainProbability2Percent: number;
  /** Log-normal fits (equation 34) of the single-site rain attenuation at each site. */
  fit1: LogNormalRainP618;
  fit2: LogNormalRainP618;
  /** Attenuation thresholds a1 and a2, dB, > 0. */
  threshold1Db: number;
  threshold2Db: number;
}

export interface SiteDiversityJointProbabilityP618Result {
  /** Joint probability that both attenuation thresholds are exceeded, percent of time (equation 27). */
  jointPercent: number;
  /** Joint probability of rain at both sites, a fraction (equation 28). */
  pr: number;
  /** Conditional joint probability of exceeding both thresholds given rain at both, a fraction (equation 30). */
  pa: number;
  rhoR: number;
  rhoA: number;
  r1: number;
  r2: number;
}

/**
 * Outage probability of a site-diversity pair, P.618-14 section 2.2.4.1 equations 27 to 33:
 * Pr(A1 >= a1, A2 >= a2) = 100 Pr Pa percent, Pr and Pa upper-orthant bivariate normal probabilities with
 * correlations rho_r = 0.7 exp(-d/60) + 0.3 exp(-(d/700)^2) (29) and rho_a = 0.94 exp(-d/30) + 0.06 exp(-(d/500)^2) (31),
 * thresholds R_k = Q^-1(Prain_k / 100) (33) and (ln a_k - m_k) / sigma_k (30). The same log-normal fit may be used for both
 * sites. Applies to balanced and unbalanced systems at any separation.
 */
export function siteDiversityJointProbabilityP618(input: SiteDiversityJointProbabilityP618Input): SiteDiversityJointProbabilityP618Result {
  const { separationKm: d, fit1, fit2 } = input;
  requireRange('separationKm', d, 0, Number.MAX_VALUE, 'km');
  for (const [name, v] of [
    ['rainProbability1Percent', input.rainProbability1Percent],
    ['rainProbability2Percent', input.rainProbability2Percent],
  ] as const) {
    requireFinite(name, v);
    if (!(v > 0 && v < 100)) throw new RftkDomainError(`${name} = ${v} % must be in (0, 100)`);
  }
  requirePositive('fit1.sigma', fit1.sigma, '');
  requirePositive('fit2.sigma', fit2.sigma, '');
  requireFinite('fit1.mu', fit1.mu);
  requireFinite('fit2.mu', fit2.mu);
  requirePositive('threshold1Db', input.threshold1Db, 'dB');
  requirePositive('threshold2Db', input.threshold2Db, 'dB');
  const rhoR = 0.7 * Math.exp(-d / 60) + 0.3 * Math.exp(-((d / 700) ** 2));
  const rhoA = 0.94 * Math.exp(-d / 30) + 0.06 * Math.exp(-((d / 500) ** 2));
  const r1 = inverseQFunction(input.rainProbability1Percent / 100);
  const r2 = inverseQFunction(input.rainProbability2Percent / 100);
  const pr = bivariateNormalUpperTail(r1, r2, rhoR);
  const pa = bivariateNormalUpperTail(
    (Math.log(input.threshold1Db) - fit1.mu) / fit1.sigma,
    (Math.log(input.threshold2Db) - fit2.mu) / fit2.sigma,
    rhoA,
  );
  return { jointPercent: 100 * pr * pa, pr, pa, rhoR, rhoA, r1, r2 };
}

export interface NonGsoElevationIncrementP618 {
  /** Percentage of the time that the satellite is visible in this elevation increment (step c), percent. */
  visiblePercent: number;
  /** Percentage of time the impairment level is exceeded at this elevation (step d), percent. */
  exceedancePercent: number;
}

/**
 * Total percentage of time a propagation impairment level is exceeded on a non-geostationary path, P.618-14 section 8
 * steps e and f: the sum over elevation increments of visiblePercent x exceedancePercent / 100. The increments and their
 * visibility statistics are the caller's (the Recommendation leaves the increment width to the user, e.g. 5 degrees).
 */
export function nonGeostationaryExceedancePercentP618(increments: readonly NonGsoElevationIncrementP618[]): number {
  if (increments.length === 0) throw new RftkDomainError('at least one elevation increment is needed');
  let total = 0;
  for (const inc of increments) {
    requireRange('visiblePercent', inc.visiblePercent, 0, 100, '%');
    requireRange('exceedancePercent', inc.exceedancePercent, 0, 100, '%');
    total += (inc.visiblePercent * inc.exceedancePercent) / 100;
  }
  return total;
}
