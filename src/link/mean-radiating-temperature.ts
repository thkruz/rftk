/**
 * Mean radiating temperature of the atmosphere from ITU-R P.372-18 section 3.1.1 and 3.1.2, equations 11 and 13:
 * T_mr = a_t(f) + b_t(f) T_s + c_t(f) P_s + d_t(f) rho_ws for no rain, and 275 K for rain. The coefficients are the
 * data file Tmr_approx.txt of the Recommendation (an integral part of it), linearly interpolated in frequency.
 *
 * The brightness temperature of equations 10 and 12 has the same form as `skyNoiseTemperatureK` in
 * `link/noise.ts`, which takes the background temperature (the printed 2.73 K) as an argument.
 * Equation 70 of P.618-14 (`meanRadiatingTemperatureK`) is a frequency-independent alternative.
 */
import { RftkDomainError, requirePositive, requireRange } from '../core/validate';
import { P372_TMR_COEFFICIENTS } from './p372-18-tmr-table';

/** Rain value of equations 11 and 13, K. */
export const P372_TMR_RAIN_K = 275;

/** Weather state: `rain` selects the fixed 275 K of the Recommendation, `clear` the regression. */
export type P372TmrWeather = 'clear' | 'rain';

export interface MeanRadiatingTemperatureP372Input {
  /** Frequency, GHz: 1 to 200 for no rain, 1 to 55 for rain. */
  frequencyGHz: number;
  /** Surface temperature T_s, K (instantaneous for eq. 11, mean for eq. 13). */
  surfaceTemperatureK: number;
  /** Total (barometric) surface pressure P_s, hPa. */
  surfacePressureHPa: number;
  /** Surface water vapour density rho_ws, g/m^3, at least 0. */
  surfaceWaterVapourGm3: number;
  weather: P372TmrWeather;
}

/**
 * P.372-18 equations 11 and 13: mean radiating temperature T_mr, K. The coefficients a_t, b_t, c_t, d_t are interpolated
 * linearly between the 0.5 GHz rows of Tmr_approx.txt (the Recommendation's instruction). Rain gives 275 K and requires
 * f of 1 to 55 GHz. The result is not clamped: the regression can leave the physical range for surface values far from
 * the climates it was fitted to.
 */
export function meanRadiatingTemperatureP372(input: MeanRadiatingTemperatureP372Input): number {
  const { frequencyGHz: f, surfaceTemperatureK: ts, surfacePressureHPa: ps, surfaceWaterVapourGm3: rho, weather } = input;
  if (weather !== 'clear' && weather !== 'rain') throw new RftkDomainError(`weather ${String(weather)} must be 'clear' or 'rain'`);
  requireRange('frequencyGHz', f, 1, weather === 'rain' ? 55 : 200, 'GHz');
  if (weather === 'rain') return P372_TMR_RAIN_K;
  requirePositive('surfaceTemperatureK', ts, 'K');
  requirePositive('surfacePressureHPa', ps, 'hPa');
  requireRange('surfaceWaterVapourGm3', rho, 0, Number.POSITIVE_INFINITY, 'g/m3');
  const last = P372_TMR_COEFFICIENTS.length - 1;
  const index = Math.min(Math.floor((f - 1) / 0.5), last - 1);
  const lo = P372_TMR_COEFFICIENTS[index] as readonly number[];
  const hi = P372_TMR_COEFFICIENTS[index + 1] as readonly number[];
  const w = (f - (lo[0] as number)) / ((hi[0] as number) - (lo[0] as number));
  const coefficient = (column: number): number => (lo[column] as number) + w * ((hi[column] as number) - (lo[column] as number));
  return coefficient(1) + coefficient(2) * ts + coefficient(3) * ps + coefficient(4) * rho;
}
