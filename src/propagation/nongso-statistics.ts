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
  const count = Math.ceil((hi - lo) / inc - 1e-12);
  const weights = new Array<number>(count).fill(0);
  let total = 0;
  let unserved = 0;
  for (const step of steps) {
    requirePositive('weight', step.weight, '');
    total += step.weight;
    if (selection === 'single' && step.elevationsDeg.length > 1) {
      throw new RftkDomainError('selection "single" allows at most one elevation per time step');
    }
    let best = Number.NEGATIVE_INFINITY;
    for (const e of step.elevationsDeg) {
      requireFinite('elevationDeg', e);
      if (e >= lo && e <= hi && e > best) best = e;
    }
    if (best === Number.NEGATIVE_INFINITY) {
      unserved += step.weight;
      continue;
    }
    const k = Math.min(Math.floor((best - lo) / inc), count - 1);
    weights[k] = (weights[k] ?? 0) + step.weight;
  }
  const increments = weights.map((w, k) => {
    const lowerDeg = lo + k * inc;
    const upperDeg = Math.min(lo + (k + 1) * inc, hi);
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
