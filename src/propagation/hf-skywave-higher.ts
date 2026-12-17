/**
 * Further closed-form HF sky-wave pieces of Recommendation ITU-R P.533-14 (Annex 1):
 * the equivalent plane-mirror reflection height of F2 modes (equations 14 to 16, section 5.1), the basic MUF of
 * higher-order F2 modes on paths longer than d_max (equations 7 and 8, section 3.5.2.2) and the D-layer absorption loss
 * of an n-hop mode (equations 20, 21 and 23, section 5.2.2).
 *
 * The ionospheric quantities (foF2, foE, M(3000)F2, R12, the gyrofrequency and dip) and the three chart quantities of the
 * absorption method (AT_noon of Figure 1, the penetration factor of Figure 2, the diurnal exponent p of Figure 3) are
 * caller inputs. Control-point selection (Table 1), the choice of the lower value at the two control points of Table 1a)
 * and the mean of the control-point heights for long paths are the caller's. P.533-14 is the governing text; the
 * SG3 reference code follows P.533-12 and is not used as a reference (see the matrix rows for the differences found).
 * Frequencies are MHz, lengths km, angles degrees.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { f2BasicMufP533, P533_BASIC_MUF_DMAX_CAP_KM } from './hf-skywave';

const DEG = Math.PI / 180;
/** Upper limit on the mirror height of F2 modes in equations (14) to (16), km. */
export const P533_F2_MIRROR_HEIGHT_CAP_KM = 800;

export type F2MirrorHeightBranchP533 = 'a' | 'b' | 'c';

export interface F2MirrorHeightParamsP533 {
  /** Monthly median foF2 at the control point, MHz. */
  foF2MHz: number;
  /** Monthly median foE at the control point, MHz. */
  foEMHz: number;
  /** M(3000)F2 at the control point. */
  m3000F2: number;
  /** Smoothed sunspot number R12. */
  sunspotR12: number;
  /** Wave frequency f, MHz (enters through x_r = f / foF2). */
  frequencyMHz: number;
  /** Hop length d = D / n, km. */
  hopLengthKm: number;
}

export interface F2MirrorHeightP533 {
  /** Equivalent plane-mirror reflection height h_r, km (equation 14, 15 or 16, at most 800 km). */
  mirrorHeightKm: number;
  /** Which printed case applied: a) x > 3.33 and x_r >= 1, b) x > 3.33 and x_r < 1, c) x <= 3.33. */
  branch: F2MirrorHeightBranchP533;
  /** H = 1490 / (M(3000)F2 + dM) - 316. */
  hKm: number;
  /** dM = 0.18 / (y - 1.4) + 0.096 (R12 - 25) / 150. */
  deltaM: number;
}

const poly = (x: number, ...c: number[]): number => c.reduce((acc, k) => acc * x + k, 0);

/**
 * Equivalent plane-mirror reflection height of an F2 mode, equations (14), (15) and (16) of P.533-14 section 5.1.
 * With x = foF2/foE, x_r = f/foF2, y = max(x, 1.8), dM = 0.18/(y - 1.4) + 0.096 (R12 - 25)/150 and
 * H = 1490/(M(3000)F2 + dM) - 316:
 * a) x > 3.33, x_r >= 1: h = A1 + B1 2.4^-a (B1, a >= 0) or A1 + B1, with the E1, F1, G and d_s polynomials;
 * b) x > 3.33, x_r < 1: h = A2 + B2 b (B2 >= 0) or A2 + B2, with b a polynomial of d_f = min(0.115 d / (Z (H + 140)), 0.65);
 * c) x <= 3.33: h_r = 115 + H J + U d.
 * In every case h_r is the smaller of h and 800 km. Evaluated at the path mid-point for paths up to d_max; for longer
 * paths the caller averages the values of the control points of Table 1c).
 */
export function f2MirrorHeightHopKmP533(params: F2MirrorHeightParamsP533): F2MirrorHeightP533 {
  const { foF2MHz, foEMHz, m3000F2, sunspotR12, frequencyMHz, hopLengthKm: d } = params;
  requirePositive('foF2MHz', foF2MHz, 'MHz');
  requirePositive('foEMHz', foEMHz, 'MHz');
  requirePositive('m3000F2', m3000F2, '');
  requireFinite('sunspotR12', sunspotR12);
  requirePositive('frequencyMHz', frequencyMHz, 'MHz');
  requireFinite('hopLengthKm', d);
  if (d < 0) throw new RftkDomainError(`hopLengthKm = ${d} km must be >= 0`);
  const x = foF2MHz / foEMHz;
  const xr = frequencyMHz / foF2MHz;
  const y = Math.max(x, 1.8);
  const deltaM = 0.18 / (y - 1.4) + (0.096 * (sunspotR12 - 25)) / 150;
  const denom = m3000F2 + deltaM;
  if (!(denom > 0)) throw new RftkDomainError(`M(3000)F2 + dM = ${denom} must be > 0`);
  const hKm = 1490 / denom - 316;
  let h: number;
  let branch: F2MirrorHeightBranchP533;
  if (x > 3.33 && xr >= 1) {
    branch = 'a';
    const e1 = poly(xr, -0.09707, 0.687, -0.7506, 0.6);
    const f1 = xr <= 1.71 ? poly(xr, -1.862, 12.95, -32.03, 33.5, -10.91) : 1.21 + 0.2 * xr;
    const g = xr <= 3.7 ? poly(xr, -2.102, 19.5, -63.15, 90.47, -44.73) : 19.25;
    const ds = 160 + (hKm + 43) * g;
    const a = (d - ds) / (hKm + 140);
    const a1 = 140 + (hKm - 47) * e1;
    const b1 = 150 + (hKm - 17) * f1 - a1;
    h = b1 >= 0 && a >= 0 ? a1 + b1 * 2.4 ** -a : a1 + b1;
  } else if (x > 3.33) {
    branch = 'b';
    const z = Math.max(xr, 0.1);
    const e2 = poly(z, 0.1906, 0.00583, 0.1936);
    const f2 = poly(z, 0.645, 0.883, 0.162);
    const a2 = 151 + (hKm - 47) * e2;
    const b2 = 141 + (hKm - 24) * f2 - a2;
    const df = Math.min((0.115 * d) / (z * (hKm + 140)), 0.65);
    const b = poly(df, -7.535, 15.75, -8.834, -0.378, 1);
    h = b2 >= 0 ? a2 + b2 * b : a2 + b2;
  } else {
    branch = 'c';
    const j = poly(y, -0.7126, 5.863, -16.13, 16.07);
    const u = 8e-5 * (hKm - 80) * (1 + 11 * y ** -2.2) + 1.2e-3 * hKm * y ** -3.6;
    h = 115 + hKm * j + u * d;
  }
  return { mirrorHeightKm: Math.min(h, P533_F2_MIRROR_HEIGHT_CAP_KM), branch, hKm, deltaM };
}

export interface HigherOrderF2BasicMufParamsP533 {
  /** Monthly median foF2 at the control point, MHz. */
  foF2MHz: number;
  /** Monthly median foE at the control point, MHz. */
  foEMHz: number;
  /** M(3000)F2 at the control point. */
  m3000F2: number;
  /** Electron gyrofrequency at 300 km height at the control point, MHz. */
  gyrofrequencyMHz: number;
  /** Path length D, km, up to 9 000. */
  pathLengthKm: number;
  /** Number of hops n of the mode. */
  hops: number;
  /** Number of hops n0 of the lowest-order mode, whose hop length D / n0 must not exceed d_max, with n0 <= n. */
  lowestOrderHops: number;
}

export interface HigherOrderF2BasicMufP533 {
  /** n F2(D) MUF at this control point, equation (7), MHz. */
  mufMHz: number;
  /** M_n / M_n0, equation (8). */
  modeRatio: number;
  /** n0 F2(d_max) MUF with d_max limited to 4 000 km, equation (3), MHz. */
  lowestOrderMufMHz: number;
  /** d_max of equation (5) at this control point, unrestricted, km (used in the ratio of equation 8). */
  dMaxKm: number;
}

/**
 * Basic MUF of an n-hop F2 mode on a path longer than d_max at one control point, equations (7) and (8) of P.533-14
 * section 3.5.2.2: nF2(D)MUF = n0F2(d_max)MUF Mn/Mn0 with Mn/Mn0 = nF2(D)MUF / n0F2(D)MUF, both evaluated with
 * equation (3) at hop lengths D/n and D/n0 using the unrestricted d_max of equation (5) ("can be larger than 4 000 km").
 * n0F2(d_max)MUF is equation (3) at hop length d_max with d_max limited to 4 000 km, the restriction printed for the
 * basic MUF. Over the two control points of Table 1a) use higherOrderF2BasicMufControlPointsP533 (min of the
 * base MUFs times min of the ratios, owner-preferred reading).
 */
export function higherOrderF2BasicMufP533(params: HigherOrderF2BasicMufParamsP533): HigherOrderF2BasicMufP533 {
  const { foF2MHz, foEMHz, m3000F2, gyrofrequencyMHz, pathLengthKm: dist, hops: n, lowestOrderHops: n0 } = params;
  requirePositive('pathLengthKm', dist, 'km');
  if (dist > 9000) throw new RftkDomainError(`pathLengthKm = ${dist} km is above the 9 000 km of section 3.5.2`);
  if (!Number.isInteger(n) || !Number.isInteger(n0) || n0 < 1 || n < n0) {
    throw new RftkDomainError(`hops = ${n} and lowestOrderHops = ${n0} must be integers with 1 <= n0 <= n`);
  }
  const common = { foF2MHz, foEMHz, m3000F2, gyrofrequencyMHz };
  const unrestricted = f2BasicMufP533({ ...common, hopLengthKm: 0 });
  const dMaxKm = unrestricted.dMaxKm;
  const capped = f2BasicMufP533({
    ...common,
    hopLengthKm: Math.min(dMaxKm, P533_BASIC_MUF_DMAX_CAP_KM),
    dMaxLimitKm: P533_BASIC_MUF_DMAX_CAP_KM,
  });
  const mn = f2BasicMufP533({ ...common, hopLengthKm: dist / n }).mufMHz;
  const mn0 = f2BasicMufP533({ ...common, hopLengthKm: dist / n0 }).mufMHz;
  const modeRatio = mn / mn0;
  return { mufMHz: capped.mufMHz * modeRatio, modeRatio, lowestOrderMufMHz: capped.mufMHz, dMaxKm };
}

export interface HigherOrderF2ControlPointP533 {
  /** Monthly median foF2 at the control point, MHz. */
  foF2MHz: number;
  /** Monthly median foE at the control point, MHz. */
  foEMHz: number;
  /** M(3000)F2 at the control point. */
  m3000F2: number;
  /** Electron gyrofrequency at 300 km height at the control point, MHz. */
  gyrofrequencyMHz: number;
}

export interface HigherOrderF2BasicMufControlPointsParamsP533 {
  /** The control points of Table 1a) (two for paths longer than d_max). At least one. */
  controlPoints: readonly HigherOrderF2ControlPointP533[];
  /** Path length D, km, up to 9 000. */
  pathLengthKm: number;
  /** Number of hops n of the mode. */
  hops: number;
  /** Number of hops n0 of the lowest-order mode; D / n0 must not exceed d_max at any control point. */
  lowestOrderHops: number;
}

export interface HigherOrderF2BasicMufControlPointsP533 {
  /** nF2(D)MUF, MHz: min over control points of n0F2(d_max)MUF times min over control points of Mn/Mn0. */
  mufMHz: number;
  /** Lowest n0F2(d_max)MUF over the control points, equation (3) with d_max limited to 4 000 km, MHz. */
  lowestOrderMufMHz: number;
  /** Lowest Mn/Mn0 over the control points, equation (8). */
  modeRatio: number;
  /** The single-control-point results, in input order. */
  perPoint: HigherOrderF2BasicMufP533[];
}

/**
 * Basic MUF of an n-hop F2 mode on a path longer than d_max over the control points of Table 1a), equations (7) and (8)
 * of P.533-14 section 3.5.2.2, in the owner-preferred interpretation (2026-12-16) that follows the SG3 reference
 * implementation (MUFBasic.c): min(B1, B2) * min(R1, R2), with B = n0F2(d_max)MUF (d_max limited to 4 000 km, equation 3)
 * and R = Mn/Mn0 (equation 8, unrestricted d_max recalculated at each control point). This differs from the
 * min(B1 R1, B2 R2) reading when the two minima come from different control points. The comments of the reference code
 * cite P.533-12, not -14.
 */
export function higherOrderF2BasicMufControlPointsP533(
  params: HigherOrderF2BasicMufControlPointsParamsP533,
): HigherOrderF2BasicMufControlPointsP533 {
  if (params.controlPoints.length < 1) throw new RftkDomainError('controlPoints must hold at least one control point');
  const perPoint = params.controlPoints.map((c) =>
    higherOrderF2BasicMufP533({
      ...c,
      pathLengthKm: params.pathLengthKm,
      hops: params.hops,
      lowestOrderHops: params.lowestOrderHops,
    }),
  );
  const lowestOrderMufMHz = Math.min(...perPoint.map((r) => r.lowestOrderMufMHz));
  const modeRatio = Math.min(...perPoint.map((r) => r.modeRatio));
  return { mufMHz: lowestOrderMufMHz * modeRatio, lowestOrderMufMHz, modeRatio, perPoint };
}

/** Diurnal absorption factor F(chi) = cos^p(0.881 chi), or 0.02 if greater, equation (21); chi in degrees. */
export function diurnalAbsorptionFactorP533(solarZenithDeg: number, exponent: number): number {
  requireFinite('solarZenithDeg', solarZenithDeg);
  requireFinite('exponent', exponent);
  if (solarZenithDeg < 0 || solarZenithDeg > 102) {
    throw new RftkDomainError(`solarZenithDeg = ${solarZenithDeg} deg is outside [0, 102]; P.533 caps the solar zenith angle at 102 deg`);
  }
  return Math.max(Math.cos(0.881 * solarZenithDeg * DEG) ** exponent, 0.02);
}

/** Longitudinal electron gyrofrequency f_L = |f_H sin I| at 100 km for magnetic dip I (deg), equation (23). MHz. */
export function longitudinalGyrofrequencyMHzP533(gyrofrequencyMHz: number, dipDeg: number): number {
  requirePositive('gyrofrequencyMHz', gyrofrequencyMHz, 'MHz');
  requireFinite('dipDeg', dipDeg);
  if (dipDeg < -90 || dipDeg > 90) throw new RftkDomainError(`dipDeg = ${dipDeg} deg is outside [-90, 90]`);
  return Math.abs(gyrofrequencyMHz * Math.sin(dipDeg * DEG));
}

export interface AbsorptionPenetrationPointP533 {
  /** AT_jnoon: absorption factor at local noon for R12 = 0, from Figure 1 (geographic latitude and month). Caller input. */
  absorptionFactorNoon: number;
  /** chi_j: solar zenith angle at the penetration point, deg; values above 102 are replaced by 102 as printed. */
  solarZenithDeg: number;
  /** chi_jnoon: solar zenith angle at local noon at the penetration point, deg. */
  solarZenithNoonDeg: number;
  /** f_Lj: longitudinal gyrofrequency at 100 km at the point, MHz (equation 23). */
  longitudinalGyrofrequencyMHz: number;
  /** phi_n(f_v / foE_j): absorption-layer penetration factor from Figure 2. Caller input. */
  penetrationFactor: number;
  /** p: diurnal absorption exponent from Figure 3 (modified magnetic dip and month). Caller input. */
  diurnalExponent: number;
}

export interface AbsorptionLossParamsP533 {
  /** Wave frequency f, MHz. */
  frequencyMHz: number;
  /** Angle of incidence at 110 km, deg (equation 12). */
  incidenceDeg: number;
  /** Smoothed sunspot number R12. */
  sunspotR12: number;
  /** The m penetration points of the whole n-hop mode (two per hop: reflection height 300 km, penetration height 90 km). */
  points: readonly AbsorptionPenetrationPointP533[];
}

/**
 * D-layer absorption loss of an n-hop mode, equation (20) of P.533-14 section 5.2.2:
 * L_i = (1 + 0.0067 R12) sec i sum_j [ AT_jnoon / (f + f_Lj)^2 * F(chi_j) / F(chi_jnoon) * phi_n(f_v / foE_j) ] dB,
 * with F of equation (21) (chi capped at 102 degrees as printed). The chart quantities are inputs of each point.
 */
export function absorptionLossDbP533(params: AbsorptionLossParamsP533): number {
  const { frequencyMHz: f, incidenceDeg, sunspotR12, points } = params;
  requirePositive('frequencyMHz', f, 'MHz');
  requireFinite('incidenceDeg', incidenceDeg);
  requireFinite('sunspotR12', sunspotR12);
  if (incidenceDeg < 0 || incidenceDeg >= 90) throw new RftkDomainError(`incidenceDeg = ${incidenceDeg} deg is outside [0, 90)`);
  if (points.length < 1) throw new RftkDomainError('points must hold at least one penetration point');
  let sum = 0;
  for (const p of points) {
    requireFinite('absorptionFactorNoon', p.absorptionFactorNoon);
    requireFinite('penetrationFactor', p.penetrationFactor);
    requireFinite('longitudinalGyrofrequencyMHz', p.longitudinalGyrofrequencyMHz);
    if (p.absorptionFactorNoon < 0 || p.penetrationFactor < 0) {
      throw new RftkDomainError('absorptionFactorNoon and penetrationFactor must be >= 0');
    }
    const fl = p.longitudinalGyrofrequencyMHz;
    if (!(f + fl > 0)) throw new RftkDomainError(`f + f_L = ${f + fl} MHz must be > 0`);
    const chi = Math.min(p.solarZenithDeg, 102);
    const chiNoon = Math.min(p.solarZenithNoonDeg, 102);
    const ratio = diurnalAbsorptionFactorP533(chi, p.diurnalExponent) / diurnalAbsorptionFactorP533(chiNoon, p.diurnalExponent);
    sum += (p.absorptionFactorNoon / (f + fl) ** 2) * ratio * p.penetrationFactor;
  }
  return (1 + 0.0067 * sunspotR12) * (1 / Math.cos(incidenceDeg * DEG)) * sum;
}

export type MufLossModeP533 = 'E' | 'F2';

/** Cap on the above-the-MUF loss of E modes, equation (25), dB. */
export const P533_E_MODE_ABOVE_MUF_LOSS_CAP_DB = 81;
/** Cap on the above-the-MUF loss of F2 modes, equation (26), dB. */
export const P533_F2_MODE_ABOVE_MUF_LOSS_CAP_DB = 62;

export interface AboveMufLossParamsP533 {
  /** Mode type: 'E' for equation (25), 'F2' for equation (26). */
  mode: MufLossModeP533;
  /** Wave frequency f, MHz. */
  frequencyMHz: number;
  /** Basic MUF f_b of the given mode (equations 1 and 3, or 7 and 8 for higher orders), MHz. */
  basicMufMHz: number;
}

/**
 * "Above-the-MUF" loss L_m of a mode, equations (24) to (26) of P.533-14 section 5.2.2. For f <= f_b, L_m = 0 (24).
 * For f > f_b: E modes L_m = 130 [(f/f_b) - 1]^2 dB, at most 81 dB (25); F2 modes L_m = 36 [(f/f_b) - 1]^(1/2) dB, at
 * most 62 dB (26). The basic MUF of the mode is the caller's (see f2BasicMufP533 and eLayerBasicMufMHzP533).
 */
export function aboveMufLossDbP533(params: AboveMufLossParamsP533): number {
  const { mode, frequencyMHz: f, basicMufMHz: fb } = params;
  requirePositive('frequencyMHz', f, 'MHz');
  requirePositive('basicMufMHz', fb, 'MHz');
  if (mode !== 'E' && mode !== 'F2') throw new RftkDomainError(`mode = ${String(mode)} must be 'E' or 'F2'`);
  if (f <= fb) return 0;
  const x = f / fb - 1;
  return mode === 'E'
    ? Math.min(130 * x ** 2, P533_E_MODE_ABOVE_MUF_LOSS_CAP_DB)
    : Math.min(36 * Math.sqrt(x), P533_F2_MODE_ABOVE_MUF_LOSS_CAP_DB);
}

/** Summed ground-reflection loss L_g = 2 (n - 1) dB at the intermediate reflection points of an n-hop mode, equation (27). */
export function groundReflectionLossDbP533(hops: number): number {
  if (!Number.isInteger(hops) || hops < 1) throw new RftkDomainError(`hops = ${hops} must be an integer >= 1`);
  return 2 * (hops - 1);
}
