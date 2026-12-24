/**
 * Geostationary geometry seen from a site on the WGS 84 ellipsoid, and the noise that one geostationary network adds to
 * another (ITU Radio Regulations, edition of 2024, Appendix 8). Angles in degrees, longitudes east positive.
 *
 * Whether two networks have to coordinate is a regulatory decision, and its limits stay with the caller. The reference
 * pattern of Appendix 8, Annex 3 is that of `f699ReferencePatternDbi` between 1 and 70 GHz.
 */
import { angularSeparationDeg } from '../antenna/pointing';
import { BOLTZMANN_J_PER_K, DEG_TO_RAD } from '../core/constants';
import { requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';

/**
 * Radius of the geostationary orbit from the center of the Earth, m: (GM / omega^2)^(1/3) with the WGS 84 values
 * GM = 3.986004418e14 m^3/s^2 and omega = 7.292115e-5 rad/s, rounded to 10 m. Derivation:
 * docs/validation/derivations.md#geostationary-geometry.
 */
export const GEOSTATIONARY_ORBIT_RADIUS_M = 42_164_170;

/** WGS 84 semi-major axis, m, and first eccentricity squared. */
const WGS84_A_M = 6_378_137;
const WGS84_E2 = 6.694379990141e-3;

/** A site on the Earth, WGS 84. */
export interface GeostationarySite {
  /** Geodetic latitude, degrees, -90 to 90. */
  latitudeDeg: number;
  /** Longitude, degrees, east positive. */
  longitudeDeg: number;
  /** Height over the ellipsoid, m. Default 0. */
  heightM?: number;
}

type Vector = readonly [number, number, number];

const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Local east, north and up, and the vector from the site to the satellite in m, all Earth-fixed. */
function siteFrame(site: GeostationarySite, satelliteLongitudeDeg: number): { east: Vector; north: Vector; up: Vector; path: Vector } {
  const heightM = site.heightM ?? 0;
  requireRange('latitudeDeg', site.latitudeDeg, -90, 90, 'deg');
  requireFinite('longitudeDeg', site.longitudeDeg);
  requireFinite('heightM', heightM);
  requireFinite('satelliteLongitudeDeg', satelliteLongitudeDeg);
  const lat = site.latitudeDeg * DEG_TO_RAD;
  // Only the difference of the longitudes counts, so the site is put on the x-z plane.
  const dLon = (satelliteLongitudeDeg - site.longitudeDeg) * DEG_TO_RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const normalM = WGS84_A_M / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  return {
    east: [0, 1, 0],
    north: [-sinLat, 0, cosLat],
    up: [cosLat, 0, sinLat],
    path: [
      GEOSTATIONARY_ORBIT_RADIUS_M * Math.cos(dLon) - (normalM + heightM) * cosLat,
      GEOSTATIONARY_ORBIT_RADIUS_M * Math.sin(dLon),
      -(normalM * (1 - WGS84_E2) + heightM) * sinLat,
    ],
  };
}

/**
 * Azimuth (true, 0 to 360), elevation and slant range (m) of a geostationary satellite. The elevation is geometric, with
 * no refraction, and negative when the satellite is below the horizontal plane.
 */
export function geostationaryLookAngles(
  site: GeostationarySite,
  satelliteLongitudeDeg: number,
): { azimuthDeg: number; elevationDeg: number; rangeM: number } {
  const { east, north, up, path } = siteFrame(site, satelliteLongitudeDeg);
  const e = dot(path, east);
  const n = dot(path, north);
  const u = dot(path, up);
  const azimuthDeg = Math.atan2(e, n) / DEG_TO_RAD;
  return {
    azimuthDeg: azimuthDeg < 0 ? azimuthDeg + 360 : azimuthDeg,
    elevationDeg: Math.atan2(u, Math.hypot(e, n)) / DEG_TO_RAD,
    rangeM: Math.hypot(e, n, u),
  };
}

/**
 * Topocentric angle between two geostationary satellites: the angle at the site, which is the off-axis angle at a dish
 * pointed at one of them. It is usually a little larger than their difference in longitude. Appendix 8, Annex 1
 * gives the same angle for a spherical Earth. Station-keeping tolerances are for the caller to take off.
 */
export function geostationaryTopocentricSeparationDeg(
  site: GeostationarySite,
  satelliteLongitude1Deg: number,
  satelliteLongitude2Deg: number,
): number {
  const a = geostationaryLookAngles(site, satelliteLongitude1Deg);
  const b = geostationaryLookAngles(site, satelliteLongitude2Deg);
  return angularSeparationDeg({
    azimuth1Deg: a.azimuthDeg,
    elevation1Deg: a.elevationDeg,
    azimuth2Deg: b.azimuthDeg,
    elevation2Deg: b.elevationDeg,
  });
}

/**
 * Skew of a linearly polarized signal at a site: the angle about the line of sight between the local vertical plane and
 * the plane of the Earth's axis, -180 to 180. It is for a satellite whose vertical polarization is parallel to that axis.
 * From the northern hemisphere it is positive for a satellite to the east. From the southern hemisphere its size is over 90.
 *
 * The usual atan(sin(dLon) / tan(latitude)) takes the satellite as infinitely far away; this does not. Throws where the
 * satellite is at the zenith, because no vertical plane is defined there.
 */
export function geostationaryPolarizationSkewDeg(site: GeostationarySite, satelliteLongitudeDeg: number): number {
  const { up, path } = siteFrame(site, satelliteLongitudeDeg);
  const range = Math.hypot(...path);
  const d: Vector = [path[0] / range, path[1] / range, path[2] / range];
  const alongUp = dot(up, d);
  requireRange('sine of the elevation', alongUp, -1, 1 - 1e-14, '');
  // Both the vertical and the axis (0, 0, 1), seen along the line of sight.
  const cosine = up[2] - alongUp * d[2];
  const sine = up[0] * d[1] - up[1] * d[0];
  return Math.atan2(sine, cosine) / DEG_TO_RAD;
}

/**
 * Rise of the noise temperature of a receiver caused by an interfering emission, K: Appendix 8 equations (1) for a
 * satellite and (2) for an earth station, `p g g' / (k l)`. The gains are those of the sending antenna toward the receiver
 * and of the receiving antenna toward the sender. It assumes the same power density over the whole wanted band.
 */
export function interferingEmissionNoiseRiseK(params: {
  /** Power density delivered to the sending antenna, dBW/Hz. */
  powerDensityDbWPerHz: number;
  transmitGainDbi: number;
  receiveGainDbi: number;
  /** Free-space loss, dB. */
  pathLossDb: number;
}): number {
  requireFinite('powerDensityDbWPerHz', params.powerDensityDbWPerHz);
  requireFinite('transmitGainDbi', params.transmitGainDbi);
  requireFinite('receiveGainDbi', params.receiveGainDbi);
  requireFinite('pathLossDb', params.pathLossDb);
  const receivedDbWPerHz = params.powerDensityDbWPerHz + params.transmitGainDbi + params.receiveGainDbi - params.pathLossDb;
  return 10 ** (receivedDbWPerHz / 10) / BOLTZMANN_J_PER_K;
}

/**
 * Rise of the equivalent noise temperature of a whole satellite link through a simple frequency-changing transponder, K, at
 * the output of the receiving antenna of the earth station: `gamma dTs / Yu + dTe / Yd` (Appendix 8 equation (3), with the
 * polarization isolation of section 2.2.3). Divide by the equivalent noise temperature of that link for the relative rise.
 */
export function equivalentLinkNoiseRiseK(params: {
  /** Rise at the satellite, K. */
  satelliteRiseK: number;
  /** Rise at the earth station, K. */
  earthStationRiseK: number;
  /** Transmission gain gamma from the satellite's to the earth station's receiving antenna output, a power ratio, usually under 1. */
  transmissionGain: number;
  /** Polarization isolation factors, power ratios. Default 1. */
  uplinkIsolation?: number;
  downlinkIsolation?: number;
}): number {
  const { satelliteRiseK, earthStationRiseK, transmissionGain, uplinkIsolation = 1, downlinkIsolation = 1 } = params;
  requireNonNegative('satelliteRiseK', satelliteRiseK, 'K');
  requireNonNegative('earthStationRiseK', earthStationRiseK, 'K');
  requireNonNegative('transmissionGain', transmissionGain, '');
  requirePositive('uplinkIsolation', uplinkIsolation, '');
  requirePositive('downlinkIsolation', downlinkIsolation, '');
  return (transmissionGain * satelliteRiseK) / uplinkIsolation + earthStationRiseK / downlinkIsolation;
}
