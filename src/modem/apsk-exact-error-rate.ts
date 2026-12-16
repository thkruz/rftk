/**
 * Exact uncoded symbol and bit error rates of an arbitrary two-dimensional constellation in AWGN (coherent
 * nearest-point detection), and the bit labels of the DVB-S2 16APSK and 32APSK constellations.
 *
 * Method: S. Loyka, V. Kostina and F. Gagnon, "Error Rates of the Maximum-Likelihood Detector for Arbitrary
 * Constellations: Convex/Concave Behavior and Applications" (arXiv:1304.8102), section II, equations (4) to (9): for
 * equiprobable points and circular Gaussian noise the probability that point i is sent and point j decided is the
 * integral of the Gaussian density centred on point i over the whole decision cell of j (the cell is the intersection of
 * the half planes 2 (p_k - p_j) . x <= |p_k|^2 - |p_j|^2, k != j). Then
 *   SER = (1 / M) sum_i sum_{j != i} T[i, j],   BER = (1 / (M b)) sum_i sum_{j != i} d_H(label_i, label_j) T[i, j],
 * with b = log2 M bits per point, d_H the Hamming distance; every transition counts, neighbours or not. The points are
 * rescaled to unit mean energy, so each real noise component has variance 1 / (2 Es/N0).
 *
 * Numerics: each cell is a convex polygon (clipped against a box much larger than the noise), so between the x of its
 * vertices the lower and upper boundary are straight lines. Along x the Gaussian of the sent point is integrated with
 * 12-node Gauss-Legendre panels no wider than 1 sigma over the window sent x +- 12 sigma; along y the Gaussian mass
 * between the boundaries is a difference of two Q functions. The sums use the off-diagonal terms only, so the SER keeps
 * its relative precision when it is tiny. Truncation of the window and box is below 1e-30; the quadrature agrees with an
 * independent integration to better than 1e-12 relative (see the matrix row).
 *
 * Labels: ETSI EN 302 307-1 V1.4.1 (2014-11) section 5.4.3 figure 11 (16APSK) and section 5.4.4 figure 12 (32APSK), as
 * printed (most significant bit first). They are not Gray: neighbours differ in more than one bit in places.
 */
import { RftkDomainError, requireFinite } from '../core/validate';
import { type ConstellationPoint, dvbs2ApskPoints } from './apsk-union-bound';
import { qFunction } from './error-rate';

const PANEL_NODES = 12;
const PANEL_SIGMAS = 1;
const WINDOW_SIGMAS = 12;
const BOX_SIGMAS = 40;

/** Gauss-Legendre nodes and weights on [-1, 1] by Newton iteration on P_n (computed once). */
const GL: { x: number[]; w: number[] } = (() => {
  const n = PANEL_NODES;
  const x: number[] = [];
  const w: number[] = [];
  for (let i = 0; i < n; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let dp = 1;
    for (let it = 0; it < 100; it++) {
      let p0 = 1;
      let p1 = z;
      for (let k = 2; k <= n; k++) {
        const p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k;
        p0 = p1;
        p1 = p2;
      }
      dp = (n * (z * p1 - p0)) / (z * z - 1);
      const dz = p1 / dp;
      z -= dz;
      if (Math.abs(dz) < 1e-16) break;
    }
    x.push(z);
    w.push(2 / ((1 - z * z) * dp * dp));
  }
  return { x, w };
})();

/** P(lo < Y < hi) for Y ~ N(mean, sigma^2), from Q differences so tails keep relative precision. */
function gaussianMass(lo: number, hi: number, mean: number, sigma: number): number {
  const zl = (lo - mean) / sigma;
  const zh = (hi - mean) / sigma;
  if (zl >= 0) return qFunction(zl) - qFunction(zh);
  if (zh <= 0) return qFunction(-zh) - qFunction(-zl);
  return 1 - qFunction(-zl) - qFunction(zh);
}

type Poly = { x: number; y: number }[];

/** Sutherland-Hodgman clip of a convex polygon to the half plane a x + b y <= c. */
function clip(poly: Poly, a: number, b: number, c: number): Poly {
  const out: Poly = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i] as { x: number; y: number };
    const q = poly[(i + 1) % poly.length] as { x: number; y: number };
    const fp = a * p.x + b * p.y - c;
    const fq = a * q.x + b * q.y - c;
    if (fp <= 0) out.push(p);
    if (fp < 0 !== fq < 0 && fp !== fq && fp !== 0 && fq !== 0) {
      const t = fp / (fp - fq);
      out.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) });
    }
  }
  return out;
}

function validatePoints(points: ConstellationPoint[]): void {
  if (points.length < 2) throw new RftkDomainError('at least two constellation points are needed');
  for (const p of points) {
    requireFinite('point.i', p.i);
    requireFinite('point.q', p.q);
  }
}

/** Transition probabilities T[i][j] (j != i; the diagonal is left 0) for unit-mean-energy points. */
function transitionMatrix(points: ConstellationPoint[], esN0: number): number[][] {
  const m = points.length;
  const sigma = Math.sqrt(1 / (2 * esN0));
  let maxR = 0;
  for (const p of points) maxR = Math.max(maxR, Math.hypot(p.i, p.q));
  const box = maxR + BOX_SIGMAS * sigma;
  const t: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  for (let j = 0; j < m; j++) {
    const pj = points[j] as ConstellationPoint;
    let poly: Poly = [
      { x: -box, y: -box },
      { x: box, y: -box },
      { x: box, y: box },
      { x: -box, y: box },
    ];
    const uppers: { m: number; q: number }[] = [{ m: 0, q: box }];
    const lowers: { m: number; q: number }[] = [{ m: 0, q: -box }];
    for (let k = 0; k < m; k++) {
      if (k === j) continue;
      const pk = points[k] as ConstellationPoint;
      const a = 2 * (pk.i - pj.i);
      const b = 2 * (pk.q - pj.q);
      const c = pk.i * pk.i + pk.q * pk.q - (pj.i * pj.i + pj.q * pj.q);
      if (a === 0 && b === 0) throw new RftkDomainError(`constellation points ${j} and ${k} coincide`);
      poly = clip(poly, a, b, c);
      // A boundary within 1e-12 (relative) of vertical limits x only; the polygon vertices already carry that limit, and a
      // slope of -a / b near 1e12 would lose all precision in q + m x.
      if (Math.abs(b) < 1e-12 * Math.hypot(a, b)) continue;
      if (b > 0) uppers.push({ m: -a / b, q: c / b });
      else lowers.push({ m: -a / b, q: c / b });
    }
    const xs = [...new Set(poly.map((v) => v.x))].sort((p, q) => p - q);
    for (let s = 0; s + 1 < xs.length; s++) {
      const u = xs[s] as number;
      const v = xs[s + 1] as number;
      if (!(v > u)) continue;
      for (let i = 0; i < m; i++) {
        if (i === j) continue;
        const pi = points[i] as ConstellationPoint;
        const a0 = Math.max(u, pi.i - WINDOW_SIGMAS * sigma);
        const b0 = Math.min(v, pi.i + WINDOW_SIGMAS * sigma);
        if (!(b0 > a0)) continue;
        const panels = Math.max(1, Math.ceil((b0 - a0) / (PANEL_SIGMAS * sigma)));
        const h = (b0 - a0) / panels;
        let acc = 0;
        for (let pn = 0; pn < panels; pn++) {
          const mid = a0 + (pn + 0.5) * h;
          for (let g = 0; g < PANEL_NODES; g++) {
            const x = mid + 0.5 * h * (GL.x[g] as number);
            let lo = -Infinity;
            let hi = Infinity;
            for (const L of lowers) lo = Math.max(lo, L.q + L.m * x);
            for (const U of uppers) hi = Math.min(hi, U.q + U.m * x);
            if (!(hi > lo)) continue;
            const dx = (x - pi.i) / sigma;
            const dens = Math.exp(-0.5 * dx * dx) / (sigma * Math.sqrt(2 * Math.PI));
            acc += 0.5 * h * (GL.w[g] as number) * dens * gaussianMass(lo, hi, pi.q, sigma);
          }
        }
        (t[i] as number[])[j] = ((t[i] as number[])[j] as number) + acc;
      }
    }
  }
  return t;
}

function hamming(a: number, b: number): number {
  let x = a ^ b;
  let c = 0;
  while (x) {
    c += x & 1;
    x >>>= 1;
  }
  return c;
}

export interface ConstellationErrorRates {
  /** Exact symbol error rate. */
  symbolErrorRate: number;
  /** Exact bit error rate for the given labels. */
  bitErrorRate: number;
  /** Bits per symbol b = log2 M. */
  bitsPerSymbol: number;
}

/**
 * Exact SER and BER of equiprobable `points` with the given binary `labels` (labels[i] is the integer label of
 * points[i], unique, in 0 .. M - 1, M a power of two) for coherent nearest-point detection in AWGN at Es/N0 `esN0Db`.
 * The points are rescaled to unit mean energy. The exact SER never exceeds the union bound
 * `constellationUnionBoundSymbolErrorRate`.
 */
export function constellationExactErrorRates(params: {
  points: ConstellationPoint[];
  labels: number[];
  esN0Db: number;
}): ConstellationErrorRates {
  const { points, labels } = params;
  requireFinite('esN0Db', params.esN0Db);
  validatePoints(points);
  const m = points.length;
  const bits = Math.log2(m);
  if (!Number.isInteger(bits)) throw new RftkDomainError(`the number of points (${m}) must be a power of two`);
  if (labels.length !== m) throw new RftkDomainError(`labels has ${labels.length} entries for ${m} points`);
  const seen = new Set<number>();
  for (const l of labels) {
    if (!Number.isInteger(l) || l < 0 || l >= m) throw new RftkDomainError(`label ${l} is not an integer in 0 .. ${m - 1}`);
    if (seen.has(l)) throw new RftkDomainError(`label ${l} is used twice`);
    seen.add(l);
  }
  let energy = 0;
  for (const p of points) energy += p.i * p.i + p.q * p.q;
  energy /= m;
  if (!(energy > 0)) throw new RftkDomainError('mean symbol energy must be positive');
  const scale = 1 / Math.sqrt(energy);
  const unit = points.map((p) => ({ i: p.i * scale, q: p.q * scale }));
  const t = transitionMatrix(unit, 10 ** (params.esN0Db / 10));
  let ser = 0;
  let ber = 0;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      if (i === j) continue;
      const v = (t[i] as number[])[j] as number;
      ser += v;
      ber += v * hamming(labels[i] as number, labels[j] as number);
    }
  }
  return { symbolErrorRate: ser / m, bitErrorRate: ber / (m * bits), bitsPerSymbol: bits };
}

// Figure 11 (16APSK) and figure 12 (32APSK), MSB first, ordered as the points of dvbs2ApskPoints (ring by ring, counter-clockwise
// from the first ring phase).
const LABELS_16APSK = [
  0b1100,
  0b1110,
  0b1111,
  0b1101, // inner ring at pi/4 + k pi/2
  0b0100,
  0b0000,
  0b1000,
  0b1010,
  0b0010,
  0b0110,
  0b0111,
  0b0011,
  0b1011,
  0b1001,
  0b0001,
  0b0101, // outer ring at pi/12 + k pi/6
];
const LABELS_32APSK = [
  0b10001,
  0b10101,
  0b10111,
  0b10011, // inner ring at pi/4 + k pi/2
  0b10000,
  0b00000,
  0b00001,
  0b00101,
  0b00100,
  0b10100,
  0b10110,
  0b00110,
  0b00111,
  0b00011,
  0b00010,
  0b10010, // middle ring at pi/12 + k pi/6
  0b11000,
  0b01000,
  0b11001,
  0b01001,
  0b01101,
  0b11101,
  0b01100,
  0b11100,
  0b11110,
  0b01110,
  0b11111,
  0b01111,
  0b01011,
  0b11011,
  0b01010,
  0b11010, // outer ring at k pi/8
];

/** Bit labels printed in ETSI EN 302 307-1 figures 11 and 12, in the point order of {@link dvbs2ApskPoints}. */
export function dvbs2ApskLabels(family: '16APSK' | '32APSK'): number[] {
  return family === '16APSK' ? [...LABELS_16APSK] : [...LABELS_32APSK];
}

/**
 * Exact uncoded SER and BER of DVB-S2 16APSK or 32APSK with the printed bit labels (ETSI EN 302 307-1 figures 11 and 12).
 * `ringRatios` are the caller's gamma (16APSK) or gamma1, gamma2 (32APSK) of tables 9 and 10; Es/N0 is the mean symbol
 * energy to noise density ratio. No FEC and no non-linear channel.
 */
export function dvbs2ApskExactErrorRates(params: {
  family: '16APSK' | '32APSK';
  ringRatios: number[];
  esN0Db: number;
}): ConstellationErrorRates {
  return constellationExactErrorRates({
    points: dvbs2ApskPoints({ family: params.family, ringRatios: params.ringRatios }),
    labels: dvbs2ApskLabels(params.family),
    esN0Db: params.esN0Db,
  });
}
