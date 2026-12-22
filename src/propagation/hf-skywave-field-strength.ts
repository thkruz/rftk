/**
 * Field-strength assembly of Recommendation ITU-R P.533-14 section 5.2.2 (equations 17 to 19 and 28) and the L_h
 * auroral-loss lookup (Table 2, selected over the control points of Table 1d).
 *
 * Two levels, both independently callable:
 * - Low level (research and alternative models): {@link virtualSlantRangeKmP533} (19), {@link basicTransmissionLossDbP533}
 *   (18), {@link modeFieldStrengthDbuvmP533} (17) and {@link combineModeFieldStrengthsP533} (28). Every loss term
 *   (L_i, L_m, L_g, L_h, L_z) is an explicit caller input; nothing is defaulted. Screened modes are excluded through an
 *   explicit per-mode flag.
 * - Standard L_h: {@link auroralLossDbP533} selects the transmission-range, season, geomagnetic-latitude and
 *   local-time bins of Table 2 itself from each control point's geographic latitude (season hemisphere), geomagnetic
 *   latitude (loss band), one mid-path local time and the month, and averages the control-point values (a point below
 *   42.5 deg stays in the mean as 0 dB). The Table 2 values themselves are NOT shipped: the caller supplies them as an
 *   {@link AuroralLossTableP533} (the table is third-party data kept out of the library by design).
 * - {@link standardModeFieldStrengthP533} chains the pieces when the caller supplies the table.
 *
 * Frequencies are MHz, lengths km, angles degrees, losses dB.
 */
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';
import { P533_EARTH_RADIUS_KM } from './hf-skywave';

const DEG = Math.PI / 180;

/**
 * The value of the term L_z (losses not otherwise included in the method) recommended by P.533-14 section 5.2.2,
 * 8.72 dB.
 *
 * This is a calibration of Recommendation ITU-R P.533-14 itself, not a universal HF constant. The Recommendation
 * warns (section 5.2.2, Note 1): "the value of Lz is dependent on the elements of the prediction method, so that any
 * changes in those elements should be accompanied by revision of the Lz value. The value of Lz is the excess loss
 * determined from the difference between the predicted field strength (for path lengths less than 7 000 km) and the D1
 * databank." Use it only together with the other elements of the P.533-14 method (L_i of equation 20, L_m, L_g,
 * L_h of Table 2); with any other model supply its own excess loss.
 */
export const P533_EXCESS_LOSS_DB = 8.72;

// ---------------------------------------------------------------------------------------------------------------------
// Low level: equations 17, 18, 19 and 28
// ---------------------------------------------------------------------------------------------------------------------

export interface VirtualSlantRangeParamsP533 {
  /** Hop length d = D / n, km. */
  hopLengthKm: number;
  /** Number of hops n (integer >= 1). */
  hops: number;
  /** Elevation angle at the transmitter Delta, degrees. */
  elevationDeg: number;
  /** Earth radius R0, km. Defaults to P533_EARTH_RADIUS_KM. */
  earthRadiusKm?: number;
}

/**
 * Virtual slant range p' of an n-hop mode, equation (19) of P.533-14 section 5.2.2:
 * p' = 2 R0 sum over the hops of sin(d / 2R0) / cos[Delta + d / 2R0]. All n hops have the same length and elevation
 * angle (the summand has no hop index), so the sum is n times one term.
 */
export function virtualSlantRangeKmP533(params: VirtualSlantRangeParamsP533): number {
  const { hopLengthKm: d, hops: n, elevationDeg: delta } = params;
  const r0 = params.earthRadiusKm ?? P533_EARTH_RADIUS_KM;
  requirePositive('hopLengthKm', d, 'km');
  requirePositive('earthRadiusKm', r0, 'km');
  requireFinite('elevationDeg', delta);
  if (!Number.isInteger(n) || n < 1) throw new RftkDomainError(`hops = ${n} must be an integer >= 1`);
  const half = d / (2 * r0);
  const cosArg = Math.cos(delta * DEG + half);
  if (cosArg <= 0) throw new RftkDomainError(`elevationDeg + d/2R0 = ${delta + half / DEG} deg must be below 90 deg`);
  return 2 * r0 * n * (Math.sin(half) / cosArg);
}

export interface BasicTransmissionLossParamsP533 {
  /** Frequency f, MHz. */
  frequencyMHz: number;
  /** Virtual slant range p', km (equation 19). */
  virtualSlantRangeKm: number;
  /** Absorption loss L_i, dB (equation 20). */
  absorptionLossDb: number;
  /** Above-the-MUF loss L_m, dB (equations 24 to 26). */
  aboveMufLossDb: number;
  /** Ground-reflection loss L_g, dB (equation 27). */
  groundReflectionLossDb: number;
  /** Auroral and other losses L_h, dB (Table 2). */
  auroralLossDb: number;
  /** Excess loss L_z, dB. For the P.533-14 method it is {@link P533_EXCESS_LOSS_DB}; the caller chooses. */
  excessLossDb: number;
}

/**
 * Ray-path basic transmission loss of a mode, equation (18) of P.533-14 section 5.2.2:
 * L_b = 32.45 + 20 log f + 20 log p' + L_i + L_m + L_g + L_h + L_z.
 * No loss term is defaulted or clamped.
 */
export function basicTransmissionLossDbP533(params: BasicTransmissionLossParamsP533): number {
  requirePositive('frequencyMHz', params.frequencyMHz, 'MHz');
  requirePositive('virtualSlantRangeKm', params.virtualSlantRangeKm, 'km');
  requireFinite('absorptionLossDb', params.absorptionLossDb);
  requireFinite('aboveMufLossDb', params.aboveMufLossDb);
  requireFinite('groundReflectionLossDb', params.groundReflectionLossDb);
  requireFinite('auroralLossDb', params.auroralLossDb);
  requireFinite('excessLossDb', params.excessLossDb);
  return (
    32.45 +
    20 * Math.log10(params.frequencyMHz) +
    20 * Math.log10(params.virtualSlantRangeKm) +
    params.absorptionLossDb +
    params.aboveMufLossDb +
    params.groundReflectionLossDb +
    params.auroralLossDb +
    params.excessLossDb
  );
}

export interface ModeFieldStrengthParamsP533 {
  /** Frequency f, MHz. */
  frequencyMHz: number;
  /** Transmitter power P_t, dB(1 kW). */
  transmitterPowerDbkw: number;
  /** Transmitting antenna gain G_t at the required azimuth and elevation, dB relative to isotropic. */
  transmitAntennaGainDb: number;
  /** Basic transmission loss L_b of the mode, dB (equation 18). */
  basicTransmissionLossDb: number;
}

/** Median field strength E_w of one mode, equation (17): E_w = 136.6 + P_t + G_t + 20 log f - L_b, dB(1 uV/m). */
export function modeFieldStrengthDbuvmP533(params: ModeFieldStrengthParamsP533): number {
  requirePositive('frequencyMHz', params.frequencyMHz, 'MHz');
  requireFinite('transmitterPowerDbkw', params.transmitterPowerDbkw);
  requireFinite('transmitAntennaGainDb', params.transmitAntennaGainDb);
  requireFinite('basicTransmissionLossDb', params.basicTransmissionLossDb);
  return (
    136.6 +
    params.transmitterPowerDbkw +
    params.transmitAntennaGainDb +
    20 * Math.log10(params.frequencyMHz) -
    params.basicTransmissionLossDb
  );
}

export interface ModeFieldStrengthEntryP533 {
  /** Field strength E_w of the mode, dB(1 uV/m). */
  fieldStrengthDbuvm: number;
  /** True when the mode is screened by the E layer (section 4); a screened mode is left out of the sum. */
  screened: boolean;
}

/**
 * Overall equivalent median sky-wave field strength, equation (28) of P.533-14 section 5.2.2:
 * E_s = 10 log10 sum_w 10^(E_w / 10), over the modes that are not screened by the E layer ("Discounting modes screened
 * by the E layer"). The modes, and whether each is screened, are the caller's. At least one mode must remain: the sum
 * of no modes is not defined by the Recommendation, so the function throws instead of returning minus infinity.
 */
export function combineModeFieldStrengthsP533(modes: readonly ModeFieldStrengthEntryP533[]): number {
  let sum = 0;
  let used = 0;
  for (const m of modes) {
    requireFinite('fieldStrengthDbuvm', m.fieldStrengthDbuvm);
    if (m.screened) continue;
    sum += 10 ** (m.fieldStrengthDbuvm / 10);
    used++;
  }
  if (used === 0) throw new RftkDomainError('no unscreened mode: equation (28) has no terms');
  return 10 * Math.log10(sum);
}

// ---------------------------------------------------------------------------------------------------------------------
// Standard L_h: Table 2 lookup (data supplied by the caller)
// ---------------------------------------------------------------------------------------------------------------------

export type AuroralLossSeasonP533 = 'winter' | 'equinox' | 'summer';
export type HemisphereP533 = 'N' | 'S';

/** Geomagnetic latitude below which L_h = 0 dB, degrees (section 5.2.2: "For G_n < 42.5 deg, L_h = 0 dB"). */
export const P533_AURORAL_LOSS_MIN_GEOMAGNETIC_LATITUDE_DEG = 42.5;
/** Longest transmission range for which Table 2 a) applies; longer ranges use Table 2 b), km. */
export const P533_AURORAL_LOSS_SHORT_RANGE_LIMIT_KM = 2500;
/** Number of geomagnetic-latitude bins of Table 2 (42.5-47.5, 47.5-52.5, ... 72.5-77.5, 77.5 and above). */
export const P533_AURORAL_LOSS_LATITUDE_BINS = 8;
/** Number of local-time bins of Table 2 (01-04, 04-07, ... 22-01). */
export const P533_AURORAL_LOSS_TIME_BINS = 8;

/**
 * Values of one part of Table 2 (one transmission-range class), by season. Each season is an array of
 * {@link P533_AURORAL_LOSS_LATITUDE_BINS} rows, ordered by INCREASING geomagnetic latitude (row 0 is
 * 42.5 <= G_n < 47.5, row 1 is 47.5 <= G_n < 52.5, ..., row 6 is 72.5 <= G_n < 77.5, row 7 is 77.5 <= G_n; this is the
 * reverse of the printed order), each of {@link P533_AURORAL_LOSS_TIME_BINS} columns ordered by local time starting at
 * the printed first column (column 0 is 01 <= t < 04, column 1 is 04 <= t < 07, ..., column 7 is 22 <= t < 01). Values
 * are dB.
 */
export interface AuroralLossSeasonTablesP533 {
  winter: readonly (readonly number[])[];
  equinox: readonly (readonly number[])[];
  summer: readonly (readonly number[])[];
}

/** Table 2 of P.533-14: `shortRange` is part a), ranges up to and including 2 500 km, `longRange` part b), above 2 500 km. */
export interface AuroralLossTableP533 {
  shortRange: AuroralLossSeasonTablesP533;
  longRange: AuroralLossSeasonTablesP533;
}

function validateSeasonTables(label: string, t: AuroralLossSeasonTablesP533): void {
  for (const season of ['winter', 'equinox', 'summer'] as const) {
    const rows = t[season];
    if (!rows || rows.length !== P533_AURORAL_LOSS_LATITUDE_BINS) {
      throw new RftkDomainError(`${label}.${season} needs ${P533_AURORAL_LOSS_LATITUDE_BINS} latitude rows`);
    }
    for (const row of rows) {
      if (row.length !== P533_AURORAL_LOSS_TIME_BINS) {
        throw new RftkDomainError(`${label}.${season} rows need ${P533_AURORAL_LOSS_TIME_BINS} local-time columns`);
      }
      for (const v of row) requireFinite(`${label}.${season} value`, v);
    }
  }
}

/**
 * Hemisphere used for the seasonal reversal of Table 2: the GEOGRAPHIC latitude of the control point decides, the equator
 * counting as northern. The Recommendation does not say whether geographic or geomagnetic latitude is meant; the owner
 * follows the ITU SG3 reference implementation, which tests the geographic latitude of the control point
 * (MedianSkywaveFieldStrengthShort.c, WhatSeasonforLh, line 1128 `if(L.lat >= 0) { // Northern hemisphere and the
 * equator`, commit 82017594a1c6cacfaa7e86954c4ae7b3a5825a3d; that file is SG3's implementation, its header refers to
 * P.533-12).
 */
export function auroralLossHemisphereP533(geographicLatitudeDeg: number): HemisphereP533 {
  requireRange('latitudeDeg', geographicLatitudeDeg, -90, 90, 'deg');
  return geographicLatitudeDeg >= 0 ? 'N' : 'S';
}

/**
 * Season of a month for Table 2 (section 5.2.2): winter is December to February, equinox March to May and September to
 * November, summer June to August; in the Southern Hemisphere the winter and summer months are interchanged.
 * @param month calendar month 1 to 12.
 */
export function auroralLossSeasonP533(month: number, hemisphere: HemisphereP533): AuroralLossSeasonP533 {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RftkDomainError(`month = ${month} must be an integer 1 to 12`);
  if (hemisphere !== 'N' && hemisphere !== 'S') throw new RftkDomainError(`hemisphere = ${String(hemisphere)} must be 'N' or 'S'`);
  let season: AuroralLossSeasonP533;
  if (month === 12 || month <= 2) season = 'winter';
  else if (month >= 6 && month <= 8) season = 'summer';
  else season = 'equinox';
  if (hemisphere === 'S' && season !== 'equinox') season = season === 'winter' ? 'summer' : 'winter';
  return season;
}

/** Geomagnetic-latitude bin of Table 2 for |G_n| >= 42.5 deg (0 = 42.5 to 47.5 ... 7 = 77.5 and above). */
export function auroralLossLatitudeBinP533(absGeomagneticLatitudeDeg: number): number {
  const g = absGeomagneticLatitudeDeg;
  if (g < P533_AURORAL_LOSS_MIN_GEOMAGNETIC_LATITUDE_DEG) {
    throw new RftkDomainError(`|G_n| = ${g} deg is below 42.5 deg; L_h = 0 there and no table bin applies`);
  }
  return Math.min(Math.floor((g - 42.5) / 5), P533_AURORAL_LOSS_LATITUDE_BINS - 1);
}

/** Local-time bin of Table 2 (0 = 01 <= t < 04, ..., 7 = 22 <= t < 01); t in hours is reduced modulo 24. */
export function auroralLossTimeBinP533(localTimeHours: number): number {
  requireFinite('localTimeHours', localTimeHours);
  const t = ((localTimeHours % 24) + 24) % 24;
  return Math.floor((t < 1 ? t + 24 - 1 : t - 1) / 3);
}

export interface AuroralLossPointParamsP533 {
  /** Table 2 values supplied by the caller. */
  table: AuroralLossTableP533;
  /** Transmission range D, km (at most 2 500 km selects part a), more selects part b)). */
  rangeKm: number;
  /** Calendar month 1 to 12. */
  month: number;
  /** Geographic latitude of the control point, degrees: its hemisphere (equator counts as north) selects the season. */
  latitudeDeg: number;
  /** Geomagnetic latitude G_n of the control point, degrees; its absolute value selects the loss band ("N or S of equator"). */
  geomagneticLatitudeDeg: number;
  /** Mid-path local time, hours: the one time used for every control point of the path (Table 2 heading "Mid-path local time"). */
  midPathLocalTimeHours: number;
}

/**
 * L_h at one control point from Table 2: 0 dB for |G_n| < 42.5 deg, otherwise the table cell of the range class, season,
 * loss band and local-time bin (lower edges inclusive, 77.5 deg and above open-ended). The season comes from the
 * hemisphere of the GEOGRAPHIC latitude ({@link auroralLossHemisphereP533}), the band from |G_n|, the time bin from the
 * mid-path local time. This follows the ITU SG3 reference implementation (MedianSkywaveFieldStrengthShort.c, FindLh:
 * season from the geographic latitude at line 1030 and 1128, geomagnetic band at lines 1088-1096 with 0 dB returned
 * below 42.5 deg, mid-path local time passed in at 128-129 and 198-200; commit 82017594a1c6cacfaa7e86954c4ae7b3a5825a3d).
 * That code is SG3's implementation and its header refers to P.533-12.
 */
export function auroralLossPointDbP533(p: AuroralLossPointParamsP533): number {
  requirePositive('rangeKm', p.rangeKm, 'km');
  requireRange('geomagneticLatitudeDeg', p.geomagneticLatitudeDeg, -90, 90, 'deg');
  const season = auroralLossSeasonP533(p.month, auroralLossHemisphereP533(p.latitudeDeg));
  const g = Math.abs(p.geomagneticLatitudeDeg);
  const timeBin = auroralLossTimeBinP533(p.midPathLocalTimeHours);
  if (g < P533_AURORAL_LOSS_MIN_GEOMAGNETIC_LATITUDE_DEG) return 0;
  const part = p.rangeKm <= P533_AURORAL_LOSS_SHORT_RANGE_LIMIT_KM ? p.table.shortRange : p.table.longRange;
  validateSeasonTables(p.rangeKm <= P533_AURORAL_LOSS_SHORT_RANGE_LIMIT_KM ? 'shortRange' : 'longRange', part);
  return part[season][auroralLossLatitudeBinP533(g)]?.[timeBin] as number;
}

export interface AuroralLossControlPointP533 {
  /** Geographic latitude of the control point, degrees (selects the season through its hemisphere). */
  latitudeDeg: number;
  /** Geomagnetic latitude G_n of the control point, degrees (selects the loss band). */
  geomagneticLatitudeDeg: number;
}

export interface AuroralLossParamsP533 {
  table: AuroralLossTableP533;
  rangeKm: number;
  month: number;
  /** Local time at the path mid-point, hours; the same value is used for every control point. */
  midPathLocalTimeHours: number;
  /** The control points of Table 1d for the mode and path (see {@link auroralLossControlPointsP533}). */
  points: readonly AuroralLossControlPointP533[];
}

/**
 * L_h of a mode, section 5.2.2: the Table 2 value is evaluated at each control point of Table 1d and the mean of the
 * values is taken. A control point with |G_n| < 42.5 deg has L_h = 0 dB and STAYS in the mean as 0 dB (ITU SG3
 * MedianSkywaveFieldStrengthShort.c lines 198-200 and 364-368 divide the sum of FindLh over all control points by 3 or 5
 * whatever each value is; commit 82017594a1c6cacfaa7e86954c4ae7b3a5825a3d; SG3's implementation, header refers to P.533-12).
 */
export function auroralLossDbP533(params: AuroralLossParamsP533): number {
  if (params.points.length === 0) throw new RftkDomainError('at least one control point is needed');
  let sum = 0;
  for (const pt of params.points) {
    sum += auroralLossPointDbP533({
      table: params.table,
      rangeKm: params.rangeKm,
      month: params.month,
      latitudeDeg: pt.latitudeDeg,
      geomagneticLatitudeDeg: pt.geomagneticLatitudeDeg,
      midPathLocalTimeHours: params.midPathLocalTimeHours,
    });
  }
  return sum / params.points.length;
}

export type AuroralControlPointLabelP533 = 'M' | 'T+1000' | 'R-1000' | 'T+d0/2' | 'R-d0/2';

/**
 * Control points of Table 1d (ionospheric absorption and associated gyrofrequency) for a mode.
 * M is the path mid-point, T and R the terminals, d0 the hop length of the lowest-order mode (distances in km).
 * D <= 2 000 km: M. E modes 2 000 < D <= 4 000 km: T+1000, M, R-1000 (longer E-mode paths have no entry). F2 modes
 * 2 000 < D <= d_max: T+1000, M, R-1000; d_max < D < 9 000 km: T+1000, T+d0/2, M, R-d0/2, R-1000.
 */
export function auroralLossControlPointsP533(mode: 'E' | 'F2', pathLengthKm: number, dMaxKm: number): AuroralControlPointLabelP533[] {
  requirePositive('pathLengthKm', pathLengthKm, 'km');
  requireNonNegative('dMaxKm', dMaxKm, 'km');
  if (mode !== 'E' && mode !== 'F2') throw new RftkDomainError(`mode = ${String(mode)} must be 'E' or 'F2'`);
  if (pathLengthKm <= 2000) return ['M'];
  if (mode === 'E') {
    if (pathLengthKm <= 4000) return ['T+1000', 'M', 'R-1000'];
    throw new RftkDomainError(`E modes have no Table 1d entry for D = ${pathLengthKm} km (> 4000)`);
  }
  if (pathLengthKm <= dMaxKm) return ['T+1000', 'M', 'R-1000'];
  if (pathLengthKm < 9000) return ['T+1000', 'T+d0/2', 'M', 'R-d0/2', 'R-1000'];
  throw new RftkDomainError(`F2 modes have no Table 1d entry for D = ${pathLengthKm} km (>= 9000)`);
}

/**
 * Geomagnetic latitude G_n of a point for the Earth-centred dipole of section 5.2.2 (pole at 78.5 deg N, 68.2 deg W):
 * sin G_n = sin(lat) sin(lat_p) + cos(lat) cos(lat_p) cos(lon - lon_p). Latitudes and longitudes in degrees (east
 * positive); returns degrees, signed (north of the dipole equator positive).
 */
export function geomagneticLatitudeDegP533(latitudeDeg: number, longitudeDeg: number): number {
  requireRange('latitudeDeg', latitudeDeg, -90, 90, 'deg');
  requireFinite('longitudeDeg', longitudeDeg);
  const latP = 78.5 * DEG;
  const lonP = -68.2 * DEG;
  const lat = latitudeDeg * DEG;
  const s = Math.sin(lat) * Math.sin(latP) + Math.cos(lat) * Math.cos(latP) * Math.cos(longitudeDeg * DEG - lonP);
  return Math.asin(Math.max(-1, Math.min(1, s))) / DEG;
}

// ---------------------------------------------------------------------------------------------------------------------
// Standard wrapper
// ---------------------------------------------------------------------------------------------------------------------

export interface StandardModeFieldStrengthParamsP533 {
  frequencyMHz: number;
  transmitterPowerDbkw: number;
  transmitAntennaGainDb: number;
  /** p' from {@link virtualSlantRangeKmP533} or the caller's own geometry. */
  virtualSlantRangeKm: number;
  /** L_i (equation 20), dB. */
  absorptionLossDb: number;
  /** L_m (equations 24 to 26), dB. */
  aboveMufLossDb: number;
  /** L_g (equation 27), dB. */
  groundReflectionLossDb: number;
  /** L_h inputs: Table 2 data (caller supplied), range, month and control points of Table 1d. */
  auroral: AuroralLossParamsP533;
  /** L_z, dB. Defaults to {@link P533_EXCESS_LOSS_DB}, the value that belongs to the P.533-14 method. */
  excessLossDb?: number;
}

export interface StandardModeFieldStrengthP533 {
  fieldStrengthDbuvm: number;
  basicTransmissionLossDb: number;
  auroralLossDb: number;
}

/**
 * P.533-14 median field strength of one mode when the caller supplies the Table 2 data: L_h from Table 2
 * ({@link auroralLossDbP533}), L_b from equation (18) with L_z = 8.72 dB unless overridden, E_w from equation (17).
 */
export function standardModeFieldStrengthP533(p: StandardModeFieldStrengthParamsP533): StandardModeFieldStrengthP533 {
  const auroralLossDb = auroralLossDbP533(p.auroral);
  const basicTransmissionLossDb = basicTransmissionLossDbP533({
    frequencyMHz: p.frequencyMHz,
    virtualSlantRangeKm: p.virtualSlantRangeKm,
    absorptionLossDb: p.absorptionLossDb,
    aboveMufLossDb: p.aboveMufLossDb,
    groundReflectionLossDb: p.groundReflectionLossDb,
    auroralLossDb,
    excessLossDb: p.excessLossDb ?? P533_EXCESS_LOSS_DB,
  });
  const fieldStrengthDbuvm = modeFieldStrengthDbuvmP533({
    frequencyMHz: p.frequencyMHz,
    transmitterPowerDbkw: p.transmitterPowerDbkw,
    transmitAntennaGainDb: p.transmitAntennaGainDb,
    basicTransmissionLossDb,
  });
  return { fieldStrengthDbuvm, basicTransmissionLossDb, auroralLossDb };
}
