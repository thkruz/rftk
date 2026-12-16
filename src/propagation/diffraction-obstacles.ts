/**
 * Diffraction over isolated obstacles and over a general terrestrial path, ITU-R P.526-16 section 4:
 * the single knife edge (section 4.1, equations 26 to 31), the Fresnel integrals (section 2.7, equation 7),
 * the Bullington construction (section 4.5.1, equations 49 to 57) and the complete delta-Bullington method
 * (section 4.5.2, equations 58 to 66).
 *
 * Units follow the Recommendation: profile distances in km, heights in m, wavelength in m, effective Earth radius in km.
 * The effective Earth radius is a required input with no default. The spherical-Earth term of equation 66 is the
 * existing `smoothEarthDiffractionLossDb` (section 3.2), called unchanged. Sections 4.2 to 4.4 (rounded obstacle, double
 * edges, multiple cylinders) and 4.6 (slant path) are not implemented here.
 */
import { SPEED_OF_LIGHT_M_PER_S } from '../core/constants';
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { type SmoothEarthParams, smoothEarthDiffractionLossDb } from './smooth-earth';

/** J(nu) is zero for nu at or below this value (section 4.1 after equation 31; section 4.5.1 after equation 52). */
export const KNIFE_EDGE_NU_LIMIT = -0.78;

// 16-point Gauss-Legendre nodes and weights on [-1, 1] (symmetric halves).
const GL_X = [
  0.0950125098376374, 0.2816035507792589, 0.4580167776572274, 0.6178762444026438, 0.755404408355003, 0.8656312023878318, 0.9445750230732326,
  0.9894009349916499,
];
const GL_W = [
  0.1894506104550685, 0.1826034150449236, 0.1691565193950025, 0.1495959888165767, 0.1246289712555339, 0.0951585116824928,
  0.0622535239386479, 0.0271524594117541,
];

/**
 * Fresnel cosine and sine integrals C(x) and S(x), P.526-16 equations 7a and 7b, by composite 16-point Gauss-Legendre
 * quadrature of cos(pi s^2 / 2) and sin(pi s^2 / 2) over panels of width at most 0.125 (error far below 1e-12 for |x| <= 100).
 */
export function fresnelIntegralsCS(x: number): { c: number; s: number } {
  requireFinite('x', x);
  const ax = Math.abs(x);
  if (ax > 100) throw new RftkDomainError(`|x| = ${ax} exceeds the supported range 100 of the quadrature`);
  const panels = Math.max(1, Math.ceil(ax / 0.125));
  const w = ax / panels;
  let c = 0;
  let s = 0;
  for (let p = 0; p < panels; p++) {
    const mid = (p + 0.5) * w;
    for (let k = 0; k < GL_X.length; k++) {
      const off = 0.5 * w * (GL_X[k] as number);
      const wt = 0.5 * w * (GL_W[k] as number);
      for (const t of [mid - off, mid + off]) {
        const arg = (Math.PI / 2) * t * t;
        c += wt * Math.cos(arg);
        s += wt * Math.sin(arg);
      }
    }
  }
  return x < 0 ? { c: -c, s: -s } : { c, s };
}

/**
 * Diffraction parameter nu of a knife edge, P.526-16 equation 26: nu = h sqrt(2 / lambda (1/d1 + 1/d2)).
 * h is the height of the edge above the straight line joining the path ends (negative below it); h, d1, d2 and the
 * wavelength must be in the same unit.
 */
export function knifeEdgeNu(params: { heightM: number; distance1M: number; distance2M: number; wavelengthM: number }): number {
  requireFinite('heightM', params.heightM);
  requirePositive('distance1M', params.distance1M, 'm');
  requirePositive('distance2M', params.distance2M, 'm');
  requirePositive('wavelengthM', params.wavelengthM, 'm');
  return params.heightM * Math.sqrt((2 / params.wavelengthM) * (1 / params.distance1M + 1 / params.distance2M));
}

/**
 * Knife-edge loss J(nu) in dB, P.526-16 equation 30, from the Fresnel integrals of equation 7:
 * J = -20 log10( sqrt((1 - C(nu) - S(nu))^2 + (C(nu) - S(nu))^2) / 2 ). Valid for any real nu.
 */
export function knifeEdgeLossExactDb(nu: number): number {
  requireFinite('nu', nu);
  const { c, s } = fresnelIntegralsCS(nu);
  const re = 1 - c - s;
  const im = c - s;
  return -20 * Math.log10(Math.sqrt(re * re + im * im) / 2);
}

/**
 * Knife-edge loss J(nu) in dB, P.526-16 equation 31 for nu greater than -0.78: 6.9 + 20 log10( sqrt((nu - 0.1)^2 + 1) +
 * nu - 0.1 ); zero otherwise, as sections 4.1 and 4.5.1 state.
 */
export function knifeEdgeLossDb(nu: number): number {
  requireFinite('nu', nu);
  if (!(nu > KNIFE_EDGE_NU_LIMIT)) return 0;
  const v = nu - 0.1;
  return 6.9 + 20 * Math.log10(Math.sqrt(v * v + 1) + v);
}

/** Terrain profile of P.526-16 section 4.5: distances from the first terminal (km, first 0) and ground heights (m amsl). */
export interface DiffractionProfile {
  /** Distance of each point from the first terminal, km. Strictly increasing, first point 0, at least 3 points. */
  distancesKm: readonly number[];
  /** Terrain height of each point, m above sea level. The first and last are the terrain under the antennas. */
  heightsM: readonly number[];
}

export interface BullingtonParams {
  profile: DiffractionProfile;
  /** Transmitter antenna height above its ground (profile point 1), m. */
  transmitterHeightM: number;
  /** Receiver antenna height above its ground (profile point n), m. */
  receiverHeightM: number;
  frequencyHz: number;
  /** Effective Earth radius r_e, km. Required: no default is supplied (C_e = 1 / r_e). */
  effectiveEarthRadiusKm: number;
}

export interface BullingtonResult {
  /** True when S_tim < S_tr (section 4.5.1, case 1). */
  lineOfSight: boolean;
  /** Knife-edge loss of the Bullington point L_uc, dB (equations 52 or 56). */
  knifeEdgeLossDb: number;
  /** Bullington diffraction loss L_b, dB (equation 57). */
  lossDb: number;
}

function checkProfile(p: DiffractionProfile): void {
  const n = p.distancesKm.length;
  if (n < 3 || p.heightsM.length !== n) {
    throw new RftkDomainError('profile needs at least 3 points and equal distance and height counts');
  }
  for (let i = 0; i < n; i++) {
    requireFinite('profile distance', p.distancesKm[i] as number);
    requireFinite('profile height', p.heightsM[i] as number);
    if (i > 0 && !((p.distancesKm[i] as number) > (p.distancesKm[i - 1] as number))) {
      throw new RftkDomainError('profile distances must be strictly increasing');
    }
  }
  if (p.distancesKm[0] !== 0) throw new RftkDomainError('profile must start at distance 0 km');
}

/**
 * Bullington diffraction loss for a profile, P.526-16 section 4.5.1 (equations 49 to 57), with the intermediate points
 * i = 2 to n - 1. h_ts and h_rs are the terminal heights above sea level (ground height plus antenna height).
 */
export function bullingtonDiffractionLoss(params: BullingtonParams): BullingtonResult {
  checkProfile(params.profile);
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  requirePositive('effectiveEarthRadiusKm', params.effectiveEarthRadiusKm, 'km');
  requireFinite('transmitterHeightM', params.transmitterHeightM);
  requireFinite('receiverHeightM', params.receiverHeightM);
  if (params.transmitterHeightM < 0 || params.receiverHeightM < 0) {
    throw new RftkDomainError('antenna heights above ground must be >= 0');
  }
  const dd = params.profile.distancesKm;
  const hh = params.profile.heightsM;
  const n = dd.length;
  const d = dd[n - 1] as number;
  const hts = (hh[0] as number) + params.transmitterHeightM;
  const hrs = (hh[n - 1] as number) + params.receiverHeightM;
  const ce = 1 / params.effectiveEarthRadiusKm;
  const lambda = SPEED_OF_LIGHT_M_PER_S / params.frequencyHz;

  let sTim = Number.NEGATIVE_INFINITY;
  for (let i = 1; i < n - 1; i++) {
    const di = dd[i] as number;
    const s = ((hh[i] as number) + 500 * ce * di * (d - di) - hts) / di; // eq. 49
    if (s > sTim) sTim = s;
  }
  const sTr = (hrs - hts) / d; // eq. 50
  let lUc: number;
  const lineOfSight = sTim < sTr;
  if (lineOfSight) {
    let numax = Number.NEGATIVE_INFINITY;
    for (let i = 1; i < n - 1; i++) {
      const di = dd[i] as number;
      const nu =
        ((hh[i] as number) + 500 * ce * di * (d - di) - (hts * (d - di) + hrs * di) / d) *
        Math.sqrt((0.002 * d) / (lambda * di * (d - di))); // eq. 51
      if (nu > numax) numax = nu;
    }
    lUc = knifeEdgeLossDb(numax); // eq. 52
  } else {
    let sRim = Number.NEGATIVE_INFINITY;
    for (let i = 1; i < n - 1; i++) {
      const di = dd[i] as number;
      const s = ((hh[i] as number) + 500 * ce * di * (d - di) - hrs) / (d - di); // eq. 53
      if (s > sRim) sRim = s;
    }
    const db = (hrs - hts + sRim * d) / (sTim + sRim); // eq. 54
    const nub = (hts + sTim * db - (hts * (d - db) + hrs * db) / d) * Math.sqrt((0.002 * d) / (lambda * db * (d - db))); // eq. 55
    lUc = knifeEdgeLossDb(nub); // eq. 56
  }
  const lossDb = lUc + (1 - Math.exp(-lUc / 6)) * (10 + 0.02 * d); // eq. 57
  return { lineOfSight, knifeEdgeLossDb: lUc, lossDb };
}

/** Spherical-Earth inputs of equation 66 other than the path geometry (the antenna heights come from the method). */
export type DeltaBullingtonSmoothEarth = Omit<
  SmoothEarthParams,
  'frequencyHz' | 'distanceKm' | 'antenna1HeightM' | 'antenna2HeightM' | 'effectiveEarthRadiusKm' | 'kFactor'
>;

export interface DeltaBullingtonParams extends BullingtonParams {
  /** Polarization, ground electrical characteristics and frequency for the section 3.2 term. */
  smoothEarth: DeltaBullingtonSmoothEarth;
}

export interface DeltaBullingtonResult {
  /** Bullington loss of the actual profile L_ba, dB. */
  actualBullingtonDb: number;
  /** Bullington loss of the smooth path L_bs, dB. */
  smoothBullingtonDb: number;
  /** Spherical-Earth loss L_sph, dB. */
  sphericalEarthDb: number;
  /** Effective smooth-surface heights at the terminals h_st and h_sr, m amsl. */
  smoothSurfaceHeightsM: { transmitter: number; receiver: number };
  /** L = L_ba + max(L_sph - L_bs, 0), dB (equation 66). */
  lossDb: number;
}

/**
 * Diffraction loss for a general terrestrial path, P.526-16 section 4.5.2 (delta-Bullington, equations 58 to 66).
 * The spherical-Earth loss uses `smoothEarthDiffractionLossDb` (section 3.2, equation 25) with the antenna heights
 * h'_ts and h'_rs above the fitted smooth surface (equations 64 and 65), so its limits (f >= 10 MHz, K <= 1, at least
 * one height above zero) apply.
 */
export function deltaBullingtonDiffractionLoss(params: DeltaBullingtonParams): DeltaBullingtonResult {
  const ba = bullingtonDiffractionLoss(params);
  const dd = params.profile.distancesKm;
  const hh = params.profile.heightsM;
  const n = dd.length;
  const d = dd[n - 1] as number;
  const hts = (hh[0] as number) + params.transmitterHeightM;
  const hrs = (hh[n - 1] as number) + params.receiverHeightM;

  let v1 = 0;
  let v2 = 0;
  for (let i = 1; i < n; i++) {
    const di = dd[i] as number;
    const dm = dd[i - 1] as number;
    const hi = hh[i] as number;
    const hm = hh[i - 1] as number;
    v1 += (di - dm) * (hi + hm); // eq. 58
    v2 += (di - dm) * (hi * (2 * di + dm) + hm * (di + 2 * dm)); // eq. 59
  }
  const hstip = (2 * v1 * d - v2) / (d * d); // eq. 60a
  const hsrip = (v2 - v1 * d) / (d * d); // eq. 60b

  let hobs = Number.NEGATIVE_INFINITY;
  let aobt = Number.NEGATIVE_INFINITY;
  let aobr = Number.NEGATIVE_INFINITY;
  for (let i = 1; i < n - 1; i++) {
    const di = dd[i] as number;
    const hobi = (hh[i] as number) - (hts * (d - di) + hrs * di) / d; // eq. 61d
    hobs = Math.max(hobs, hobi); // eq. 61a
    aobt = Math.max(aobt, hobi / di); // eq. 61b
    aobr = Math.max(aobr, hobi / (d - di)); // eq. 61c
  }
  let hstp: number;
  let hsrp: number;
  if (hobs <= 0) {
    hstp = hstip; // eq. 62a
    hsrp = hsrip; // eq. 62b
  } else {
    const gt = aobt / (aobt + aobr); // eq. 62e
    const gr = aobr / (aobt + aobr); // eq. 62f
    hstp = hstip - hobs * gt; // eq. 62c
    hsrp = hsrip - hobs * gr; // eq. 62d
  }
  const hst = Math.min(hstp, hh[0] as number); // eq. 63a, 63b
  const hsr = Math.min(hsrp, hh[n - 1] as number); // eq. 63c, 63d
  const h1p = hts - hst; // eq. 64a
  const h2p = hrs - hsr; // eq. 64b

  const bs = bullingtonDiffractionLoss({
    ...params,
    profile: { distancesKm: dd, heightsM: hh.map(() => 0) },
    transmitterHeightM: h1p,
    receiverHeightM: h2p,
  });
  // The smooth-path Bullington construction takes antenna heights above a flat zero profile: the terminal heights are
  // h'_ts and h'_rs in masl (equations 64a, 64b with all h_i set to zero), which are the antenna heights above ground.
  const sph = smoothEarthDiffractionLossDb({
    ...params.smoothEarth,
    frequencyHz: params.frequencyHz,
    distanceKm: d,
    antenna1HeightM: h1p, // eq. 65a
    antenna2HeightM: h2p, // eq. 65b
    effectiveEarthRadiusKm: params.effectiveEarthRadiusKm,
  });
  const lossDb = ba.lossDb + Math.max(sph - bs.lossDb, 0); // eq. 66
  return {
    actualBullingtonDb: ba.lossDb,
    smoothBullingtonDb: bs.lossDb,
    sphericalEarthDb: sph,
    smoothSurfaceHeightsM: { transmitter: hst, receiver: hsr },
    lossDb,
  };
}
