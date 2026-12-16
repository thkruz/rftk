/**
 * Obstacle models of Recommendation ITU-R P.526-16 beyond the knife edge: the single rounded obstacle (section 4.2,
 * equations 32 to 38), double isolated edges (section 4.3, equations 39 to 43), the cascaded-cylinder building blocks
 * (section 4.4 and Attachments 1 and 2 to Annex 1, equations 45 to 48 and 107 to 129) and the Earth-space slant-path
 * blend (section 4.6, equations 67 to 70).
 *
 * Every geometric quantity (edge heights above the direct path, tangent-ray angles, profile samples, the string points of
 * section 4.4) is a caller input; the selection of string points ("stretched string", equation 44) is not implemented.
 * All lengths of one call must share one unit unless a parameter name says metres. Reuses the knife-edge helpers of
 * diffraction-obstacles.ts unchanged.
 */
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';
import { knifeEdgeLossDb, knifeEdgeNu } from './diffraction-obstacles';

/** Curvature loss T(m, n) of a rounded obstacle, equations 34a and 34b (dB). */
function curvatureTermDb(m: number, n: number): number {
  const base = 7.2 * Math.sqrt(m) + 3.6 * m ** 1.5 - 0.8 * m * m;
  if (m * n <= 4) return base - (2 - 12.5 * n) * m;
  return -6 - 20 * Math.log10(m * n) + base - (2 - 17 * n) * m;
}

export interface RoundedObstacleParams {
  /** Vertex height above the direct path, in the same unit as the distances (equation 33 note: vertex of the projected rays). */
  height: number;
  distance1: number;
  distance2: number;
  wavelength: number;
  /** Radius of curvature R at the obstacle apex; 0 reduces the result to the knife edge. */
  radius: number;
}

export interface RoundedObstacleLoss {
  nu: number;
  /** J(nu), equation 31. */
  knifeEdgeDb: number;
  /** T(m, n), equations 34a and 34b. */
  curvatureDb: number;
  /** Equation 32: A = J(nu) + T(m, n). */
  lossDb: number;
}

/**
 * Single rounded obstacle diffraction loss, P.526-16 section 4.2, equations 32 to 36: A = J(nu) + T(m, n). nu comes from
 * equation 26 at the vertex, J from equation 31, T from equations 34a (mn <= 4) and 34b (mn > 4) with m and n from
 * equations 35 and 36. A zero radius gives the knife-edge loss (T tends to 0).
 */
export function roundedObstacleDiffractionLoss(params: RoundedObstacleParams): RoundedObstacleLoss {
  const { height, distance1, distance2, wavelength, radius } = params;
  requireNonNegative('radius', radius, 'length unit');
  const nu = knifeEdgeNu({ heightM: height, distance1M: distance1, distance2M: distance2, wavelengthM: wavelength });
  const knifeEdgeDb = knifeEdgeLossDb(nu);
  if (radius === 0) return { nu, knifeEdgeDb, curvatureDb: 0, lossDb: knifeEdgeDb };
  const pr = (Math.PI * radius) / wavelength;
  const m = (radius * ((distance1 + distance2) / (distance1 * distance2))) / Math.cbrt(pr);
  const n = (height * pr ** (2 / 3)) / radius;
  const curvatureDb = curvatureTermDb(m, n);
  return { nu, knifeEdgeDb, curvatureDb, lossDb: knifeEdgeDb + curvatureDb };
}

/**
 * Median radius of curvature of an obstacle from vertical-profile samples, P.526-16 equations 37 and 38:
 * r = (1/N) sum x_i^2 / (2 y_i), with x_i the horizontal offset from the apex and y_i the drop below it (y_i > 0).
 */
export function obstacleRadiusOfCurvature(offsets: readonly number[], drops: readonly number[]): number {
  if (offsets.length === 0 || offsets.length !== drops.length) {
    throw new RftkDomainError('offsets and drops must be non-empty and of equal length');
  }
  let sum = 0;
  for (let i = 0; i < offsets.length; i++) {
    const x = offsets[i] as number;
    const y = drops[i] as number;
    requireFinite('offset', x);
    requirePositive('drop', y, 'length unit');
    sum += (x * x) / (2 * y);
  }
  return sum / offsets.length;
}

export interface DoubleEdgeParams {
  /** Horizontal distances Tx to edge 1 (a), edge 1 to edge 2 (b), edge 2 to Rx (c). */
  a: number;
  b: number;
  c: number;
  /** Heights of the edge tops above the direct Tx-Rx line (h1 and h2 of Figures 11 and 12). */
  h1: number;
  h2: number;
  wavelength: number;
}

export interface DoubleEdgeSimilarLoss {
  /** Edge heights h1' above Tx to edge-2 top and h2' above edge-1 top to Rx (Figure 11). */
  h1Prime: number;
  h2Prime: number;
  l1Db: number;
  l2Db: number;
  /** Separation correction Lc, equation 39. */
  lcDb: number;
  /** Equation 40: L = L1 + L2 + Lc. */
  lossDb: number;
  /** True when L1 and L2 both exceed 15 dB, where the Recommendation says equation 39 is valid. */
  lcValid: boolean;
}

function checkDouble(p: DoubleEdgeParams): void {
  requirePositive('a', p.a, 'length unit');
  requirePositive('b', p.b, 'length unit');
  requirePositive('c', p.c, 'length unit');
  requireFinite('h1', p.h1);
  requireFinite('h2', p.h2);
  requirePositive('wavelength', p.wavelength, 'length unit');
}

/**
 * Double isolated edges of similar loss, P.526-16 section 4.3, equations 39 and 40. The first path (a, b) has height h1'
 * (edge 1 above the line from Tx to the top of edge 2), the second (b, c) has h2' (edge 2 above the line from the top of
 * edge 1 to Rx); L1 and L2 are knife-edge losses (equations 26 and 31). h1' and h2' follow from the edge heights above
 * the direct path by similar triangles.
 */
export function doubleKnifeEdgeSimilarLoss(params: DoubleEdgeParams): DoubleEdgeSimilarLoss {
  checkDouble(params);
  const { a, b, c, h1, h2, wavelength } = params;
  const h1Prime = h1 - (h2 * a) / (a + b);
  const h2Prime = h2 - (h1 * c) / (b + c);
  const l1Db = knifeEdgeLossDb(knifeEdgeNu({ heightM: h1Prime, distance1M: a, distance2M: b, wavelengthM: wavelength }));
  const l2Db = knifeEdgeLossDb(knifeEdgeNu({ heightM: h2Prime, distance1M: b, distance2M: c, wavelengthM: wavelength }));
  const lcDb = 10 * Math.log10(((a + b) * (b + c)) / (b * (a + b + c)));
  return { h1Prime, h2Prime, l1Db, l2Db, lcDb, lossDb: l1Db + l2Db + lcDb, lcValid: l1Db > 15 && l2Db > 15 };
}

export interface DoubleEdgeDominantLoss {
  /** Which edge has the higher h / r ratio (r the first Fresnel ellipsoid radius): the main obstacle M. */
  mainEdge: 1 | 2;
  l1Db: number;
  l2Db: number;
  /** Correction Tc subtracted, equation 41. */
  tcDb: number;
  /** Equation 43: L = L1 + L2 - Tc. */
  lossDb: number;
}

/**
 * Double isolated edges with one predominant edge, P.526-16 section 4.3, equations 41 to 43. The main obstacle is the
 * edge with the higher h/r ratio, r = sqrt(lambda d1 d2 / (d1 + d2)) at that edge (section 4.1 equation 2 form); if it
 * is edge 2 the geometry is mirrored (a with c, h1 with h2) so the printed equations, which treat edge 1 as main, apply.
 * L1 is the knife-edge loss of the path (a, b + c) with height h1, L2 that of (b, c) with h2' (height of the secondary
 * edge above the sub-path from the main edge to Rx). Both edge heights must be positive (equation 41 raises q/p to the
 * power 2p).
 */
export function doubleKnifeEdgeDominantLoss(params: DoubleEdgeParams): DoubleEdgeDominantLoss {
  checkDouble(params);
  requirePositive('h1', params.h1, 'length unit');
  requirePositive('h2', params.h2, 'length unit');
  const { a, b, c, h1, h2, wavelength } = params;
  const total = a + b + c;
  const ratio1 = h1 / Math.sqrt((wavelength * a * (b + c)) / total);
  const ratio2 = h2 / Math.sqrt((wavelength * (a + b) * c) / total);
  const mainEdge = ratio2 > ratio1 ? 2 : 1;
  const [aa, cc, hm, hs] = mainEdge === 1 ? [a, c, h1, h2] : [c, a, h2, h1];
  const h2Prime = hs - (hm * cc) / (b + cc);
  const l1Db = knifeEdgeLossDb(knifeEdgeNu({ heightM: hm, distance1M: aa, distance2M: b + cc, wavelengthM: wavelength }));
  const l2Db = knifeEdgeLossDb(knifeEdgeNu({ heightM: h2Prime, distance1M: b, distance2M: cc, wavelengthM: wavelength }));
  const p = Math.sqrt((2 / wavelength) * (total / ((b + cc) * aa))) * hm;
  const q = Math.sqrt((2 / wavelength) * (total / ((aa + b) * cc))) * hs;
  const alpha = Math.atan(Math.sqrt((b * total) / (aa * cc)));
  const tcDb = (12 - 20 * Math.log10(2 / (1 - alpha / Math.PI))) * (q / p) ** (2 * p);
  return { mainEdge, l1Db, l2Db, tcDb, lossDb: l1Db + l2Db - tcDb };
}

/** One cylinder of the cascaded-cylinder method (Figure 13): vertex geometry from Attachment 1. */
export interface Cylinder {
  /** Inter-vertex distances to the previous obstacle (or terminal) and to the next one, s1 and s2. */
  s1: number;
  s2: number;
}

/**
 * Spreading-loss correction C_N for cascaded cylinders, P.526-16 equations 46 to 48:
 * C_N = (Pa / Pb)^0.5, Pa = s1 prod (s2)_i (s1 + sum (s2)_j), Pb = (s1)_1 (s2)_N prod ((s1)_i + (s2)_i), where the bare
 * s1 of equation 47 is read as the first cylinder's (s1)_1 (the only reading that keeps Pa and Pb dimensionally equal and
 * makes a single cylinder give C_N = 1).
 */
export function cascadedCylinderCorrectionFactor(cylinders: readonly Cylinder[]): number {
  return Math.exp(cascadedCylinderLogCorrection(cylinders));
}

/**
 * Natural log of C_N, evaluated as sums of logarithms so that long chains of large spans cannot overflow the products of
 * equations 47 and 48: ln C_N = 0.5 [ln s1_1 + sum ln s2_i + ln(s1_1 + sum s2_j) - ln s1_1 - ln s2_N - sum ln(s1_i + s2_i)].
 */
function cascadedCylinderLogCorrection(cylinders: readonly Cylinder[]): number {
  if (cylinders.length === 0) throw new RftkDomainError('at least one cylinder is required');
  for (const c of cylinders) {
    requirePositive('s1', c.s1, 'length unit');
    requirePositive('s2', c.s2, 'length unit');
  }
  // Pa and Pb have the same degree in length, so the common scale cancels; dividing by the largest span keeps every
  // logarithm small and the compensated sum keeps the rounding error of a long chain near one ulp of the result.
  let scale = 0;
  for (const c of cylinders) scale = Math.max(scale, c.s1, c.s2);
  const first = cylinders[0] as Cylinder;
  const last = cylinders[cylinders.length - 1] as Cylinder;
  const terms: number[] = [];
  let sumS2 = 0;
  for (const c of cylinders) {
    terms.push(Math.log(c.s2 / scale), -Math.log((c.s1 + c.s2) / scale));
    sumS2 += c.s2 / scale;
  }
  terms.push(Math.log(first.s1 / scale + sumS2), -Math.log(last.s2 / scale));
  let total = 0;
  let comp = 0;
  for (const t of terms) {
    const next = total + t;
    comp += Math.abs(total) >= Math.abs(t) ? total - next + t : t - next + total;
    total = next;
  }
  return 0.5 * (total + comp);
}

/**
 * Total multiple-cylinder diffraction loss relative to free space, P.526-16 equation 45:
 * L_d = sum L'_i + L''(wx)_1 + sum L''(yz)_i - 20 log10 C_N, in dB. The caller supplies each cylinder loss L' (section
 * 4.2, roundedObstacleDiffractionLoss), the sub-path losses L'' (subPathDiffractionLoss) and the cylinder distances.
 * subPathWxDb is the first cylinder's transmitter-side sub-path loss; subPathYzDb has one entry per cylinder.
 */
export function cascadedCylinderDiffractionLoss(params: {
  cylinders: readonly Cylinder[];
  cylinderLossesDb: readonly number[];
  subPathWxDb: number;
  subPathYzDb: readonly number[];
}): number {
  const { cylinders, cylinderLossesDb, subPathWxDb, subPathYzDb } = params;
  if (cylinderLossesDb.length !== cylinders.length || subPathYzDb.length !== cylinders.length) {
    throw new RftkDomainError('cylinderLossesDb and subPathYzDb need one entry per cylinder');
  }
  requireFinite('subPathWxDb', subPathWxDb);
  const sum = (v: readonly number[]) => v.reduce((acc, x) => acc + x, 0);
  return sum(cylinderLossesDb) + subPathWxDb + sum(subPathYzDb) - (20 * cascadedCylinderLogCorrection(cylinders)) / Math.LN10;
}

/** Profile point of Attachment 1: distance from the transmitter and height above sea level. */
export interface ProfilePoint {
  d: number;
  h: number;
}

export interface CylinderObstruction {
  /** Closest string point or terminal on the transmitter side that is not part of the obstruction (w). */
  w: ProfilePoint;
  /** String point of the obstruction closest to the transmitter (x) and to the receiver (y). A single point has x = y. */
  x: ProfilePoint;
  y: ProfilePoint;
  /** Closest string point or terminal on the receiver side that is not part of the obstruction (z). */
  z: ProfilePoint;
  /** Profile point adjacent to x on the transmitter side (p = x - 1) and adjacent to y on the receiver side (q = y + 1). A terminal's h is the terrain height there. */
  p: ProfilePoint;
  q: ProfilePoint;
  /** True when the obstruction is a single profile sample (equations 111 and 114) rather than several. */
  singlePoint: boolean;
}

export interface CylinderParameters {
  /** Diffraction angle, equation 107. */
  thetaRad: number;
  /** Vertex position from w and height above sea level, equations 111 to 115. */
  dwv: number;
  hv: number;
  /** Cylinder parameters s1, s2, h (equation 116) and radius R (equation 123). */
  s1: number;
  s2: number;
  h: number;
  radius: number;
}

/**
 * Cylinder parameters of one obstruction, P.526-16 Annex 1 Attachment 1, equations 107 to 123. ae is the effective Earth
 * radius (k x 6371 km) in the profile's length unit; distances and heights share that unit. The vertex of a multi-point
 * obstruction uses equation 112a unless theta * ae < d_xy, when equation 112b applies.
 */
export function cylinderParameters(obstruction: CylinderObstruction, effectiveEarthRadius: number, wavelength: number): CylinderParameters {
  requirePositive('effectiveEarthRadius', effectiveEarthRadius, 'length unit');
  requirePositive('wavelength', wavelength, 'length unit');
  const { w, x, y, z, p, q, singlePoint } = obstruction;
  const ae = effectiveEarthRadius;
  const dwx = x.d - w.d;
  const dwy = y.d - w.d;
  const dyz = z.d - y.d;
  const dwz = z.d - w.d;
  const dxy = y.d - x.d;
  const alphaW = (x.h - w.h) / dwx - dwx / (2 * ae); // 108
  const alphaZ = (y.h - z.h) / dyz - dyz / (2 * ae); // 109
  const alphaE = dwz / ae; // 110
  const theta = alphaW + alphaZ + alphaE; // 107
  let dwv: number;
  let hv: number;
  if (singlePoint) {
    dwv = dwx; // 111
    hv = x.h; // 114
  } else {
    dwv = theta * ae >= dxy ? ((alphaZ + alphaE / 2) * dwz + z.h - w.h) / theta : (dwx + dwy) / 2; // 112a, 112b
    hv = dwv * alphaW + w.h + (dwv * dwv) / (2 * ae); // 115
  }
  const dvz = dwz - dwv; // 113
  const h = hv + (dwv * dvz) / (2 * ae) - (w.h * dvz + z.h * dwv) / dwz; // 116
  const dpx = x.d - p.d; // 119
  const dyq = q.d - y.d; // 120
  const dpq = q.d - p.d; // 121
  const t = (x.h - p.h) / dpx + (y.h - q.h) / dyq - dpq / ae; // 122
  const nu = knifeEdgeNu({ heightM: h, distance1M: dwv, distance2M: dvz, wavelengthM: wavelength });
  const radius = (dpq / t) * (1 - Math.exp(-4 * nu)) ** 3; // 123
  return { thetaRad: theta, dwv, hv, s1: dwv, s2: dvz, h, radius };
}

/**
 * Sub-path diffraction loss L'' of a line-of-sight section between profile samples u and v, P.526-16 Annex 1
 * Attachment 2, equations 124 to 129. profile holds the samples (distance, height asl) from u to v inclusive; the
 * samples between p and q (the obstacle-free interior selected in step 2 of the Attachment) are
 * profile[pIndex..qIndex]. Returns 0 when p = q. L'' is the equation 31 loss of nu = -C_F sqrt(2) with C_F the minimum
 * normalized clearance (equation 124); nonNegative applies the Attachment's option of clamping a negative L'' to zero
 * (equation 31 already gives 0 for nu <= -0.78, so the option only matters through numerical rounding of J near zero).
 */
export function subPathDiffractionLoss(params: {
  profile: readonly ProfilePoint[];
  pIndex: number;
  qIndex: number;
  effectiveEarthRadius: number;
  wavelength: number;
}): number {
  const { profile, pIndex, qIndex, effectiveEarthRadius: ae, wavelength } = params;
  requirePositive('effectiveEarthRadius', ae, 'length unit');
  requirePositive('wavelength', wavelength, 'length unit');
  if (profile.length < 2) throw new RftkDomainError('profile needs at least the two end samples u and v');
  if (pIndex === qIndex) return 0;
  if (!(pIndex >= 1 && qIndex <= profile.length - 2 && pIndex < qIndex)) {
    throw new RftkDomainError('pIndex and qIndex must satisfy 1 <= pIndex < qIndex <= profile.length - 2');
  }
  const u = profile[0] as ProfilePoint;
  const v = profile[profile.length - 1] as ProfilePoint;
  const duv = v.d - u.d;
  let cf = Number.POSITIVE_INFINITY;
  for (let i = pIndex; i <= qIndex; i++) {
    const pt = profile[i] as ProfilePoint;
    const dui = pt.d - u.d;
    const div = v.d - pt.d;
    const hr = (u.h * div + v.h * dui) / duv; // 127
    const ht = pt.h + (dui * div) / (2 * ae); // 128
    const f1 = Math.sqrt((wavelength * dui * div) / duv); // 126
    cf = Math.min(cf, (hr - ht) / f1); // 124, 125
  }
  return knifeEdgeLossDb(-cf * Math.SQRT2); // 129, 31
}

/** Effective plane-Earth obstruction loss of a slant path, equation 67: -40 log10(sqrt(pi a1 a2 d / lambda + 1) - sqrt(pi a1 a2 d / lambda)). */
export function slantPathEffectivePlaneEarthLossDb(params: {
  alpha1Rad: number;
  alpha2Rad: number;
  pathLength: number;
  wavelength: number;
}): number {
  requirePositive('alpha1Rad', params.alpha1Rad, 'rad');
  requirePositive('alpha2Rad', params.alpha2Rad, 'rad');
  requirePositive('pathLength', params.pathLength, 'length unit');
  requirePositive('wavelength', params.wavelength, 'length unit');
  const x = (Math.PI * params.alpha1Rad * params.alpha2Rad * params.pathLength) / params.wavelength;
  return -40 * Math.log10(Math.sqrt(x + 1) - Math.sqrt(x));
}

/** Long-path approximation of equation 67 with h = alpha2 d, equation 68: -40 log10(sqrt(pi a1 h / lambda + 1) - sqrt(pi a1 h / lambda)). */
export function slantPathEffectivePlaneEarthLossApproxDb(params: { alpha1Rad: number; height: number; wavelength: number }): number {
  requirePositive('alpha1Rad', params.alpha1Rad, 'rad');
  requirePositive('height', params.height, 'length unit');
  requirePositive('wavelength', params.wavelength, 'length unit');
  const x = (Math.PI * params.alpha1Rad * params.height) / params.wavelength;
  return -40 * Math.log10(Math.sqrt(x + 1) - Math.sqrt(x));
}

export interface SlantPathDiffractionParams {
  /** Bullington geometry of section 4.6.1: obstruction height h perpendicular to the direct ray (negative if clear), distance d1 to it, and optional remaining distance d2 (omit when extremely large). */
  height: number;
  distance1: number;
  distance2?: number;
  /** Effective plane-Earth geometry of section 4.6.2: tangent-ray angles to the direct ray and total path length d. */
  alpha1Rad: number;
  alpha2Rad: number;
  pathLength: number;
  wavelength: number;
}

export interface SlantPathDiffractionLoss {
  nu: number;
  /** J(nu), equation 31. */
  bullingtonDb: number;
  /** Effective plane-Earth loss Le, equation 67. */
  planeEarthDb: number;
  /** Blend factor kb, equation 70. */
  kb: number;
  /** Equation 69: Leb = kb J(nu) + (1 - kb) Le; zero when nu <= -0.78 (section 4.6.1). */
  lossDb: number;
}

/**
 * Complete Earth-space slant-path diffraction loss, P.526-16 section 4.6, equations 26, 31 and 67 to 70:
 * Leb = kb J(nu) + (1 - kb) Le with kb = max((Le - 26) / 70, 0). When nu does not exceed -0.78 the diffraction loss is
 * zero (section 4.6.1). kb is implemented exactly as printed. The Recommendation prints no upper bound, so kb would
 * exceed 1 for Le above 96 dB; that is suspected to be a publication omission (not confirmed). Such an Le throws a
 * RangeError; no clamp or correction is applied. ITU-R reports reasonable accuracy only for excess diffraction losses up
 * to 50 dB over irregular terrain (section 4.6.3).
 * @throws {RangeError} when the effective plane-Earth loss Le exceeds 96 dB.
 */
export function slantPathDiffractionLoss(params: SlantPathDiffractionParams): SlantPathDiffractionLoss {
  requireFinite('height', params.height);
  requirePositive('distance1', params.distance1, 'length unit');
  requirePositive('wavelength', params.wavelength, 'length unit');
  if (params.distance2 !== undefined) requirePositive('distance2', params.distance2, 'length unit');
  const inv2 = params.distance2 === undefined ? 0 : 1 / params.distance2;
  const nu = params.height * Math.sqrt((2 / params.wavelength) * (1 / params.distance1 + inv2));
  const planeEarthDb = slantPathEffectivePlaneEarthLossDb(params);
  if (planeEarthDb > 96) {
    throw new RangeError(`plane-Earth loss Le = ${planeEarthDb} dB exceeds 96 dB, where equation 70 gives kb > 1; no bound is printed`);
  }
  const kb = Math.max((planeEarthDb - 26) / 70, 0);
  const bullingtonDb = knifeEdgeLossDb(nu);
  const lossDb = nu > -0.78 ? kb * bullingtonDb + (1 - kb) * planeEarthDb : 0;
  return { nu, bullingtonDb, planeEarthDb, kb, lossDb };
}
