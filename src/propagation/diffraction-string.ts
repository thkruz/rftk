/**
 * Stretched-string identification and obstruction grouping for multiple isolated cylinders, ITU-R P.526-16 section 4.4.
 *
 * Three things are kept apart here, and in the validation matrix.
 *
 * Published (section 4.4, equation 44): viewed from string point s, profile sample i > s has the elevation
 *   e_i = (h_i - h_s) / d_si - d_si / (2 a_e),
 * and each string point is the sample with the highest elevation as seen from the previous string point, from the
 * transmitter to the receiver. Samples at spacings of 250 m or less that are consecutive string points, other than the
 * terminals, form one obstruction.
 *
 * Derived equivalence (not printed): with H_i = h_i - d_i^2 / (2 a_e) the elevation seen from s is
 *   e_i = (H_i - H_s) / d_si + d_s / a_e,
 * whose second term does not depend on i. The sample with the highest e_i therefore is the sample with the steepest
 * slope of H from s, and the string points are the vertices of the upper convex hull of the points (d_i, H_i),
 * collinear points included. The hull is built in one pass; no search over all later samples is needed.
 *
 * Implementation policy (not printed): the Recommendation does not say which sample is taken when two samples have
 * exactly the same highest elevation. This module takes the nearest one. Seen from that sample the farther one then
 * has the highest elevation again, so every collinear contact becomes a string point (the hull keeps collinear points).
 * Ties are decided in double precision: exactly collinear contacts are kept only when the arithmetic is exact for the
 * inputs.
 *
 * Distances and heights share one length unit, as eq 44 requires, and the effective Earth radius (k x 6371 km) is in the
 * same unit. The 250 m rule needs that unit, so the caller gives its size in metres.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';

/** Largest sample spacing, metres, at which consecutive string points are one obstruction (section 4.4, after eq 44). */
export const P526_STRING_GROUP_SPACING_M = 250;

/** A terrain profile with the effective Earth radius: first and last samples are the transmitter and receiver. */
export interface StringProfileP526 {
  /** Distances from the transmitter, strictly increasing, in one length unit. */
  distances: readonly number[];
  /** Heights above sea level, same unit, same length as `distances`. */
  heights: readonly number[];
  /** Effective Earth radius a_e = k x 6371 km, in the same length unit. */
  effectiveEarthRadius: number;
}

export interface StringObstructionsInputP526 extends StringProfileP526 {
  /** Size of the profile length unit in metres (1000 for kilometres, 1 for metres), for the 250 m rule. */
  lengthUnitM: number;
}

/** One obstruction as profile indices: the w, x, y, z of Fig. 14, with the neighbours p = x - 1 and q = y + 1. */
export interface StringObstructionP526 {
  w: number;
  x: number;
  y: number;
  z: number;
  p: number;
  q: number;
  /** True when the obstruction is one string point (x = y). */
  singlePoint: boolean;
}

export interface StringObstructionsP526 {
  /** Indices of all string points, terminals included, ascending. */
  stringPoints: number[];
  obstructions: StringObstructionP526[];
}

function checkProfile(p: StringProfileP526): number {
  const n = p.distances.length;
  if (n < 2) throw new RftkDomainError(`the profile needs at least 2 samples (transmitter and receiver), got ${n}`);
  if (p.heights.length !== n) throw new RftkDomainError(`heights has ${p.heights.length} samples, distances has ${n}`);
  requirePositive('effectiveEarthRadius', p.effectiveEarthRadius, 'length unit');
  for (let i = 0; i < n; i++) {
    requireFinite(`distances[${i}]`, p.distances[i] as number);
    requireFinite(`heights[${i}]`, p.heights[i] as number);
    if (i > 0 && !((p.distances[i] as number) > (p.distances[i - 1] as number))) {
      throw new RftkDomainError(`distances must be strictly increasing, distances[${i}] <= distances[${i - 1}]`);
    }
  }
  return n;
}

/**
 * Stretched-string points of a profile, P.526-16 section 4.4 equation 44: indices of the samples a string stretched over
 * the profile from transmitter to receiver touches, terminals included, collinear contacts included.
 * Computed as the upper convex hull of (d_i, h_i - d_i^2 / (2 a_e)); see the module comment for the equivalence with the
 * sample-by-sample search of eq 44 and for the exact-tie policy.
 */
export function stretchedStringPointsP526(profile: StringProfileP526): number[] {
  const n = checkProfile(profile);
  const a = profile.effectiveEarthRadius;
  const x = profile.distances;
  const y: number[] = new Array(n);
  for (let i = 0; i < n; i++) y[i] = (profile.heights[i] as number) - ((x[i] as number) * (x[i] as number)) / (2 * a);
  const hull: number[] = [];
  for (let i = 0; i < n; i++) {
    while (hull.length >= 2) {
      const i1 = hull[hull.length - 2] as number;
      const i2 = hull[hull.length - 1] as number;
      const cross =
        ((x[i2] as number) - (x[i1] as number)) * ((y[i] as number) - (y[i1] as number)) -
        ((y[i2] as number) - (y[i1] as number)) * ((x[i] as number) - (x[i1] as number));
      // cross > 0: i2 lies strictly below the chord i1 -> i, so the string does not touch it. cross = 0 keeps the collinear contact.
      if (cross > 0) hull.pop();
      else break;
    }
    hull.push(i);
  }
  return hull;
}

/**
 * String points grouped into obstructions, P.526-16 section 4.4: consecutive profile samples that are string points, other
 * than the transmitter and receiver, and are spaced 250 m or less apart (`P526_STRING_GROUP_SPACING_M`) form one
 * obstruction. The rule is applied to each pair of neighbouring samples, so a profile with uneven spacing groups only the
 * closely spaced runs. Each obstruction carries the indices w, x, y, z of Fig. 14 and p = x - 1, q = y + 1 for Attachment 1.
 */
export function stringObstructionsP526(input: StringObstructionsInputP526): StringObstructionsP526 {
  const n = checkProfile(input);
  requirePositive('lengthUnitM', input.lengthUnitM, 'm');
  const stringPoints = stretchedStringPointsP526(input);
  const interior = stringPoints.filter((i) => i > 0 && i < n - 1);
  const obstructions: StringObstructionP526[] = [];
  let k = 0;
  while (k < interior.length) {
    let last = k;
    while (last + 1 < interior.length) {
      const i = interior[last] as number;
      const j = interior[last + 1] as number;
      const spacingM = ((input.distances[j] as number) - (input.distances[i] as number)) * input.lengthUnitM;
      if (j === i + 1 && spacingM <= P526_STRING_GROUP_SPACING_M) last++;
      else break;
    }
    const xi = interior[k] as number;
    const yi = interior[last] as number;
    const at = (idx: number) => stringPoints.indexOf(idx);
    obstructions.push({
      w: stringPoints[at(xi) - 1] as number,
      x: xi,
      y: yi,
      z: stringPoints[at(yi) + 1] as number,
      p: xi - 1,
      q: yi + 1,
      singlePoint: xi === yi,
    });
    k = last + 1;
  }
  return { stringPoints, obstructions };
}
