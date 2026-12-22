/**
 * Rain attenuation: ITU-R P.838-3 specific attenuation and ITU-R P.618-14 section 2.2.1.1 annual statistics.
 *
 * Implementation lineage: extracted unchanged in arithmetic from SignalRange 60ea4730
 * (src/simulation/rain-loss.ts), cross-checked against ITU-Rpy (MIT) and validated against ITU-R SG3
 * validation workbook rev 8.3.0 sheets "P.838-3 Sp.Att" and "P.618-14 A_Rain" (see docs/models/rain.md).
 * Coefficients: P.838-3 Tables 1-4 (k_H, k_V, alpha_H, alpha_V).
 */
import { DEG_TO_RAD } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requireRange } from '../core/validate';

function curve(logF: number, slope: number, intercept: number, terms: readonly (readonly number[])[]): number {
  let value = slope * logF + intercept;
  for (const [amplitude, centre, width] of terms as readonly [number, number, number][]) {
    value += amplitude * Math.exp(-(((logF - centre) / width) ** 2));
  }
  return value;
}

// P.838-3 Table 1 (k_H), Table 2 (k_V), Table 3 (alpha_H), Table 4 (alpha_V): rows [a_j, b_j, c_j];
// the trailing linear terms m and c are passed to `curve` separately.
const KH = [
  [-5.3398, -0.10008, 1.13098],
  [-0.35351, 1.2697, 0.454],
  [-0.23789, 0.86036, 0.15354],
  [-0.94158, 0.64552, 0.16817],
] as const;
const KV = [
  [-3.80595, 0.56934, 0.81061],
  [-3.44965, -0.22911, 0.51059],
  [-0.39902, 0.73042, 0.11899],
  [0.50167, 1.07319, 0.27195],
] as const;
const AH = [
  [-0.14318, 1.82442, -0.55187],
  [0.29591, 0.77564, 0.19822],
  [0.32177, 0.63773, 0.13164],
  [-5.3761, -0.9623, 1.47828],
  [16.1721, -3.2998, 3.4399],
] as const;
const AV = [
  [-0.07771, 2.3384, -0.76284],
  [0.56727, 0.95545, 0.54039],
  [-0.20238, 1.1452, 0.26809],
  [-48.2991, 0.791669, 0.116226],
  [48.5833, 0.791459, 0.116479],
] as const;

/** P.838-3 validity: 1 to 1000 GHz. */
export const P838_FREQUENCY_RANGE_GHZ = [1, 1000] as const;

export interface P838Coefficients {
  kH: number;
  kV: number;
  alphaH: number;
  alphaV: number;
}

/** P.838-3 equations 2 and 3: horizontal and vertical coefficients at `frequencyGHz` (1-1000 GHz). */
export function rainCoefficientsP838(frequencyGHz: number): P838Coefficients {
  requireRange('frequencyGHz', frequencyGHz, ...P838_FREQUENCY_RANGE_GHZ, 'GHz');
  const x = Math.log10(frequencyGHz);
  return {
    kH: 10 ** curve(x, -0.18961, 0.71147, KH),
    kV: 10 ** curve(x, -0.16398, 0.63297, KV),
    alphaH: curve(x, 0.67849, -1.95537, AH),
    alphaV: curve(x, -0.053739, 0.83433, AV),
  };
}

export interface RainPolarizationInput {
  frequencyGHz: number;
  /** Path elevation angle, degrees, 0-90. */
  elevationDeg: number;
  /** Polarization tilt angle relative to horizontal, degrees. 45 for circular polarization. */
  tiltDeg: number;
}

/** P.838-3 equations 4 and 5: k and alpha for an arbitrary linear (or circular, tilt 45) polarization. */
export function rainPolarizationCoefficientsP838(input: RainPolarizationInput): { k: number; alpha: number } & P838Coefficients {
  requireRange('elevationDeg', input.elevationDeg, 0, 90, 'deg');
  requireFinite('tiltDeg', input.tiltDeg);
  const c = rainCoefficientsP838(input.frequencyGHz);
  const projection = Math.cos(input.elevationDeg * DEG_TO_RAD) ** 2 * Math.cos(2 * input.tiltDeg * DEG_TO_RAD);
  const h = c.kH * (1 + projection);
  const v = c.kV * (1 - projection);
  return { ...c, k: (h + v) / 2, alpha: (h * c.alphaH + v * c.alphaV) / (h + v) };
}

export interface SpecificRainInput extends RainPolarizationInput {
  /** Rain rate, mm/h, >= 0. */
  rainRateMmPerH: number;
}

/** P.838-3 equation 1: specific attenuation gamma_R = k R^alpha, dB/km. Zero rain gives exactly 0. */
export function specificRainAttenuationP838(input: SpecificRainInput): number {
  requireNonNegative('rainRateMmPerH', input.rainRateMmPerH, 'mm/h');
  const { k, alpha } = rainPolarizationCoefficientsP838(input);
  if (input.rainRateMmPerH === 0) return 0;
  return k * input.rainRateMmPerH ** alpha;
}

export interface RainAttenuationP618Input {
  frequencyGHz: number;
  /** Elevation angle, degrees, (0, 90]. */
  elevationDeg: number;
  /** Polarization tilt, degrees (45 for circular). */
  tiltDeg: number;
  /** Earth-station latitude, degrees, [-90, 90]. */
  latitudeDeg: number;
  /** Earth-station height above mean sea level, km. */
  stationHeightKm: number;
  /** Mean rain height above mean sea level (P.839), km. */
  rainHeightKm: number;
  /** Point rainfall rate exceeded for 0.01% of an average year, 1-minute integration (P.837), mm/h. */
  rainRate001MmPerH: number;
  /** Percentage of an average year, 0.001 to 5 (percent, not fraction). */
  percent: number;
}

export interface RainAttenuationP618Result {
  /** Predicted attenuation exceeded for `percent` of an average year, dB. */
  attenuationDb: number;
  slantPathKm: number;
  horizontalProjectionKm: number;
  specificAttenuationDbPerKm: number;
  horizontalReduction001: number;
  verticalAdjustment001: number;
  effectivePathKm: number;
  attenuation001Db: number;
  beta: number;
}

/** P.618-14 domain: frequencies up to 55 GHz; the method is stated for 1-55 GHz here. */
export const P618_RAIN_FREQUENCY_RANGE_GHZ = [1, 55] as const;
export const P618_RAIN_PERCENT_RANGE = [0.001, 5] as const;

/** Effective Earth radius for the P.618-14 step 2 low-elevation slant path, km. */
export const P618_RAIN_EFFECTIVE_EARTH_RADIUS_KM = 8500;

/**
 * ITU-R P.618-14 section 2.2.1.1 step 2: slant-path length L_s below the rain height.
 * Flat-earth form h/sin(theta) for theta >= 5 deg; for theta < 5 deg the curved-earth form
 * 2h / (sqrt(sin^2(theta) + 2h/Re) + sin(theta)) with Re = 8500 km. The two forms differ by a
 * step at 5 deg (about 0.53 km for h = 2.5 km); P.618 defines them piecewise and so does this function.
 * `rainHeightAboveStationKm` is h_R - h_s and must be > 0 (P.618 step 1 gives zero attenuation otherwise,
 * handled by the caller). Elevation must be in (0, 90] deg. Throws RftkDomainError outside; never clamps.
 */
export function rainSlantPathLengthKmP618(input: { rainHeightAboveStationKm: number; elevationDeg: number }): number {
  const { rainHeightAboveStationKm: h, elevationDeg } = input;
  requireFinite('rainHeightAboveStationKm', h);
  if (!(h > 0)) throw new RftkDomainError(`rainHeightAboveStationKm = ${h} must be > 0 km`);
  requireFinite('elevationDeg', elevationDeg);
  if (!(elevationDeg > 0 && elevationDeg <= 90)) throw new RftkDomainError(`elevationDeg = ${elevationDeg} must be in (0, 90]`);
  const sin = Math.sin(elevationDeg * DEG_TO_RAD);
  return elevationDeg >= 5 ? h / sin : (2 * h) / (Math.sqrt(sin ** 2 + (2 * h) / P618_RAIN_EFFECTIVE_EARTH_RADIUS_KM) + sin);
}

/**
 * ITU-R P.618-14 section 2.2.1.1, steps 1-10. Returns the attenuation with every intermediate value.
 * Rain height at or below the station, or zero R0.01, gives exactly 0 dB (step 1 and step 4 of the method).
 * Throws RftkDomainError outside the documented domain; never clamps.
 */
export function rainAttenuationP618(input: RainAttenuationP618Input): RainAttenuationP618Result {
  const { frequencyGHz: f, elevationDeg, latitudeDeg, tiltDeg, percent: p } = input;
  requireRange('frequencyGHz', f, ...P618_RAIN_FREQUENCY_RANGE_GHZ, 'GHz');
  requireRange('percent', p, ...P618_RAIN_PERCENT_RANGE, '%');
  requireFinite('elevationDeg', elevationDeg);
  if (!(elevationDeg > 0 && elevationDeg <= 90)) throw new RftkDomainError(`elevationDeg = ${elevationDeg} must be in (0, 90]`);
  requireRange('latitudeDeg', latitudeDeg, -90, 90, 'deg');
  requireFinite('tiltDeg', tiltDeg);
  requireFinite('stationHeightKm', input.stationHeightKm);
  requireFinite('rainHeightKm', input.rainHeightKm);
  requireNonNegative('rainRate001MmPerH', input.rainRate001MmPerH, 'mm/h');

  const zero: RainAttenuationP618Result = {
    attenuationDb: 0,
    slantPathKm: 0,
    horizontalProjectionKm: 0,
    specificAttenuationDbPerKm: 0,
    horizontalReduction001: Number.NaN,
    verticalAdjustment001: Number.NaN,
    effectivePathKm: 0,
    attenuation001Db: 0,
    beta: 0,
  };
  const thickness = input.rainHeightKm - input.stationHeightKm;
  if (thickness <= 0 || input.rainRate001MmPerH === 0) return zero;

  const angle = elevationDeg * DEG_TO_RAD;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const slant = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: thickness, elevationDeg }); // Step 2
  const ground = slant * cos; // Step 3
  const gamma = specificRainAttenuationP838({ frequencyGHz: f, rainRateMmPerH: input.rainRate001MmPerH, elevationDeg, tiltDeg }); // Step 4
  const reduction = 1 / (1 + 0.78 * Math.sqrt((ground * gamma) / f) - 0.38 * (1 - Math.exp(-2 * ground))); // Step 5
  const length = Math.atan2(thickness, ground * reduction) > angle ? slant * reduction : thickness / sin; // Step 6
  const absLat = Math.abs(latitudeDeg);
  const chi = Math.max(0, 36 - absLat);
  const vertical =
    1 / (1 + Math.sqrt(sin) * ((31 * (1 - Math.exp(-elevationDeg / (1 + chi))) * Math.sqrt(length * gamma)) / f ** 2 - 0.45)); // Step 7
  const effective = length * vertical; // Step 8
  const a001 = gamma * effective; // Step 9
  let beta = 0; // Step 10
  if (p < 1 && absLat < 36) {
    beta = -0.005 * (absLat - 36);
    if (elevationDeg < 25) beta += 1.8 - 4.25 * sin;
  }
  const attenuationDb = a001 * (p / 0.01) ** -(0.655 + 0.033 * Math.log(p) - 0.045 * Math.log(a001) - beta * (1 - p) * sin);
  return {
    attenuationDb,
    slantPathKm: slant,
    horizontalProjectionKm: ground,
    specificAttenuationDbPerKm: gamma,
    horizontalReduction001: reduction,
    verticalAdjustment001: vertical,
    effectivePathKm: effective,
    attenuation001Db: a001,
    beta,
  };
}
