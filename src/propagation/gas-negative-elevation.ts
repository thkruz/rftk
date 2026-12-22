/**
 * Gas attenuation along a path with a negative apparent elevation angle, ITU-R P.676-13 (08/2022) Annex 1
 * section 2.2.2 (equation 20 and the two-path decomposition below it).
 *
 * From an elevated earth station that looks below the local horizontal, the ray first descends to a minimum grazing
 * height h_g and then ascends to space. The Recommendation sums Path 1 (virtual station at h_g to the actual station,
 * apparent elevation 0 deg at h_g) and Path 2 (virtual station at h_g to the top of the atmosphere, apparent
 * elevation 0 deg at h_g), each evaluated with the section 2.2.1 layering (equations 13 to 19, 16a to 16d).
 * The atmosphere is the P.835-6 mean annual global reference profile with P.453 refractivity, as in
 * slantPathGasAttenuationP676Annex1.
 */
import { DEG_TO_RAD } from '../core/constants';
import { RftkDomainError, requireRange } from '../core/validate';
import { radioRefractiveIndexP453, referenceAtmosphereP835, slantPathGasAttenuationP676Annex1 } from './gas';
import type { P676LineTables } from './p676-13-line-tables';

const EARTH_RADIUS_KM = 6371;

export interface GrazingHeightInput {
  /** Earth-station height above mean sea level, km, (0, 100). */
  stationHeightKm: number;
  /** Apparent elevation angle at the station, degrees, [-90, 0]. */
  elevationDeg: number;
  /** Surface water-vapour density for the P.835-6 profile, g/m^3. */
  surfaceWaterVapourDensityGm3: number;
}

function refractiveRadiusKm(heightKm: number, rho: number): number {
  const atm = referenceAtmosphereP835(heightKm, rho);
  return radioRefractiveIndexP453(atm.dryPressureHPa, atm.vapourPressureHPa, atm.temperatureK) * (EARTH_RADIUS_KM + heightKm);
}

/**
 * Minimum grazing height h_g (km) of a ray leaving a station at `stationHeightKm` with a non-positive apparent
 * elevation: the root of n(h) (R + h) = n(h1) (R + h1) cos(elevation) (equation 20, sin(zenith) = cos(elevation)),
 * R = 6371 km, found by bisection (n(h) (R + h) increases with height in the reference profile). Throws when the root
 * is below the surface (the ray meets the Earth). At zero elevation the grazing height is the station height.
 */
export function grazingHeightP676(input: GrazingHeightInput): number {
  const { stationHeightKm: h1, elevationDeg: el, surfaceWaterVapourDensityGm3: rho } = input;
  requireRange('stationHeightKm', h1, 0, 100, 'km');
  requireRange('elevationDeg', el, -90, 0, 'deg');
  const target = refractiveRadiusKm(h1, rho) * Math.cos(el * DEG_TO_RAD);
  if (refractiveRadiusKm(0, rho) > target)
    throw new RftkDomainError(`the ray from ${h1} km at ${el} deg meets the Earth surface (grazing height below 0 km)`);
  let lo = 0;
  let hi = h1;
  for (let i = 0; i < 200 && hi - lo > 1e-13; i++) {
    const mid = 0.5 * (lo + hi);
    if (refractiveRadiusKm(mid, rho) < target) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

export interface NegativeElevationGasInput {
  frequencyGHz: number;
  /** Earth-station height above mean sea level, km, (0, 100). */
  stationHeightKm: number;
  /** Apparent elevation angle at the station, degrees, [-90, 0). Zero is the limiting case, see the result. */
  elevationDeg: number;
  /** Surface water-vapour density for the P.835-6 profile, g/m^3 (global mean 7.5). */
  surfaceWaterVapourDensityGm3: number;
  /** Annex 1 Table 1 and Table 2 line data. Required. */
  lines: P676LineTables;
}

export interface NegativeElevationGasResult {
  /** Path 1 plus Path 2, dB. */
  attenuationDb: number;
  /** Path 1: grazing height to the station, dB. */
  path1Db: number;
  /** Path 2: grazing height to 100 km, dB. */
  path2Db: number;
  grazingHeightKm: number;
}

/**
 * P.676-13 Annex 1 section 2.2.2: gas attenuation for a negative apparent elevation angle at an elevated earth
 * station, as Path 1 + Path 2 about the grazing height of equation 20 (see the module comment). Each leg is the
 * section 2.2.1 'scaled' layering at 0 deg apparent elevation from the grazing height. The top of the atmosphere is
 * 100 km. When the grazing height equals the station height (elevation 0), Path 1 is empty. Throws for a ray that meets
 * the Earth. Equations 16a to 16d are flagged in the Recommendation as less accurate for paths shorter than 50
 * layers; that note applies to Path 1 for stations a few metres above the grazing height.
 */
export function slantPathGasAttenuationP676Annex1NegativeElevation(input: NegativeElevationGasInput): NegativeElevationGasResult {
  const { frequencyGHz, stationHeightKm: h1, elevationDeg, surfaceWaterVapourDensityGm3, lines } = input;
  requireRange('elevationDeg', elevationDeg, -90, 0, 'deg');
  const hg = grazingHeightP676({ stationHeightKm: h1, elevationDeg, surfaceWaterVapourDensityGm3 });
  const leg = (lowerHeightKm: number, upperHeightKm: number): number =>
    slantPathGasAttenuationP676Annex1({
      frequencyGHz,
      elevationDeg: 0,
      lowerHeightKm,
      upperHeightKm,
      surfaceWaterVapourDensityGm3,
      layering: 'scaled',
      lines,
    }).attenuationDb;
  const path1Db = h1 > hg ? leg(hg, h1) : 0;
  const path2Db = leg(hg, 100);
  return { attenuationDb: path1Db + path2Db, path1Db, path2Db, grazingHeightKm: hg };
}
