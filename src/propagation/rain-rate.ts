/**
 * Rainfall rate exceeded for p% of an average year from monthly statistics: ITU-R P.837-8 Annex 1 (the same
 * equations are in P.837-7 Annex 1).
 *
 * Inputs are the twelve monthly mean total rainfall amounts MT and the twelve monthly mean surface temperatures
 * at the site. They come from the P.837 and P.1510 digital maps. {@link monthlyRainfallMapValueP837} and
 * {@link rainRate001MapValueP837} read the P.837-8 maps from a caller-supplied grid, and
 * {@link surfaceTemperatureMapValueP1510} reads the P.1510-1 monthly temperature maps likewise.
 */
import { requireFinite, requireNonNegative, requireRange } from '../core/validate';
import { qFunction } from '../modem/error-rate';
import { gridValueBilinearP1144, type ItuMapGrid } from './itu-maps';

/** Days in each month, P.837-8 Annex 1 (February 28.25). */
const P837_DAYS_PER_MONTH = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

const DAYS_PER_YEAR = 365.25;
const P0_CAP_PERCENT = 70;
const LOG_NORMAL_MU = -0.7938;
const LOG_NORMAL_SIGMA = 1.26;

export interface RainRateMonthlyParamsP837 {
  /** Monthly mean total rainfall amount MT, mm, January to December. */
  readonly monthlyRainfallMm: readonly number[];
  /** Monthly mean surface temperature, degrees Celsius, January to December. */
  readonly monthlyTemperatureC: readonly number[];
}

export interface RainRateMonthlyModelP837 {
  /** Probability of rain per month, percent, after the 70 % cap. */
  readonly p0Percent: readonly number[];
  /** Rain-rate scale r per month, mm/h, after the cap adjustment. */
  readonly rMmPerH: readonly number[];
  /** Annual probability of rain, percent. */
  readonly p0AnnualPercent: number;
  /** Probability, percent, that the rain rate exceeds rainRateMmPerH over an average year. */
  readonly exceedanceAnnualPercent: (rainRateMmPerH: number) => number;
  /** Probability, percent, per month, that the rain rate exceeds rainRateMmPerH. */
  readonly exceedanceMonthlyPercent: (month: number, rainRateMmPerH: number) => number;
}

/** P.837-8 Annex 1 steps 1 to 4: monthly probability of rain and rain-rate scale, and the annual probability of rain. */
export function rainRateMonthlyModelP837(params: RainRateMonthlyParamsP837): RainRateMonthlyModelP837 {
  if (params.monthlyRainfallMm.length !== 12 || params.monthlyTemperatureC.length !== 12) {
    throw new RangeError('P.837 needs exactly 12 monthly rainfall amounts and 12 monthly temperatures');
  }
  const p0: number[] = [];
  const r: number[] = [];
  for (let i = 0; i < 12; i++) {
    const mt = params.monthlyRainfallMm[i]!;
    const t = params.monthlyTemperatureC[i]!;
    requireNonNegative('monthlyRainfallMm', mt, 'mm');
    requireFinite('monthlyTemperatureC', t);
    const n = P837_DAYS_PER_MONTH[i]!;
    let ri = t >= 0 ? 0.5874 * Math.exp(0.0883 * t) : 0.5874;
    let pi = (100 * mt) / (24 * n * ri);
    if (pi > P0_CAP_PERCENT) {
      pi = P0_CAP_PERCENT;
      ri = (100 * mt) / (P0_CAP_PERCENT * 24 * n);
    }
    p0.push(pi);
    r.push(ri);
  }
  const monthly = (month: number, rate: number): number => {
    if (!(rate > 0)) return p0[month]!;
    const x = (Math.log(rate) - LOG_NORMAL_MU - Math.log(r[month]!)) / LOG_NORMAL_SIGMA;
    return p0[month]! * qFunction(x);
  };
  const annual = (rate: number): number => {
    let s = 0;
    for (let i = 0; i < 12; i++) s += P837_DAYS_PER_MONTH[i]! * monthly(i, rate);
    return s / DAYS_PER_YEAR;
  };
  return {
    p0Percent: p0,
    rMmPerH: r,
    p0AnnualPercent: annual(0),
    exceedanceAnnualPercent: annual,
    exceedanceMonthlyPercent: monthly,
  };
}

/**
 * Rainfall rate R_p, mm/h, exceeded for p% of an average year, P.837-8 Annex 1 steps 5 to 8. Zero when p is not
 * below the annual probability of rain. The root of P(R > R_p) = p is found by bisection on ln R to the
 * double-precision limit; the ITU-published values stop at a relative error of 1e-5 in P.
 */
export function rainRateExceededP837(params: RainRateMonthlyParamsP837 & { readonly percent: number }): number {
  requireRange('percent', params.percent, 0, 100, '%');
  if (!(params.percent > 0)) throw new RangeError('percent must be above 0');
  const model = rainRateMonthlyModelP837(params);
  if (params.percent > model.p0AnnualPercent) return 0;
  let lo = Math.log(1e-6);
  let hi = Math.log(1e4);
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    if (model.exceedanceAnnualPercent(Math.exp(mid)) > params.percent) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-15) break;
  }
  return Math.exp(0.5 * (lo + hi));
}

/**
 * Monthly mean total rainfall MT_ii (mm) at a location: bilinear interpolation of the four surrounding points of the
 * P.837-8 map MT_MonthII.TXT (Annex 1 step 3, citing P.1144 Annex 1). Call once per month with that month's grid.
 *
 * @param grid one MT_MonthII.TXT map (layout `P837_MT_MAP_SPEC` in `@thkruz/rftk/itu-maps-node`)
 */
export function monthlyRainfallMapValueP837(grid: ItuMapGrid, latDeg: number, lonDeg: number): number {
  return gridValueBilinearP1144(grid, latDeg, lonDeg);
}

/**
 * Rainfall rate exceeded for 0.01 % of an average year R_0.01 (mm/h) at a location from the precomputed P.837-8 map
 * R001.TXT, by bilinear interpolation (Annex 1 note 1, citing P.1144 Annex 1). The note states this map reproduces the
 * full prediction method to within 0.3 mm/h over more than 99.9 % of the Earth and 1 mm/h over more than 99.99 %.
 *
 * @param grid the R001.TXT map (layout `P837_R001_MAP_SPEC` in `@thkruz/rftk/itu-maps-node`)
 */
export function rainRate001MapValueP837(grid: ItuMapGrid, latDeg: number, lonDeg: number): number {
  return gridValueBilinearP1144(grid, latDeg, lonDeg);
}
