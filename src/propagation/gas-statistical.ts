/**
 * Statistical slant-path gaseous attenuation, ITU-R P.676-13 (08/2022) Annex 2.
 *
 * - Section 1.2 (eq. 32-34): oxygen attenuation not exceeded for p % of the time. The specific attenuation is taken at
 *   the mean surface conditions and the equivalent height (eq. 31) at the p-exceedance surface conditions.
 * - Section 2.3 (eq. 40-41): water vapour attenuation from the integrated water vapour content V_s(p) and the
 *   coefficient K_V of the data file Part 2, taken at the mean surface conditions.
 *
 * The statistics themselves (mean and p-exceedance surface pressure, temperature and water vapour density, and V_s(p))
 * are inputs; ITU-R P.2145-0 gives them as digital maps (see `surfaceStatisticP2145` in `itu-maps-p2145`).
 * - Section 2.4 (eq. 42-43): Weibull approximation of the water vapour attenuation from the Weibull scale and shape
 *   parameters of the integrated water vapour content (`surfaceWeibullWaterVapourP2145`).
 */
import { DEG_TO_RAD } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';
import { interpolateFrequencyTable } from './frequency-table';
import { P676_ANNEX2_ELEVATION_RANGE_DEG, P676_ANNEX2_FREQUENCY_RANGE_GHZ, specificGasAttenuationP676, vapourPressureHPa } from './gas';
import { P676_H0_TABLE_SPEC, type P676H0Table, validateP676H0Table } from './p676-13-h0-table';
import { P676_PART2_KV_TABLE_SPEC, type P676Part2KvTable, validateP676Part2KvTable } from './p676-13-kv-table';
import type { P676LineTables } from './p676-13-line-tables';

/** Surface meteorological conditions at one location. */
export interface SurfaceConditionsP676 {
  /** Total (barometric) surface pressure, hPa. */
  pressureHPa: number;
  /** Surface temperature, K. */
  temperatureK: number;
  /** Surface water vapour density, g/m3. */
  waterVapourDensityGm3: number;
}

export interface OxygenStatisticalAnnex2Input {
  frequencyGHz: number;
  /** Elevation angle, degrees, [5, 90]. */
  elevationDeg: number;
  /** Annual or monthly mean surface values (P.2145-0 mean maps). */
  mean: SurfaceConditionsP676;
  /** Surface values at the exceedance probability p (P.2145-0 CCDF maps). */
  atExceedance: SurfaceConditionsP676;
  /** Annex 1 line tables for gamma_o (eq. 33). Required. */
  lines: P676LineTables;
  /** Parsed Part 1 h0 coefficient file for h_o (eq. 31, 34). Required. */
  h0Table: P676H0Table;
}

export interface OxygenStatisticalAnnex2Result {
  attenuationDb: number;
  zenithDb: number;
  /** gamma_o at the mean conditions, dB/km (eq. 33). */
  specificDbPerKm: number;
  /** h_o at the p-exceedance conditions, km (eq. 34). */
  equivalentHeightKm: number;
}

export interface WaterVapourStatisticalAnnex2Input {
  frequencyGHz: number;
  /** Elevation angle, degrees, [5, 90]. */
  elevationDeg: number;
  /** Mean surface values. Only water vapour density, temperature and pressure enter K_V (eq. 41). */
  mean: SurfaceConditionsP676;
  /** Integrated water vapour content exceeded for p % of the time, kg/m2 (equivalently mm). */
  integratedWaterVapourKgM2: number;
  /** Parsed P.676-13 Part 2 K_V data file (`parseP676Part2KvTable`, or `readP676Part2KvTable` from `@thkruz/rftk/itu-tables-node`). Required. */
  kvTable: P676Part2KvTable;
}

export interface WaterVapourStatisticalAnnex2Result {
  attenuationDb: number;
  zenithDb: number;
  /** K_V, dB per (kg/m2) at zenith (eq. 41). */
  kv: number;
}

export interface GasStatisticalAnnex2Input {
  frequencyGHz: number;
  elevationDeg: number;
  mean: SurfaceConditionsP676;
  atExceedance: SurfaceConditionsP676;
  integratedWaterVapourKgM2: number;
  /** Annex 1 line tables for the oxygen term (gamma_o). Required. */
  lines: P676LineTables;
  /** Parsed Part 1 h0 coefficient file for the oxygen term. Required. */
  h0Table: P676H0Table;
  /** Parsed P.676-13 Part 2 K_V data file. Required for the water vapour term. */
  kvTable: P676Part2KvTable;
}

export interface GasStatisticalAnnex2Result {
  /** Oxygen plus water vapour, dB. */
  attenuationDb: number;
  oxygen: OxygenStatisticalAnnex2Result;
  waterVapour: WaterVapourStatisticalAnnex2Result;
}

function checkCommon(frequencyGHz: number, elevationDeg: number): number {
  requireRange('frequencyGHz', frequencyGHz, ...P676_ANNEX2_FREQUENCY_RANGE_GHZ, 'GHz');
  requireRange('elevationDeg', elevationDeg, ...P676_ANNEX2_ELEVATION_RANGE_DEG, 'deg');
  return Math.sin(elevationDeg * DEG_TO_RAD);
}

function checkSurface(name: string, s: SurfaceConditionsP676): void {
  requirePositive(`${name}.pressureHPa`, s.pressureHPa, 'hPa');
  requirePositive(`${name}.temperatureK`, s.temperatureK, 'K');
  requireNonNegative(`${name}.waterVapourDensityGm3`, s.waterVapourDensityGm3, 'g/m3');
}

/**
 * P.676-13 Annex 2 section 1.2 (eq. 32-34): oxygen attenuation exceeded for p % of the time.
 * A_o = gamma_o(f, mean p_s, mean T_s, mean e_s) * h_o(f, P_s(p), T_s(p), rho_ws(p)) / sin(theta), with
 * e_s = rho_ws T_s / 216.7 and the dry pressure p_s = P_s - e_s (eq. 33), and h_o from eq. 31 with the Part 1
 * coefficients linearly interpolated in frequency (eq. 34).
 */
export function oxygenStatisticalAttenuationP676Annex2(input: OxygenStatisticalAnnex2Input): OxygenStatisticalAnnex2Result {
  const s = checkCommon(input.frequencyGHz, input.elevationDeg);
  checkSurface('mean', input.mean);
  checkSurface('atExceedance', input.atExceedance);
  const m = input.mean;
  const eMean = vapourPressureHPa(m.waterVapourDensityGm3, m.temperatureK);
  const dryMean = m.pressureHPa - eMean;
  if (!(dryMean >= 0)) throw new RftkDomainError('mean vapour pressure exceeds mean surface pressure');
  const g = specificGasAttenuationP676({
    frequencyGHz: input.frequencyGHz,
    dryPressureHPa: dryMean,
    temperatureK: m.temperatureK,
    waterVapourDensityGm3: m.waterVapourDensityGm3,
    lines: input.lines,
  });
  const [a0, b0, c0, d0] = interpolateFrequencyTable(validateP676H0Table(input.h0Table), input.frequencyGHz, P676_H0_TABLE_SPEC) as [
    number,
    number,
    number,
    number,
  ];
  const q = input.atExceedance;
  const h0 = a0 + b0 * q.temperatureK + c0 * q.pressureHPa + d0 * q.waterVapourDensityGm3;
  const zenith = g.oxygenDbPerKm * h0;
  requireFinite('attenuation', zenith);
  return { attenuationDb: zenith / s, zenithDb: zenith, specificDbPerKm: g.oxygenDbPerKm, equivalentHeightKm: h0 };
}

/**
 * P.676-13 Annex 2 section 2.3 (eq. 40-41): water vapour attenuation exceeded for p % of the time.
 * A_w = K_V(f, mean P_s, mean T_s, mean rho_ws) * V_s(p) / sin(theta), with
 * K_V = a_v + b_v rho_ws + c_v T_s + d_v P_s and the Part 2 coefficients linearly interpolated in frequency. The Part 2
 * data file is not shipped: pass it as `kvTable`.
 */
export function waterVapourStatisticalAttenuationP676Annex2(input: WaterVapourStatisticalAnnex2Input): WaterVapourStatisticalAnnex2Result {
  const s = checkCommon(input.frequencyGHz, input.elevationDeg);
  checkSurface('mean', input.mean);
  requireNonNegative('integratedWaterVapourKgM2', input.integratedWaterVapourKgM2, 'kg/m2');
  const [av, bv, cv, dv] = interpolateFrequencyTable(
    validateP676Part2KvTable(input.kvTable),
    input.frequencyGHz,
    P676_PART2_KV_TABLE_SPEC,
  ) as [number, number, number, number];
  const m = input.mean;
  const kv = av + bv * m.waterVapourDensityGm3 + cv * m.temperatureK + dv * m.pressureHPa;
  const zenith = kv * input.integratedWaterVapourKgM2;
  requireFinite('attenuation', zenith);
  return { attenuationDb: zenith / s, zenithDb: zenith, kv };
}

/** Oxygen (eq. 32-34) plus water vapour (eq. 40-41) statistical gaseous attenuation, 1-350 GHz, 5-90 deg. */
export function slantPathGasAttenuationStatisticalP676Annex2(input: GasStatisticalAnnex2Input): GasStatisticalAnnex2Result {
  const oxygen = oxygenStatisticalAttenuationP676Annex2({
    frequencyGHz: input.frequencyGHz,
    elevationDeg: input.elevationDeg,
    mean: input.mean,
    atExceedance: input.atExceedance,
    lines: input.lines,
    h0Table: input.h0Table,
  });
  const waterVapour = waterVapourStatisticalAttenuationP676Annex2({
    frequencyGHz: input.frequencyGHz,
    elevationDeg: input.elevationDeg,
    mean: input.mean,
    integratedWaterVapourKgM2: input.integratedWaterVapourKgM2,
    kvTable: input.kvTable,
  });
  return { attenuationDb: oxygen.attenuationDb + waterVapour.attenuationDb, oxygen, waterVapour };
}

export interface WaterVapourWeibullAnnex2Input {
  frequencyGHz: number;
  /** Elevation angle, degrees, [5, 90]. */
  elevationDeg: number;
  /** Mean surface values. Only water vapour density, temperature and pressure enter K_V (eq. 43). */
  mean: SurfaceConditionsP676;
  /** Exceedance probability (CCDF) of interest p, %, in (0, 100]. */
  percent: number;
  /** Surface Weibull water vapour scale parameter lambda_V at the location, kg/m2. */
  weibullScaleKgM2: number;
  /** Surface Weibull water vapour shape parameter k_V at the location, dimensionless. */
  weibullShape: number;
  /** Parsed P.676-13 Part 2 K_V data file. Required. */
  kvTable: P676Part2KvTable;
}

export interface WaterVapourWeibullAnnex2Result {
  attenuationDb: number;
  zenithDb: number;
  /** K_V, dB per (kg/m2) at zenith (eq. 43). */
  kv: number;
  /** Integrated water vapour content exceeded for p %, lambda_V (-ln(p/100))^(1/k_V), kg/m2. */
  integratedWaterVapourKgM2: number;
}

/**
 * P.676-13 Annex 2 section 2.4 (eq. 42-43): Weibull approximation to the water vapour attenuation exceeded for p % of the time,
 * A_w(f, p) = lambda_V K_V(f, mean P_s, mean T_s, mean rho_ws) [-ln(p/100)]^(1/k_V) / sin(theta),
 * with K_V as in eq. 41. At p = 100 the attenuation is zero. lambda_V and k_V come from local data or from the P.2145-0
 * Weibull maps (`surfaceWeibullWaterVapourP2145`).
 */
export function waterVapourWeibullAttenuationP676Annex2(input: WaterVapourWeibullAnnex2Input): WaterVapourWeibullAnnex2Result {
  const s = checkCommon(input.frequencyGHz, input.elevationDeg);
  checkSurface('mean', input.mean);
  requireFinite('percent', input.percent);
  if (!(input.percent > 0 && input.percent <= 100)) throw new RftkDomainError(`percent must be in (0, 100], got ${input.percent}`);
  requirePositive('weibullScaleKgM2', input.weibullScaleKgM2, 'kg/m2');
  requirePositive('weibullShape', input.weibullShape, '1');
  const [av, bv, cv, dv] = interpolateFrequencyTable(
    validateP676Part2KvTable(input.kvTable),
    input.frequencyGHz,
    P676_PART2_KV_TABLE_SPEC,
  ) as [number, number, number, number];
  const m = input.mean;
  const kv = av + bv * m.waterVapourDensityGm3 + cv * m.temperatureK + dv * m.pressureHPa;
  const v = input.weibullScaleKgM2 * (-Math.log(input.percent / 100)) ** (1 / input.weibullShape);
  const zenith = kv * v;
  requireFinite('attenuation', zenith);
  return { attenuationDb: zenith / s, zenithDb: zenith, kv, integratedWaterVapourKgM2: v };
}
