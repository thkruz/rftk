/**
 * Union upper bound on the symbol error rate of an arbitrary two-dimensional constellation in AWGN, and the DVB-S2
 * 16APSK and 32APSK constellation points.
 *
 * Bound: Gallager, Principles of Digital Communication (MIT 6.450, Fall 2006) section 8.4.1: with ML detection the
 * decision regions are Voronoi regions, an error given symbol j is the union of the M - 1 events that the noise crosses
 * the perpendicular bisector to symbol k, and the union bound sums the crossing probabilities. Each crossing has
 * probability Q(d_jk / (2 sigma)) (the binary result of section 8.3: noise component along the line joining the two points,
 * variance sigma^2 = N0 / 2 per real dimension). With equiprobable symbols and the points scaled to unit mean energy,
 *   SER <= (1 / M) sum_j sum_{k != j} Q(d_jk sqrt(Es/N0) / sqrt 2)  (d_jk the distance between points j and k).
 * It is an upper bound, not the exact SER: it overcounts overlaps of the half planes, converges to the exact SER at high
 * Es/N0 and can exceed 1 at low Es/N0. It is a symbol error bound only; no bit error rate is given (the DVB-S2 APSK bit
 * mapping is not Gray, and no source prints a bit error formula).
 *
 * Constellations: ETSI EN 302 307-1 V1.4.1 sections 5.4.3 (16APSK: 4 + 12 points on rings R1, R2 = gamma R1, inner phases
 * pi/4 + k pi/2, outer pi/12 + k pi/6) and 5.4.4 (32APSK: 4 + 12 + 16 points, radii R1, R2 = gamma1 R1, R3 = gamma2 R1,
 * phases pi/4 + k pi/2, pi/12 + k pi/6, k pi/8), figures 11 and 12, scaled to unit average symbol energy (E = 1:
 * R1^2 + 3 R2^2 = 4 and R1^2 + 3 R2^2 + 4 R3^2 = 8). The ring ratios depend on the code rate (tables 9 and 10) and are caller inputs.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { qFunction } from './error-rate';

export interface ConstellationPoint {
  /** In-phase coordinate. */
  i: number;
  /** Quadrature coordinate. */
  q: number;
}

/**
 * Points of the DVB-S2 16APSK (`ringRatios = [gamma]`, gamma = R2 / R1) or 32APSK (`ringRatios = [gamma1, gamma2]`,
 * R2 / R1 and R3 / R1) constellation, scaled to unit average symbol energy. The order is inner ring, then the next rings.
 */
export function dvbs2ApskPoints(params: { family: '16APSK' | '32APSK'; ringRatios: number[] }): ConstellationPoint[] {
  const { family, ringRatios } = params;
  const counts = family === '16APSK' ? [4, 12] : [4, 12, 16];
  const phases = family === '16APSK' ? [Math.PI / 4, Math.PI / 12] : [Math.PI / 4, Math.PI / 12, 0];
  if (ringRatios.length !== counts.length - 1) {
    throw new RftkDomainError(`${family} needs ${counts.length - 1} ring ratio(s), got ${ringRatios.length}`);
  }
  const radii = [1];
  for (const r of ringRatios) {
    requireFinite('ringRatios', r);
    requirePositive('ringRatios', r, '');
    radii.push(r);
  }
  let energy = 0;
  let total = 0;
  for (let ring = 0; ring < counts.length; ring++) {
    const n = counts[ring] as number;
    energy += n * (radii[ring] as number) ** 2;
    total += n;
  }
  const scale = 1 / Math.sqrt(energy / total);
  const pts: ConstellationPoint[] = [];
  for (let ring = 0; ring < counts.length; ring++) {
    const n = counts[ring] as number;
    const radius = scale * (radii[ring] as number);
    for (let k = 0; k < n; k++) {
      const a = (phases[ring] as number) + (2 * Math.PI * k) / n;
      pts.push({ i: radius * Math.cos(a), q: radius * Math.sin(a) });
    }
  }
  return pts;
}

/**
 * Union upper bound on the symbol error rate of equiprobable `points` with ML detection in AWGN, at Es/N0 `esN0Db`
 * (Es the mean symbol energy of the points as given; the points are rescaled internally to unit mean energy). Gallager
 * 6.450 section 8.4.1. Not the exact SER: it is >= the exact value, tight at high Es/N0, and may exceed 1 at low Es/N0.
 * Coincident points are rejected.
 */
export function constellationUnionBoundSymbolErrorRate(params: { points: ConstellationPoint[]; esN0Db: number }): number {
  const { points } = params;
  requireFinite('esN0Db', params.esN0Db);
  if (points.length < 2) throw new RftkDomainError('at least two constellation points are needed');
  let energy = 0;
  for (const p of points) {
    requireFinite('point.i', p.i);
    requireFinite('point.q', p.q);
    energy += p.i * p.i + p.q * p.q;
  }
  energy /= points.length;
  requirePositive('mean symbol energy', energy, '');
  const esN0 = 10 ** (params.esN0Db / 10);
  // Q(d / (2 sigma)), sigma^2 = 1 / (2 Es/N0) for unit mean energy, so the argument is d_unit sqrt(Es/N0 / 2).
  const k = Math.sqrt(esN0 / (2 * energy));
  let sum = 0;
  for (const [a, pa] of points.entries()) {
    for (const [b, pb] of points.entries()) {
      if (a === b) continue;
      const d = Math.hypot(pa.i - pb.i, pa.q - pb.q);
      if (d === 0) throw new RftkDomainError(`constellation points ${a} and ${b} coincide`);
      sum += qFunction(d * k);
    }
  }
  return sum / points.length;
}
