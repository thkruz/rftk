/**
 * Attenuation by atmospheric gases, ITU-R P.676-13 (08/2022).
 *
 * - Annex 1 section 1: line-by-line specific attenuation (oxygen + water vapour), 1-1000 GHz.
 * - Annex 1 section 2.2.1: slant-path attenuation by layered integration through the ITU-R P.835-6 mean
 *   annual global reference atmosphere, with ITU-R P.453 refractivity (non-negative apparent elevation).
 * - Annex 2 sections 1.1 and 2.1: instantaneous slant-path approximation from surface conditions (5-90 deg).
 *
 * Data: the Annex 1 spectral line tables (Tables 1 and 2) and the Annex 2 h0 coefficient file are not in the package.
 * The caller supplies them (`lines`, `h0Table`; see `p676-13-line-tables.ts`, `p676-13-h0-table.ts`, docs/data-providers.md).
 *
 * Lineage: equations implemented from ITU-Rpy (MIT, licence text in NOTICE) and the SG3 validation workbook rev 8.3.0 layout; the
 * Recommendation PDF itself is excluded from automated processing in HQ, so conformance with its text is a
 * recorded human review task (docs/models/gas.md). Pressures: `dryPressureHPa` is DRY-air pressure p; the
 * total pressure is p + e. Water-vapour density in g/m^3. Temperatures in K.
 */
import { DEG_TO_RAD } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';
import { interpolateFrequencyTable } from './frequency-table';
import { P676_H0_TABLE_SPEC, type P676H0Table, validateP676H0Table } from './p676-13-h0-table';
import { type P676LineTables, validateP676LineTables } from './p676-13-line-tables';

export const P676_FREQUENCY_RANGE_GHZ = [1, 1000] as const;

/** Water-vapour partial pressure from density: e = rho T / 216.7 (hPa; rho g/m^3; T K). P.676-13 eq. 4. */
export function vapourPressureHPa(waterVapourDensityGm3: number, temperatureK: number): number {
  return (waterVapourDensityGm3 * temperatureK) / 216.7;
}

export interface SpecificGasInput {
  frequencyGHz: number;
  /** Dry-air pressure p, hPa (total pressure minus water-vapour partial pressure). */
  dryPressureHPa: number;
  temperatureK: number;
  waterVapourDensityGm3: number;
  /** Annex 1 Table 1 and Table 2 line data (`parseP676LineTables`, or `readP676LineTables` from `@thkruz/rftk/itu-tables-node`). Required. */
  lines: P676LineTables;
}

export interface SpecificGasResult {
  oxygenDbPerKm: number;
  waterVapourDbPerKm: number;
  totalDbPerKm: number;
  vapourPressureHPa: number;
  /** Debye width parameter d (GHz), eq. 9. */
  debyeWidthGHz: number;
  /** Imaginary refractivity N'' contributions (oxygen incl. dry continuum, water vapour). */
  nppOxygen: number;
  nppWater: number;
}

/**
 * P.676-13 Annex 1 equations 1-9. Complexity O(79) per call (44 oxygen + 35 water-vapour lines).
 * Throws RftkDomainError outside 1-1000 GHz or for non-physical atmosphere inputs. p = 0 and rho = 0 are valid.
 */
export function specificGasAttenuationP676(input: SpecificGasInput): SpecificGasResult {
  return evaluateSpecificGas(input, validateP676LineTables(input.lines));
}

function evaluateSpecificGas(input: Omit<SpecificGasInput, 'lines'>, lines: P676LineTables): SpecificGasResult {
  const f = input.frequencyGHz;
  const p = input.dryPressureHPa;
  const T = input.temperatureK;
  const rho = input.waterVapourDensityGm3;
  requireRange('frequencyGHz', f, ...P676_FREQUENCY_RANGE_GHZ, 'GHz');
  requireNonNegative('dryPressureHPa', p, 'hPa');
  requirePositive('temperatureK', T, 'K');
  requireNonNegative('waterVapourDensityGm3', rho, 'g/m3');
  const theta = 300 / T;
  const e = vapourPressureHPa(rho, T);

  let nppOx = 0;
  for (const [f0, a1, a2, a3, a4, a5, a6] of lines.oxygen as readonly [number, number, number, number, number, number, number][]) {
    const s = a1 * 1e-7 * p * theta ** 3 * Math.exp(a2 * (1 - theta)); // eq. 3
    let df = a3 * 1e-4 * (p * theta ** (0.8 - a4) + 1.1 * e * theta); // eq. 6a
    df = Math.sqrt(df * df + 2.25e-6); // eq. 6b
    const delta = (a5 + a6 * theta) * 1e-4 * (p + e) * theta ** 0.8; // eq. 7
    const F = (f / f0) * ((df - delta * (f0 - f)) / ((f0 - f) ** 2 + df * df) + (df - delta * (f0 + f)) / ((f0 + f) ** 2 + df * df)); // eq. 5
    nppOx += s * F;
  }
  const d = 5.6e-4 * (p + e) * theta ** 0.8; // eq. 9
  const nppDry = f * p * theta ** 2 * ((6.14e-5 * d) / (d * d + f * f) + (1.4e-12 * p * theta ** 1.5) / (1 + 1.9e-5 * f ** 1.5)); // eq. 8
  const nppOxygen = nppOx + nppDry;

  let nppWater = 0;
  for (const [f0, b1, b2, b3, b4, b5, b6] of lines.waterVapour as readonly [number, number, number, number, number, number, number][]) {
    const s = b1 * 1e-1 * e * theta ** 3.5 * Math.exp(b2 * (1 - theta)); // eq. 3
    let df = b3 * 1e-4 * (p * theta ** b4 + b5 * e * theta ** b6); // eq. 6a
    df = 0.535 * df + Math.sqrt(0.217 * df * df + (2.1316e-12 * f0 * f0) / theta); // eq. 6b
    const F = (f / f0) * (df / ((f0 - f) ** 2 + df * df) + df / ((f0 + f) ** 2 + df * df)); // eq. 5, delta = 0
    nppWater += s * F;
  }
  const oxygenDbPerKm = 0.182 * f * nppOxygen; // eq. 1
  const waterVapourDbPerKm = 0.182 * f * nppWater;
  return {
    oxygenDbPerKm,
    waterVapourDbPerKm,
    totalDbPerKm: oxygenDbPerKm + waterVapourDbPerKm,
    vapourPressureHPa: e,
    debyeWidthGHz: d,
    nppOxygen,
    nppWater,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// ITU-R P.835-6 mean annual global reference atmosphere (section 1) and P.453 refractive index.

export interface ReferenceAtmosphereSample {
  /** Geometric height above mean sea level, km. */
  heightKm: number;
  temperatureK: number;
  /** Total pressure, hPa. */
  pressureHPa: number;
  waterVapourDensityGm3: number;
  vapourPressureHPa: number;
  dryPressureHPa: number;
}

/** Geometric height (km) at which the P.835-6 geopotential layers end (h' = 84.852 km). */
const H_GEOPOTENTIAL_TOP_KM = (6356.766 * 84.852) / (6356.766 - 84.852);

/**
 * P.835-6 section 1 mean annual global reference atmosphere at geometric height 0-100 km.
 * Water vapour: rho0 exp(-h/2) (scale height 2 km), floored at a volume mixing ratio of 2e-6 (e = 2e-6 P),
 * as the SG3 rev 8.3.0 P.676 worksheets apply. `surfaceWaterVapourDensityGm3` is required (no hidden default;
 * the Recommendation's global mean is 7.5 g/m^3).
 */
export function referenceAtmosphereP835(heightKm: number, surfaceWaterVapourDensityGm3: number): ReferenceAtmosphereSample {
  requireRange('heightKm', heightKm, 0, 100, 'km');
  requireNonNegative('surfaceWaterVapourDensityGm3', surfaceWaterVapourDensityGm3, 'g/m3');
  const h = heightKm;
  const hp = (6356.766 * h) / (6356.766 + h);
  let T: number;
  let P: number;
  if (hp <= 11) {
    T = 288.15 - 6.5 * hp;
    P = 1013.25 * (288.15 / T) ** (-34.1632 / 6.5);
  } else if (hp <= 20) {
    T = 216.65;
    P = 226.3226 * Math.exp((-34.1632 * (hp - 11)) / 216.65);
  } else if (hp <= 32) {
    T = 216.65 + (hp - 20);
    P = 54.7498 * (216.65 / T) ** 34.1632;
  } else if (hp <= 47) {
    T = 228.65 + 2.8 * (hp - 32);
    P = 8.680422 * (228.65 / T) ** (34.1632 / 2.8);
  } else if (hp <= 51) {
    T = 270.65;
    P = 1.109106 * Math.exp((-34.1632 * (hp - 47)) / 270.65);
  } else if (hp <= 71) {
    T = 270.65 - 2.8 * (hp - 51);
    P = 0.6694167 * (270.65 / T) ** (-34.1632 / 2.8);
  } else if (hp <= 84.852) {
    T = 214.65 - 2 * (hp - 71);
    P = 0.03956649 * (214.65 / T) ** (-34.1632 / 2);
  } else {
    // 86-100 km geometric. The geopotential top (84.852 km) maps to 86.000 km geometric (H_GEOPOTENTIAL_TOP_KM),
    // so this branch begins exactly where the previous one ends.
    T = h <= 91 ? 186.8673 : 263.1905 - 76.3232 * Math.sqrt(1 - ((h - 91) / 19.9429) ** 2);
    P = Math.exp(95.571899 - 4.011801 * h + 6.424731e-2 * h ** 2 - 4.78966e-4 * h ** 3 + 1.340543e-6 * h ** 4);
  }
  const rhoExp = surfaceWaterVapourDensityGm3 * Math.exp(-h / 2);
  const rhoFloor = (2e-6 * P * 216.7) / T;
  const rho = Math.max(rhoExp, rhoFloor);
  const e = vapourPressureHPa(rho, T);
  return { heightKm: h, temperatureK: T, pressureHPa: P, waterVapourDensityGm3: rho, vapourPressureHPa: e, dryPressureHPa: P - e };
}
export { H_GEOPOTENTIAL_TOP_KM as P835_GEOPOTENTIAL_TOP_GEOMETRIC_KM };

/** P.453 radio refractive index n = 1 + 1e-6 (77.6 Pd/T + 72 e/T + 3.75e5 e/T^2). */
export function radioRefractiveIndexP453(dryPressureHPa: number, vapourPressureHPa_: number, temperatureK: number): number {
  requireNonNegative('dryPressureHPa', dryPressureHPa, 'hPa');
  requireNonNegative('vapourPressureHPa', vapourPressureHPa_, 'hPa');
  requirePositive('temperatureK', temperatureK, 'K');
  const N =
    (77.6 * dryPressureHPa) / temperatureK + (72 * vapourPressureHPa_) / temperatureK + (3.75e5 * vapourPressureHPa_) / temperatureK ** 2;
  return 1 + N * 1e-6;
}

// ---------------------------------------------------------------------------------------------------------------
// Annex 1 section 2.2.1 slant path.

export interface SlantPathAnnex1Input {
  frequencyGHz: number;
  /** Apparent elevation angle at the lower station, degrees, [0, 90]. */
  elevationDeg: number;
  /** Lower station height above mean sea level, km, [0, 100). */
  lowerHeightKm: number;
  /** Upper end height, km, (lower, 100]. 100 means "to space" (top of the integration). */
  upperHeightKm: number;
  /** Surface water-vapour density for the P.835-6 profile, g/m^3 (global mean 7.5). */
  surfaceWaterVapourDensityGm3: number;
  /**
   * 'fixed': eq. 14-15 layers (thickness 1e-4 exp((i-1)/100) km, i = 1..922, top about 100.46 km); requires
   *          lowerHeightKm = 0 and upperHeightKm = 100 (meaning "the top of the 922 layers"). SG3 example A1a.
   * 'scaled': eq. 16a-d, layers iLower..iUpper-1 rescaled by m to span exactly lowerHeightKm..upperHeightKm.
   *          SG3 examples A1b. The two differ by about 1e-6 relative for a ground-to-space path.
   */
  layering: 'fixed' | 'scaled';
  /** Annex 1 Table 1 and Table 2 line data (`parseP676LineTables`, or `readP676LineTables` from `@thkruz/rftk/itu-tables-node`). Required. */
  lines: P676LineTables;
}

export interface SlantPathAnnex1Result {
  attenuationDb: number;
  /** Total ray bending, radians, positive (sum over boundaries of exit angle minus incidence angle). */
  bendingRad: number;
  iLower: number;
  iUpper: number;
  /** Layer thickness scale m, km (eq. 16c); 1e-4 when integrating from 0 km to 100 km. */
  m: number;
  layers: number;
}

const LN_E01 = Math.exp(0.01) - 1;

/** Annex 1 path inputs that do not depend on elevation: one prepared profile serves every elevation. */
export type SlantPathAnnex1ProfileInput = Omit<SlantPathAnnex1Input, 'elevationDeg'>;

/** A prepared Annex 1 layer stack (geometry, refractive index and specific attenuation per layer). */
export interface SlantPathAnnex1Profile {
  readonly frequencyGHz: number;
  readonly iLower: number;
  readonly iUpper: number;
  readonly m: number;
  readonly layers: number;
  /** Integrates eq. 13 and 17-19 along the ray for one apparent elevation, degrees, [0, 90]. */
  attenuationAt(elevationDeg: number): SlantPathAnnex1Result;
}

/**
 * P.676-13 Annex 1 eq. 14-16d layer stack with the P.835-6 profile and eq. 1 specific attenuation per layer.
 * The layer set, refractive indices and specific attenuations do not depend on elevation, so a caller that needs
 * many elevations at one frequency prepares once and integrates each ray with attenuationAt(). Results are
 * bit-identical to slantPathGasAttenuationP676Annex1 (which is implemented on top of this).
 * Complexity: up to 922 layers x 79 lines to prepare (~7e4 line evaluations); 922 layers per ray.
 */
export function prepareSlantPathP676Annex1(input: SlantPathAnnex1ProfileInput): SlantPathAnnex1Profile {
  const { frequencyGHz: f, lowerHeightKm: hl, upperHeightKm: hu } = input;
  const lines = validateP676LineTables(input.lines);
  requireRange('frequencyGHz', f, ...P676_FREQUENCY_RANGE_GHZ, 'GHz');
  requireRange('lowerHeightKm', hl, 0, 100, 'km');
  requireRange('upperHeightKm', hu, 0, 100, 'km');
  requireNonNegative('surfaceWaterVapourDensityGm3', input.surfaceWaterVapourDensityGm3, 'g/m3');
  if (!(hu > hl)) throw new RftkDomainError(`upperHeightKm (${hu}) must exceed lowerHeightKm (${hl})`);
  let iLower: number;
  let iUpper: number;
  let m: number;
  if (input.layering === 'fixed') {
    if (hl !== 0 || hu !== 100)
      throw new RftkDomainError(
        "layering 'fixed' integrates eq. 14-15 from 0 km to the top layer; use lowerHeightKm 0 and upperHeightKm 100, or 'scaled'",
      );
    iLower = 1;
    iUpper = 923;
    m = 1e-4;
  } else if (input.layering === 'scaled') {
    // eq. 16a, 16b
    iLower = Math.floor(100 * Math.log(1e4 * hl * LN_E01 + 1) + 1);
    iUpper = Math.ceil(100 * Math.log(1e4 * hu * LN_E01 + 1) + 1);
    // eq. 16c: rescale so the layers exactly span hl..hu
    let sum = 0;
    for (let i = iLower; i <= iUpper - 1; i++) sum += Math.exp((i - 1) / 100);
    m = (hu - hl) / sum;
  } else {
    throw new RftkDomainError(`unknown layering ${String(input.layering)}`);
  }

  // Layer geometry and atmosphere at mid-points.
  const n = iUpper - iLower;
  const thickness = new Float64Array(n);
  const radius = new Float64Array(n);
  const index = new Float64Array(n);
  const gamma = new Float64Array(n);
  let hBottom = hl;
  for (let k = 0; k < n; k++) {
    const d = m * Math.exp((iLower + k - 1) / 100);
    const mid = hBottom + d / 2;
    const atm = referenceAtmosphereP835(mid, input.surfaceWaterVapourDensityGm3);
    thickness[k] = d;
    radius[k] = 6371 + hBottom;
    index[k] = radioRefractiveIndexP453(atm.dryPressureHPa, atm.vapourPressureHPa, atm.temperatureK);
    gamma[k] = evaluateSpecificGas(
      {
        frequencyGHz: f,
        dryPressureHPa: atm.dryPressureHPa,
        temperatureK: atm.temperatureK,
        waterVapourDensityGm3: atm.waterVapourDensityGm3,
      },
      lines,
    ).totalDbPerKm;
    hBottom += d;
  }

  const fixedIUpper = iUpper;
  const fixedM = m;
  return {
    frequencyGHz: f,
    iLower,
    iUpper: fixedIUpper,
    m: fixedM,
    layers: n,
    attenuationAt(elevationDeg: number): SlantPathAnnex1Result {
      requireRange('elevationDeg', elevationDeg, 0, 90, 'deg');
      let beta = Math.PI / 2 - elevationDeg * DEG_TO_RAD; // incidence angle at the bottom of the first layer
      let attenuationDb = 0;
      let bendingRad = 0;
      for (let k = 0; k < n; k++) {
        const r = radius[k] as number;
        const d = thickness[k] as number;
        const cb = Math.cos(beta);
        const a = -r * cb + 0.5 * Math.sqrt(4 * r * r * cb * cb + 8 * r * d + 4 * d * d); // eq. 17
        const alpha = Math.asin((r / (r + d)) * Math.sin(beta)); // eq. 18b
        attenuationDb += a * (gamma[k] as number); // eq. 13
        if (k + 1 < n) {
          const sinNext = ((index[k] as number) / (index[k + 1] as number)) * Math.sin(alpha);
          if (!(sinNext <= 1)) {
            // Snell's law (eq. 19) has no real refraction angle: the ray reaching layer k + 2 from the denser layer k + 1
            // below it is totally reflected (trapped), so the straight-through integral of eq. 13 does not describe it.
            throw new RftkDomainError(
              `ray at elevation ${elevationDeg} deg cannot enter layer ${iLower + k + 1}: sin(beta) = ${sinNext} > 1 in eq. 19 (total reflection; the P.676 Annex 1 ray model is undefined for this profile and elevation)`,
            );
          }
          const next = Math.asin(sinNext); // eq. 19
          bendingRad += next - alpha;
          beta = next;
        }
      }
      return { attenuationDb, bendingRad, iLower, iUpper: fixedIUpper, m: fixedM, layers: n };
    },
  };
}

/**
 * P.676-13 Annex 1 eq. 13-19 and 16a-d. Layer i (1-based) has thickness m exp((i-1)/100) km. Integration covers
 * layers iLower .. iUpper-1. Complexity: up to 922 layers x 79 lines (~7e4 line evaluations); about a
 * millisecond in V8. Negative apparent elevation (section 2.2.2) throws here; see slantPathGasAttenuationP676Annex1NegativeElevation. For many
 * elevations at one frequency, use prepareSlantPathP676Annex1.
 */
export function slantPathGasAttenuationP676Annex1(input: SlantPathAnnex1Input): SlantPathAnnex1Result {
  requireRange('elevationDeg', input.elevationDeg, 0, 90, 'deg');
  const { elevationDeg, ...profileInput } = input;
  return prepareSlantPathP676Annex1(profileInput).attenuationAt(elevationDeg);
}

// ---------------------------------------------------------------------------------------------------------------
// Annex 2 instantaneous slant-path approximation.

export interface SlantPathAnnex2Input {
  frequencyGHz: number;
  /** Elevation angle, degrees, [5, 90]. */
  elevationDeg: number;
  /** Total surface pressure Ps, hPa. */
  surfacePressureHPa: number;
  surfaceTemperatureK: number;
  surfaceWaterVapourDensityGm3: number;
  /** Annex 1 line data, needed for gamma_o and gamma_w (eq. 30, 36). Required. */
  lines: P676LineTables;
  /** Parsed Part 1 h0 coefficient file (`parseP676H0Table`, or `readP676H0Table` from `@thkruz/rftk/itu-tables-node`). Required. */
  h0Table: P676H0Table;
}

export interface SlantPathAnnex2Result {
  attenuationDb: number;
  oxygenZenithDb: number;
  waterVapourZenithDb: number;
  oxygenEquivalentHeightKm: number;
  waterVapourEquivalentHeightKm: number;
  oxygenSpecificDbPerKm: number;
  waterVapourSpecificDbPerKm: number;
  vapourPressureHPa: number;
  dryPressureHPa: number;
}

/** Annex 2 domain: 1-350 GHz, 5-90 deg. */
export const P676_ANNEX2_FREQUENCY_RANGE_GHZ = [1, 350] as const;
export const P676_ANNEX2_ELEVATION_RANGE_DEG = [5, 90] as const;

const HW_LINES = [
  [22.23508, 2.6846, 2.7649],
  [183.310087, 5.8905, 4.9219],
  [325.152888, 2.981, 3.0748],
] as const;

/**
 * P.676-13 Annex 2: oxygen (section 1.1, eq. 30-31) and water vapour (section 2.1, eq. 36-37) zenith attenuation
 * from surface conditions, mapped to elevation by 1/sin(theta). The h0 coefficients are linearly interpolated
 * in frequency between the Part 1 table entries (0.5 GHz grid in the published file); both the line
 * tables and the h0 file are caller-supplied.
 */
export function slantPathGasAttenuationP676Annex2(input: SlantPathAnnex2Input): SlantPathAnnex2Result {
  const f = input.frequencyGHz;
  requireRange('frequencyGHz', f, ...P676_ANNEX2_FREQUENCY_RANGE_GHZ, 'GHz');
  requireRange('elevationDeg', input.elevationDeg, ...P676_ANNEX2_ELEVATION_RANGE_DEG, 'deg');
  requirePositive('surfacePressureHPa', input.surfacePressureHPa, 'hPa');
  requirePositive('surfaceTemperatureK', input.surfaceTemperatureK, 'K');
  requireNonNegative('surfaceWaterVapourDensityGm3', input.surfaceWaterVapourDensityGm3, 'g/m3');
  const T = input.surfaceTemperatureK;
  const rho = input.surfaceWaterVapourDensityGm3;
  const e = vapourPressureHPa(rho, T);
  const p = input.surfacePressureHPa - e;
  if (!(p >= 0)) throw new RftkDomainError('vapour pressure exceeds surface pressure');
  const g = specificGasAttenuationP676({
    frequencyGHz: f,
    dryPressureHPa: p,
    temperatureK: T,
    waterVapourDensityGm3: rho,
    lines: input.lines,
  });
  const [a0, b0, c0, d0] = interpolateFrequencyTable(validateP676H0Table(input.h0Table), f, P676_H0_TABLE_SPEC) as [
    number,
    number,
    number,
    number,
  ];
  const h0 = a0 + b0 * T + c0 * input.surfacePressureHPa + d0 * rho; // eq. 31 (total pressure)
  let hw = 5.6585e-5 * f + 1.8348; // eq. 37
  for (const [fi, ai, bi] of HW_LINES) hw += ai / ((f - fi) ** 2 + bi);
  const ao = g.oxygenDbPerKm * h0;
  const aw = g.waterVapourDbPerKm * hw;
  const s = Math.sin(input.elevationDeg * DEG_TO_RAD);
  requireFinite('attenuation', ao + aw);
  return {
    attenuationDb: (ao + aw) / s,
    oxygenZenithDb: ao,
    waterVapourZenithDb: aw,
    oxygenEquivalentHeightKm: h0,
    waterVapourEquivalentHeightKm: hw,
    oxygenSpecificDbPerKm: g.oxygenDbPerKm,
    waterVapourSpecificDbPerKm: g.waterVapourDbPerKm,
    vapourPressureHPa: e,
    dryPressureHPa: p,
  };
}
