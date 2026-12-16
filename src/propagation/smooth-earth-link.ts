/**
 * Basic transmission loss of a terrestrial link over a smooth spherical Earth: free-space loss plus the P.526-16
 * section 3.2 diffraction loss, the composition ITU-R P.452-18 uses for the diffraction mechanism,
 * L_bd50 = L_bfsg + L_d50 (equation 43, with the gaseous term A_g left to the caller). The diffraction loss of P.526-16
 * section 3.2 is by definition relative to free space ("dB relative to free-space loss"), so the sum holds on both
 * sides of the radio horizon: inside the marginal line-of-sight distance (equation 21) the diffraction term is zero when
 * the first Fresnel zone is clear and ramps up by equation 25; beyond it the first-term loss of section 3.1.1 applies.
 *
 * The effective Earth radius factor k is a required input with no default (radius = k x 6371 km). Terrain, clutter,
 * gaseous absorption, rain and the time percentage of P.452 are not modelled.
 */
import { freeSpacePathLossDb } from '../core/fundamentals';
import { requirePositive } from '../core/validate';
import { SMOOTH_EARTH_GEOMETRIC_RADIUS_KM, type SmoothEarthParams, smoothEarthDiffractionLossDb } from './smooth-earth';

export type SmoothEarthLinkParams = Omit<SmoothEarthParams, 'effectiveEarthRadiusKm' | 'kFactor'> & {
  /** Effective Earth radius factor k, > 0. Required: no default is supplied. */
  effectiveEarthRadiusFactor: number;
};

export interface SmoothEarthLinkLoss {
  /** Free-space basic transmission loss over the path distance, dB (ITU-R P.525-5, 20 log10(4 pi d / lambda)). */
  freeSpaceDb: number;
  /** P.526-16 section 3.2 diffraction loss relative to free space, dB. */
  diffractionDb: number;
  /** freeSpaceDb + diffractionDb, dB. */
  totalDb: number;
  /** True when the distance is at or beyond the marginal line-of-sight distance d_los (P.526-16 equation 21). */
  beyondHorizon: boolean;
}

/** Smooth-Earth basic transmission loss: free space plus P.526-16 section 3.2 diffraction (P.452-18 eq. 43 composition). */
export function smoothEarthBasicTransmissionLoss(params: SmoothEarthLinkParams): SmoothEarthLinkLoss {
  const { effectiveEarthRadiusFactor: k, ...rest } = params;
  requirePositive('effectiveEarthRadiusFactor', k, '');
  const diffractionDb = smoothEarthDiffractionLossDb({ ...rest, kFactor: k });
  const freeSpaceDb = freeSpacePathLossDb({ distanceM: params.distanceKm * 1000, frequencyHz: params.frequencyHz });
  const aeM = k * SMOOTH_EARTH_GEOMETRIC_RADIUS_KM * 1000;
  const dlos = Math.sqrt(2 * aeM) * (Math.sqrt(params.antenna1HeightM) + Math.sqrt(params.antenna2HeightM));
  return { freeSpaceDb, diffractionDb, totalDb: freeSpaceDb + diffractionDb, beyondHorizon: params.distanceKm * 1000 >= dlos };
}
