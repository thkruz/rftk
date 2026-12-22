/**
 * Cloud attenuation: ITU-R P.840-9 Annex 1 (double-Debye liquid water permittivity, mass absorption coefficient
 * K_L, attenuation from the integrated reduced cloud liquid water content, and the log-normal statistic).
 *
 * The digital maps of L_red(p) and of the log-normal parameters m_L, sigma_L, P_L are separate ITU data files
 * (P.840-9 Annex 1 section 4). They are caller inputs here; no map lookup is implemented.
 */
import { DEG_TO_RAD } from '../core/constants';
import { requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';
import { qFunction } from '../modem/error-rate';

/** P.840-9 Annex 1 frequency range of the cloud attenuation method, GHz. */
const P840_FREQUENCY_RANGE_GHZ = [1, 200] as const;
/** P.840-9 Annex 1 elevation range of the slant-path equations (eq. 11 and 13), degrees. */
const P840_ELEVATION_RANGE_DEG = [5, 90] as const;
/** Cloud liquid water temperature of the K_L model, K (P.840-9 eq. 12: Kl is evaluated at 273.75 K). */
const P840_CLOUD_TEMPERATURE_K = 273.75;

export interface CloudPermittivityP840 {
  /** Real part of the relative permittivity of liquid water. */
  readonly realPart: number;
  /** Imaginary part (loss) of the relative permittivity of liquid water. */
  readonly imaginaryPart: number;
  /** eta = (2 + epsilon') / epsilon''. */
  readonly eta: number;
}

/** Double-Debye relative permittivity of liquid water, P.840-9 eq. (2)-(10). Valid 1-1000 GHz as published. */
export function cloudWaterPermittivityP840(frequencyGHz: number, temperatureK: number = P840_CLOUD_TEMPERATURE_K): CloudPermittivityP840 {
  requirePositive('frequencyGHz', frequencyGHz, 'GHz');
  requirePositive('temperatureK', temperatureK, 'K');
  const th = 300 / temperatureK;
  const e0 = 77.66 + 103.3 * (th - 1);
  const e1 = 0.0671 * e0;
  const e2 = 3.52;
  const fp = 20.2 - 146 * (th - 1) + 316 * (th - 1) ** 2;
  const fs = 39.8 * fp;
  const f = frequencyGHz;
  const imaginaryPart = (f * (e0 - e1)) / (fp * (1 + (f / fp) ** 2)) + (f * (e1 - e2)) / (fs * (1 + (f / fs) ** 2));
  const realPart = (e0 - e1) / (1 + (f / fp) ** 2) + (e1 - e2) / (1 + (f / fs) ** 2) + e2;
  return { realPart, imaginaryPart, eta: (2 + realPart) / imaginaryPart };
}

/** Specific attenuation coefficient K_l of cloud liquid water, (dB/km)/(g/m3), P.840-9 eq. (1) and (10). */
function cloudSpecificAttenuationCoefficientP840(frequencyGHz: number, temperatureK: number = P840_CLOUD_TEMPERATURE_K): number {
  const { imaginaryPart, eta } = cloudWaterPermittivityP840(frequencyGHz, temperatureK);
  return (0.819 * frequencyGHz) / (imaginaryPart * (1 + eta * eta));
}

// P.840-9 eq. (12) Gaussian terms [a, b, c]: a * exp(-(f - b)^2 / c).
const KL_TERMS = [
  [0.1522, -23.9589, 3.2991e3],
  [11.51, 219.2096, 2.7595e6],
] as const;
const KL_OFFSET = -10.4912;

/** Cloud liquid water mass absorption coefficient K_L, (dB/km)/(g/m3) per kg/m2, P.840-9 eq. (12). Range 1-200 GHz. */
export function cloudMassAbsorptionKLP840(frequencyGHz: number): number {
  requireRange('frequencyGHz', frequencyGHz, P840_FREQUENCY_RANGE_GHZ[0], P840_FREQUENCY_RANGE_GHZ[1], 'GHz');
  let shape = KL_OFFSET;
  for (const [a, b, c] of KL_TERMS) shape += a * Math.exp(-((frequencyGHz - b) ** 2) / c);
  return cloudSpecificAttenuationCoefficientP840(frequencyGHz) * shape;
}

export interface CloudAttenuationParamsP840 {
  readonly frequencyGHz: number;
  readonly elevationDeg: number;
  /** Integrated reduced cloud liquid water content L_red(p) at the site for the probability of interest, kg/m2. */
  readonly reducedLiquidWaterKgM2: number;
}

/** Slant-path cloud attenuation exceeded for the probability of L_red: A = L_red K_L / sin(theta), P.840-9 eq. (11)/(13). */
export function cloudAttenuationP840(params: CloudAttenuationParamsP840): number {
  requireRange('elevationDeg', params.elevationDeg, P840_ELEVATION_RANGE_DEG[0], P840_ELEVATION_RANGE_DEG[1], 'deg');
  requireNonNegative('reducedLiquidWaterKgM2', params.reducedLiquidWaterKgM2, 'kg/m2');
  return (params.reducedLiquidWaterKgM2 * cloudMassAbsorptionKLP840(params.frequencyGHz)) / Math.sin(params.elevationDeg * DEG_TO_RAD);
}

/** Inverse of the Gaussian tail function: x with Q(x) = q, 0 < q < 1. Abramowitz and Stegun 26.2.23 start, then Newton on qFunction. */
function inverseQ(q: number): number {
  const t = Math.sqrt(-2 * Math.log(Math.min(q, 1 - q)));
  let x = t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t ** 3);
  if (q > 0.5) x = -x;
  for (let i = 0; i < 50; i++) {
    const err = qFunction(x) - q;
    const step = err / (-Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI));
    x -= step;
    if (Math.abs(step) < 1e-15 * Math.max(1, Math.abs(x))) break;
  }
  return x;
}

export interface CloudLogNormalParamsP840 {
  readonly frequencyGHz: number;
  readonly elevationDeg: number;
  /** Exceedance probability, percent (0, 100). */
  readonly percent: number;
  /** Log-normal parameters at the site from the P.840-9 maps: mean and standard deviation of ln L, and the cloud probability P_L (percent). */
  readonly mL: number;
  readonly sigmaL: number;
  readonly pLPercent: number;
}

/** Log-normal cloud attenuation, P.840-9 eq. (15): zero when p >= P_L. */
export function cloudAttenuationLogNormalP840(params: CloudLogNormalParamsP840): number {
  requireRange('elevationDeg', params.elevationDeg, P840_ELEVATION_RANGE_DEG[0], P840_ELEVATION_RANGE_DEG[1], 'deg');
  requireFinite('mL', params.mL);
  requireNonNegative('sigmaL', params.sigmaL, '1');
  requirePositive('pLPercent', params.pLPercent, '%');
  requireRange('percent', params.percent, 0, 100, '%');
  requirePositive('percent', params.percent, '%');
  if (params.percent >= params.pLPercent) return 0;
  const lred = Math.exp(params.mL + params.sigmaL * inverseQ(params.percent / params.pLPercent));
  return cloudAttenuationP840({ frequencyGHz: params.frequencyGHz, elevationDeg: params.elevationDeg, reducedLiquidWaterKgM2: lred });
}
