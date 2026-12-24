/**
 * Mean radiating temperature of the atmosphere from ITU-R P.372-18 section 3.1.1 and 3.1.2, equations 11 and 13:
 * T_mr = a_t(f) + b_t(f) T_s + c_t(f) P_s + d_t(f) rho_ws for no rain, and 275 K for rain. The coefficients are the
 * data file Tmr_approx.txt of the Recommendation (an integral part of it), linearly interpolated in frequency. rftk does
 * not ship that file: for clear weather the caller supplies it as `table` (see `parseP372TmrTable`).
 *
 * The brightness temperature of equations 10 and 12 has the same form as `skyNoiseTemperatureK` in
 * `link/noise.ts`, which takes the background temperature (the printed 2.73 K) as an argument.
 * Equation 70 of P.618-14 (`meanRadiatingTemperatureK`) is a frequency-independent alternative.
 */
import { RftkDomainError, requirePositive, requireRange } from '../core/validate';
import { interpolateFrequencyTable } from '../propagation/frequency-table';
import { P372_TMR_TABLE_SPEC, type P372TmrTable, validateP372TmrTable } from './p372-18-tmr-table';

/** Rain value of equations 11 and 13, K. */
export const P372_TMR_RAIN_K = 275;

/** Weather state: `rain` selects the fixed 275 K of the Recommendation, `clear` the regression. */
export type P372TmrWeather = 'clear' | 'rain';

export interface MeanRadiatingTemperatureP372Base {
  /** Frequency, GHz: 1 to 200 for no rain, 1 to 55 for rain. */
  frequencyGHz: number;
  /** Surface temperature T_s, K (instantaneous for eq. 11, mean for eq. 13). */
  surfaceTemperatureK: number;
  /** Total (barometric) surface pressure P_s, hPa. */
  surfacePressureHPa: number;
  /** Surface water vapour density rho_ws, g/m^3, at least 0. */
  surfaceWaterVapourGm3: number;
}

/**
 * Input of {@link meanRadiatingTemperatureP372}. Clear weather needs the Tmr_approx.txt `table`; rain (a fixed 275 K)
 * does not read it.
 */
export type MeanRadiatingTemperatureP372Input =
  | (MeanRadiatingTemperatureP372Base & {
      weather: 'clear';
      /** Parsed Tmr_approx.txt (`parseP372TmrTable`, or `readP372TmrTable` from `@thkruz/rftk/itu-tables-node`). Required. */
      table: P372TmrTable;
    })
  | (MeanRadiatingTemperatureP372Base & { weather: 'rain'; table?: P372TmrTable });

/**
 * P.372-18 equations 11 and 13: mean radiating temperature T_mr, K. The coefficients a_t, b_t, c_t, d_t are interpolated
 * linearly between the rows of the supplied Tmr_approx.txt table (the Recommendation's instruction; the published
 * file has 0.5 GHz rows). A missing or malformed table for clear weather throws. Rain gives 275 K and requires
 * f of 1 to 55 GHz. The result is not clamped: the regression can leave the physical range for surface values far from
 * the climates it was fitted to.
 */
export function meanRadiatingTemperatureP372(input: MeanRadiatingTemperatureP372Input): number {
  const { frequencyGHz: f, surfaceTemperatureK: ts, surfacePressureHPa: ps, surfaceWaterVapourGm3: rho, weather } = input;
  const supplied: unknown = input.table;
  if (weather !== 'clear' && weather !== 'rain') throw new RftkDomainError(`weather ${String(weather)} must be 'clear' or 'rain'`);
  requireRange('frequencyGHz', f, 1, weather === 'rain' ? 55 : 200, 'GHz');
  if (weather === 'rain') return P372_TMR_RAIN_K;
  requirePositive('surfaceTemperatureK', ts, 'K');
  requirePositive('surfacePressureHPa', ps, 'hPa');
  requireRange('surfaceWaterVapourGm3', rho, 0, Number.POSITIVE_INFINITY, 'g/m3');
  const [a, b, c, d] = interpolateFrequencyTable(validateP372TmrTable(supplied), f, P372_TMR_TABLE_SPEC) as [
    number,
    number,
    number,
    number,
  ];
  return a + b * ts + c * ps + d * rho;
}
