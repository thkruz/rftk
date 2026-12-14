/**
 * Diffraction over a smooth spherical Earth, ITU-R P.526-16 section 3: the first term of the residue series as
 * F(X) + G(Y1) + G(Y2) (section 3.1.1, eq. 11-19e) and the any-distance procedure for 10 MHz and above that
 * interpolates inside the line-of-sight region (section 3.2, eq. 21-25).
 *
 * Domain stated by the Recommendation: f >= 10 MHz (below that it points to "LFMF-SmoothEarth"), effective Earth
 * radius > 0, and a surface admittance factor K <= 1 (above it the method departs from LFMF-SmoothEarth and the
 * Recommendation says to use that program). All of these throw RftkDomainError; nothing is clamped.
 */
import { SPEED_OF_LIGHT_M_PER_S } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

/** Effective Earth radius P.526-16 section 1 says to use when no other information is available, km. */
export const SMOOTH_EARTH_DEFAULT_RADIUS_KM = 8500;
/** Geometric Earth radius the Recommendation multiplies by the k factor (section 4.4, ae = k x 6371), km. */
export const SMOOTH_EARTH_GEOMETRIC_RADIUS_KM = 6371;

export type SmoothEarthPolarization = 'horizontal' | 'vertical';

export interface SmoothEarthGround {
  /** Effective relative permittivity, epsilon. */
  relativePermittivity: number;
  /** Effective conductivity, S/m. */
  conductivitySPerM: number;
}

export interface SmoothEarthParams {
  frequencyHz: number;
  /** Path length between the antennas along the Earth surface, km. */
  distanceKm: number;
  /** Antenna heights above the smooth Earth, m. At least one must be above zero. */
  antenna1HeightM: number;
  antenna2HeightM: number;
  polarization: SmoothEarthPolarization;
  ground: SmoothEarthGround;
  /** Effective Earth radius, km. Mutually exclusive with kFactor; default 8500 km (section 1). */
  effectiveEarthRadiusKm?: number;
  /** Effective Earth radius factor k; radius = k x 6371 km. */
  kFactor?: number;
}

const MIN_FREQUENCY_MHZ = 10;
const MAX_K = 1;

function resolveRadiusKm(p: { effectiveEarthRadiusKm?: number; kFactor?: number }): number {
  if (p.effectiveEarthRadiusKm !== undefined && p.kFactor !== undefined) {
    throw new RftkDomainError('give effectiveEarthRadiusKm or kFactor, not both');
  }
  if (p.kFactor !== undefined) {
    requirePositive('kFactor', p.kFactor, '');
    return p.kFactor * SMOOTH_EARTH_GEOMETRIC_RADIUS_KM;
  }
  const a = p.effectiveEarthRadiusKm ?? SMOOTH_EARTH_DEFAULT_RADIUS_KM;
  requirePositive('effectiveEarthRadiusKm', a, 'km');
  return a;
}

function requireFrequencyMhz(frequencyHz: number): number {
  requireFinite('frequencyHz', frequencyHz);
  const f = frequencyHz / 1e6;
  if (f < MIN_FREQUENCY_MHZ) {
    throw new RftkDomainError(`frequencyHz = ${frequencyHz} is below 10 MHz; P.526-16 section 3 points to LFMF-SmoothEarth there`);
  }
  return f;
}

function requireGround(g: SmoothEarthGround): void {
  requireFinite('ground.relativePermittivity', g.relativePermittivity);
  requireNonNegative('ground.conductivitySPerM', g.conductivitySPerM, 'S/m');
}

/**
 * Normalized surface admittance K, P.526-16 eq. (11a) horizontal and (12a) vertical (practical units).
 * Throws when K > 1 (section 3.1.1.1: use LFMF-SmoothEarth there).
 */
export function smoothEarthSurfaceAdmittance(
  frequencyHz: number,
  effectiveEarthRadiusKm: number,
  polarization: SmoothEarthPolarization,
  ground: SmoothEarthGround,
): number {
  const fMhz = requireFrequencyMhz(frequencyHz);
  requirePositive('effectiveEarthRadiusKm', effectiveEarthRadiusKm, 'km');
  requireGround(ground);
  const eps = ground.relativePermittivity;
  const loss = (18000 * ground.conductivitySPerM) / fMhz;
  const kh = 0.36 * (effectiveEarthRadiusKm * fMhz) ** (-1 / 3) * ((eps - 1) ** 2 + loss ** 2) ** -0.25;
  const k = polarization === 'horizontal' ? kh : kh * (eps * eps + loss * loss) ** 0.5;
  if (k > MAX_K) {
    throw new RftkDomainError(`K = ${k} exceeds 1; P.526-16 section 3.1.1.1 requires LFMF-SmoothEarth there`);
  }
  return k;
}

/**
 * Ground and polarization parameter beta, P.526-16 section 3.1.1.2. Horizontal polarization: beta = 1 at all
 * frequencies. Vertical: eq. (16) at every frequency. The Recommendation only says beta "may be taken as equal to 1"
 * above 20 MHz over land or 300 MHz over sea; eq. (16) is the general form and tends to 1 there, and the SG3 P.452-18
 * validation values for vertical polarization follow it.
 */
export function smoothEarthBeta(polarization: SmoothEarthPolarization, k: number): number {
  requireNonNegative('k', k, '');
  if (polarization === 'horizontal') return 1;
  return (1 + 1.6 * k ** 2 + 0.67 * k ** 4) / (1 + 4.5 * k ** 2 + 1.53 * k ** 4);
}

/** Distance term F(X) in dB, P.526-16 eq. (17a) for X >= 1.6 and (17b) below. */
export function smoothEarthDistanceTermDb(x: number): number {
  requirePositive('X', x, '');
  return x >= 1.6 ? 11 + 10 * Math.log10(x) - 17.6 * x : -20 * Math.log10(x) - 5.6488 * x ** 1.425;
}

/** Height-gain term G(Y) in dB, P.526-16 eq. (18), (18a), (18b) with the floor 2 + 20 log10 K. */
export function smoothEarthHeightGainDb(y: number, beta: number, k: number): number {
  requireNonNegative('Y', y, '');
  requirePositive('beta', beta, '');
  requirePositive('K', k, '');
  const b = beta * y;
  const g = b > 2 ? 17.6 * (b - 1.1) ** 0.5 - 5 * Math.log10(b - 1.1) - 8 : 20 * Math.log10(b + 0.1 * b ** 3);
  const floor = 2 + 20 * Math.log10(k);
  return Math.max(g, floor);
}

function normalizedLength(fMhz: number, distanceKm: number, aeKm: number, beta: number): number {
  return 2.188 * beta * fMhz ** (1 / 3) * aeKm ** (-2 / 3) * distanceKm; // eq. (14a)
}

function normalizedHeight(fMhz: number, heightM: number, aeKm: number, beta: number): number {
  return 9.575e-3 * beta * fMhz ** (2 / 3) * aeKm ** (-1 / 3) * heightM; // eq. (15a)
}

function resolveK(fHz: number, aeKm: number, pol: SmoothEarthPolarization, ground: SmoothEarthGround): { k: number; beta: number } {
  const k = smoothEarthSurfaceAdmittance(fHz, aeKm, pol, ground);
  return { k, beta: smoothEarthBeta(pol, k) };
}

/**
 * First residue-series term, P.526-16 section 3.1.1.2: the diffraction loss in dB = -(F(X) + G(Y1) + G(Y2)), eq. (13).
 * Valid as stated for paths beyond the minimum distance of eq. (19e); nearer in the loss can come out negative,
 * which the Recommendation treats as outside the method. This function does not clamp it.
 */
export function smoothEarthFirstTermLossDb(params: SmoothEarthParams): number {
  const fMhz = requireFrequencyMhz(params.frequencyHz);
  requirePositive('distanceKm', params.distanceKm, 'km');
  requireNonNegative('antenna1HeightM', params.antenna1HeightM, 'm');
  requireNonNegative('antenna2HeightM', params.antenna2HeightM, 'm');
  const ae = resolveRadiusKm(params);
  const { k, beta } = resolveK(params.frequencyHz, ae, params.polarization, params.ground);
  const x = normalizedLength(fMhz, params.distanceKm, ae, beta);
  const y1 = normalizedHeight(fMhz, params.antenna1HeightM, ae, beta);
  const y2 = normalizedHeight(fMhz, params.antenna2HeightM, ae, beta);
  // y already contains beta (eq. 15), so B = beta*Y of eq. (18b) is applied inside the height-gain function.
  return -(smoothEarthDistanceTermDb(x) + smoothEarthHeightGainDb(y1, beta, k) + smoothEarthHeightGainDb(y2, beta, k));
}

function smoothStep(arg: number): number {
  return 0.5 * (1 + Math.tanh(arg));
}

/**
 * Minimum path length (km) for which the first-term result is accurate to better than 2 dB,
 * P.526-16 eq. (19a)-(19e), obtained from X_min with eq. (14a).
 */
export function smoothEarthFirstTermMinDistanceKm(params: Omit<SmoothEarthParams, 'distanceKm'>): number {
  const fMhz = requireFrequencyMhz(params.frequencyHz);
  requireNonNegative('antenna1HeightM', params.antenna1HeightM, 'm');
  requireNonNegative('antenna2HeightM', params.antenna2HeightM, 'm');
  const ae = resolveRadiusKm(params);
  const { beta } = resolveK(params.frequencyHz, ae, params.polarization, params.ground);
  const xLim = 1.096 - 1.28 * (1 - beta);
  const term = (hM: number): number => {
    const y = normalizedHeight(fMhz, hM, ae, beta);
    const by = beta * y;
    if (by <= 0) return 0;
    const dZero = smoothStep((0.5 * Math.log10(by) - 0.255) / 0.3);
    const dInf = smoothStep((0.5 * Math.log10(by) + 0.255) / 0.25);
    const delta = dZero + 1.779 * (1 - beta) * (dInf - dZero);
    return by ** 0.5 * delta;
  };
  const xMin = xLim + term(params.antenna1HeightM) + term(params.antenna2HeightM);
  return xMin / (2.188 * beta * fMhz ** (1 / 3) * ae ** (-2 / 3));
}

/**
 * Diffraction loss in dB for a smooth spherical Earth at any distance, f >= 10 MHz: P.526-16 section 3.2.
 * Beyond the marginal line-of-sight distance (eq. 21) it is the first-term loss of section 3.1.1 (which may be
 * negative very near the horizon, not clamped). Inside it, the clearance test (eq. 22-23) returns 0 when the path
 * clears the 0.552 first Fresnel zone, and otherwise the loss is interpolated with eq. (24)-(25), where a
 * negative loss at the modified radius gives zero as the Recommendation states.
 */
export function smoothEarthDiffractionLossDb(params: SmoothEarthParams): number {
  requireFrequencyMhz(params.frequencyHz);
  requirePositive('distanceKm', params.distanceKm, 'km');
  requireNonNegative('antenna1HeightM', params.antenna1HeightM, 'm');
  requireNonNegative('antenna2HeightM', params.antenna2HeightM, 'm');
  if (params.antenna1HeightM + params.antenna2HeightM <= 0) {
    throw new RftkDomainError('at least one antenna height must be above 0 m');
  }
  const aeKm = resolveRadiusKm(params);
  // Validate K against the stated limit for the real radius up front.
  smoothEarthSurfaceAdmittance(params.frequencyHz, aeKm, params.polarization, params.ground);

  // Section 3.2 is written in self-consistent units: work in metres.
  const ae = aeKm * 1000;
  const d = params.distanceKm * 1000;
  const h1 = params.antenna1HeightM;
  const h2 = params.antenna2HeightM;
  const dlos = Math.sqrt(2 * ae) * (Math.sqrt(h1) + Math.sqrt(h2)); // eq. (21)
  if (d >= dlos) return smoothEarthFirstTermLossDb(params);

  const m = (d * d) / (4 * ae * (h1 + h2)); // eq. (22e)
  const c = (h1 - h2) / (h1 + h2); // eq. (22d)
  const b = 2 * Math.sqrt((m + 1) / (3 * m)) * Math.cos(Math.PI / 3 + Math.acos(((3 * c) / 2) * Math.sqrt((3 * m) / (m + 1) ** 3)) / 3); // eq. (22c)
  const d1 = (d / 2) * (1 + b); // eq. (22a)
  const d2 = d - d1; // eq. (22b)
  const h = ((h1 - (d1 * d1) / (2 * ae)) * d2 + (h2 - (d2 * d2) / (2 * ae)) * d1) / d; // eq. (22)
  const lambda = SPEED_OF_LIGHT_M_PER_S / params.frequencyHz;
  const hReq = 0.552 * Math.sqrt((d1 * d2 * lambda) / d); // eq. (23)
  if (!Number.isFinite(h) || !Number.isFinite(hReq)) {
    throw new RftkDomainError('clearance geometry is not finite for these inputs');
  }
  if (h > hReq) return 0;
  const aemKm = (0.5 * (d / (Math.sqrt(h1) + Math.sqrt(h2))) ** 2) / 1000; // eq. (24)
  const { kFactor: _unused, ...rest } = params;
  const ah = smoothEarthFirstTermLossDb({ ...rest, effectiveEarthRadiusKm: aemKm });
  if (ah < 0) return 0;
  return (1 - h / hReq) * ah; // eq. (25)
}
