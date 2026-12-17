/**
 * Non-geostationary path statistics of Recommendation ITU-R P.618-14, section 8 (steps a to f) and its satellite path
 * diversity approximation, for a caller-supplied elevation record.
 *
 * Orbit propagation stays outside rftk: the caller supplies the elevation of every visible satellite at each time step
 * together with a time weight (equal weights for a uniform time grid, or the length of each step), for one satellite or
 * for a constellation. The function bins the record into elevation increments (steps a to c), optionally using the
 * highest-elevation satellite of each time step (the Recommendation's approximation for satellite path diversity), and
 * the exceedance statistics reuse `nonGeostationaryExceedancePercentP618` (steps e and f) and `rainExceedanceP618`
 * (step d for rain) without duplicating them.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { type RainExceedanceP618Input, rainExceedanceP618 } from './availability';
import { type NonGsoElevationIncrementP618, nonGeostationaryExceedancePercentP618 } from './rain-scaling-diversity';

export interface NonGsoTimeStepP618 {
  /** Time weight of this step (a duration, or 1 on a uniform grid), > 0. */
  weight: number;
  /** Elevation angles, degrees, of the satellites visible from the station at this step. Empty when none is visible. */
  elevationsDeg: readonly number[];
}

export interface NonGsoVisibilityInputP618 {
  steps: readonly NonGsoTimeStepP618[];
  /** Minimum operating elevation, degrees (step a). Satellites below it are not usable. */
  minElevationDeg: number;
  /** Maximum operating elevation, degrees (step a), at most 90. Satellites above it are not usable. */
  maxElevationDeg: number;
  /** Increment width, degrees (step b), e.g. 5. The last increment is shortened to end at maxElevationDeg. */
  incrementDeg: number;
  /**
   * 'highest': at each time step use the satellite with the highest elevation among the usable ones (the P.618-14
   * approximation for satellite path diversity). 'single': the record holds one satellite; more than one elevation in a
   * step is rejected.
   */
  selection: 'highest' | 'single';
}

export interface NonGsoElevationBinP618 {
  lowerDeg: number;
  upperDeg: number;
  /** Mid-point of the increment, degrees (the elevation at which the SG3 validation sheet evaluates step d). */
  centerDeg: number;
  /** Percentage of the whole time (all weights, including steps without a usable satellite) spent in this increment (step c). */
  visiblePercent: number;
}

export interface NonGsoVisibilityP618 {
  increments: NonGsoElevationBinP618[];
  /** Percentage of the whole time with no usable satellite, percent. */
  unservedPercent: number;
}

const MAX_BINS = 1e6;

/**
 * Steps a to c of P.618-14 section 8: percentage of time the satellite in use is visible in each elevation increment.
 * Increments are [lower, upper) except the last, which includes maxElevationDeg. An elevation exactly on a boundary
 * belongs to the increment above it. The satellite in use at a step is the highest usable one.
 */
export function nonGsoVisibilityStatisticsP618(input: NonGsoVisibilityInputP618): NonGsoVisibilityP618 {
  const { steps, minElevationDeg: lo, maxElevationDeg: hi, incrementDeg: inc, selection } = input;
  requireFinite('minElevationDeg', lo);
  requireFinite('maxElevationDeg', hi);
  requirePositive('incrementDeg', inc, 'deg');
  if (!(lo >= 0 && hi <= 90 && lo < hi)) {
    throw new RftkDomainError(`elevation range [${lo}, ${hi}] deg must satisfy 0 <= min < max <= 90`);
  }
  if (steps.length === 0) throw new RftkDomainError('at least one time step is needed');
  // Bin count: the smallest n with lo + n*inc >= hi in the same arithmetic that generates the edges, so the last
  // bin is never empty and a positive span always has at least one bin.
  const estimate = (hi - lo) / inc;
  if (!(estimate <= MAX_BINS)) {
    throw new RftkDomainError(`elevation range / increment gives more than ${MAX_BINS} increments`);
  }
  const lowerEdge = (k: number) => lo + k * inc;
  let count = Math.max(1, Math.ceil(estimate));
  while (count > 1 && lowerEdge(count - 1) >= hi) count--;
  while (lowerEdge(count) < hi) count++;
  const weights = new Array<number>(count).fill(0);
  let maxWeight = 0;
  for (const step of steps) {
    requirePositive('weight', step.weight, '');
    if (step.weight > maxWeight) maxWeight = step.weight;
  }
  // Weights are rescaled by an exact power of two (no rounding) so that neither the total nor 100 x weight can overflow.
  const halfShift = 2 ** -Math.trunc(Math.floor(Math.log2(maxWeight)) / 2);
  const rescale = (w: number) => w * halfShift * halfShift;
  let total = 0;
  let unserved = 0;
  for (const step of steps) {
    const w = rescale(step.weight);
    total += w;
    if (selection === 'single' && step.elevationsDeg.length > 1) {
      throw new RftkDomainError('selection "single" allows at most one elevation per time step');
    }
    let best = Number.NEGATIVE_INFINITY;
    for (const e of step.elevationsDeg) {
      requireFinite('elevationDeg', e);
      if (e >= lo && e <= hi && e > best) best = e;
    }
    if (best === Number.NEGATIVE_INFINITY) {
      unserved += w;
      continue;
    }
    // Estimate the index, then settle it against the stored lower edges so that an elevation equal to an edge is in
    // the bin above it and the adjacent smaller double is in the bin below.
    let k = Math.min(Math.max(Math.floor((best - lo) / inc), 0), count - 1);
    while (k + 1 < count && best >= lowerEdge(k + 1)) k++;
    while (k > 0 && best < lowerEdge(k)) k--;
    weights[k] = (weights[k] ?? 0) + w;
  }
  const increments = weights.map((w, k) => {
    const lowerDeg = lowerEdge(k);
    const upperDeg = Math.min(lowerEdge(k + 1), hi);
    return { lowerDeg, upperDeg, centerDeg: 0.5 * (lowerDeg + upperDeg), visiblePercent: (100 * w) / total };
  });
  return { increments, unservedPercent: (100 * unserved) / total };
}

/**
 * Steps d to f of P.618-14 section 8 for any impairment: `exceedancePercentAt` returns the percentage of time the
 * impairment level is exceeded at the given increment (step d); the result is the sum of visiblePercent x exceedance / 100
 * (steps e and f, `nonGeostationaryExceedancePercentP618`).
 */
export function nonGsoExceedancePercentP618(
  visibility: NonGsoVisibilityP618,
  exceedancePercentAt: (increment: NonGsoElevationBinP618) => number,
): number {
  const incs: NonGsoElevationIncrementP618[] = visibility.increments.map((b) => ({
    visiblePercent: b.visiblePercent,
    exceedancePercent: exceedancePercentAt(b),
  }));
  return nonGeostationaryExceedancePercentP618(incs);
}

/**
 * Rain version of step d: the exceedance of a fade margin at each increment mid-point is `rainExceedanceP618` (so the
 * 0.001 to 5 % range and its refusals apply to every increment with visibility). Increments with no visibility are
 * skipped. The path parameters (frequency, latitude, rain rate, ...) are those of `rainExceedanceP618` without the
 * elevation, which comes from the increment.
 */
export function nonGsoRainExceedancePercentP618(
  visibility: NonGsoVisibilityP618,
  path: Omit<RainExceedanceP618Input, 'elevationDeg'>,
): number {
  return nonGsoExceedancePercentP618(visibility, (b) =>
    b.visiblePercent === 0 ? 0 : rainExceedanceP618({ ...path, elevationDeg: b.centerDeg }).outagePercent,
  );
}
