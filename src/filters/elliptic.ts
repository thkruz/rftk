/**
 * Elliptic (Cauer) analog low-pass prototype: power ratio, phase, group delay, transmission zeros and stop-band edge.
 *
 * Definition (Analog Devices, Basic Linear Design, chapter 8, "Elliptical", pp. 8.26 to 8.27): equiripple in both bands,
 * |H|^2 = 1 / (1 + eps^2 R_n(xi, w)^2) with the Chebyshev rational function R_n, pass-band ripple Rp (eps^2 = 10^(Rp/10) - 1),
 * pass-band edge at 1 rad/s where the gain first leaves the ripple band, and stop-band attenuation at least Rs from the
 * stop-band edge xi = 1 / k onward. The ADI text gives the parameters but no pole formulas; the zeros and poles follow the
 * degree-equation construction of Orfanidis, Lecture Notes on Elliptic Filter Design, as implemented by SciPy 1.15.3 ellipap
 * (the guide in the validation library cites both). With the discrimination ratio k1^2 = eps^2 / (10^(Rs/10) - 1) and the
 * modulus m = k^2 from the degree equation n K'(m) / K(m) = K'(k1^2) / K(k1^2) (solved by the nome series, 7 terms; the docstring of SciPy's _ellipdeg prints the two ratios inverted, its code follows this form),
 *   zeros  z_j = j / (k sn(j K(m) / n | m)),  j = 1 - n mod 2, ..., n - 1 step 2  (the j = 0 term of an odd order is the zero at infinity),
 *   poles  p_j = -(cn dn sn' cn' + j sn dn') / (1 - (dn sn')^2),  sn, cn, dn at j K / n with parameter m, primes at v0 with 1 - m,
 *   v0 = K(m) sc^-1(1 / eps | 1 - k1^2) / (n K(k1^2)).
 * The Jacobi functions come from the arithmetic-geometric mean (Abramowitz and Stegun 16.4) and the incomplete integral
 * sc^-1 from Carlson's R_F, not from SciPy's Cephes. DC gain is 1 for odd order and 10^(-Rp/20) for even order. Lossless
 * prototype; frequency scaling only. Orders 1 to 30.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { bandstopOmega, type Pole, type Prototype, prototypeDelay, prototypePhase, prototypePower } from './prototype-response';

export interface EllipticLowpassParams {
  /** Frequency at which the response is evaluated, Hz. */
  frequencyHz: number;
  /** Pass-band edge: the frequency at which the gain first leaves the ripple band (-Rp dB), Hz (> 0). */
  cornerHz: number;
  /** Number of poles (integer 1 to 30). */
  order: number;
  /** Pass-band ripple Rp, dB (> 0). */
  rippleDb: number;
  /** Minimum stop-band attenuation Rs, dB (> Rp). */
  stopbandDb: number;
}

const MAX_ORDER = 30;

/** Carlson symmetric integral R_F(x, y, z) by duplication. */
function carlsonRf(x0: number, y0: number, z0: number): number {
  let x = x0;
  let y = y0;
  let z = z0;
  let mu = 0;
  let dx = 0;
  let dy = 0;
  let dz = 0;
  for (let i = 0; i < 100; i++) {
    const lam = Math.sqrt(x * y) + Math.sqrt(y * z) + Math.sqrt(z * x);
    x = (x + lam) / 4;
    y = (y + lam) / 4;
    z = (z + lam) / 4;
    mu = (x + y + z) / 3;
    dx = (mu - x) / mu;
    dy = (mu - y) / mu;
    dz = (mu - z) / mu;
    if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) < 5e-4) break;
  }
  const e2 = dx * dy - dz * dz;
  const e3 = dx * dy * dz;
  return (1 - e2 / 10 + e3 / 14 + (e2 * e2) / 24 - (3 * e2 * e3) / 44) / Math.sqrt(mu);
}

/** Complete elliptic integral of the first kind K(m) = R_F(0, 1 - m, 1); `oneMinusM` is passed directly to keep small values exact. */
const completeK = (oneMinusM: number): number => carlsonRf(0, oneMinusM, 1);

/** Jacobi sn, cn, dn of real u, parameter m (A&S 16.4, descending Landen / AGM). */
function jacobi(u: number, m: number, oneMinusM: number): { sn: number; cn: number; dn: number } {
  const a = [1];
  const c = [Math.sqrt(m)];
  let b = Math.sqrt(oneMinusM);
  let n = 0;
  while (Math.abs(c[n] as number) > 1e-17 && n < 40) {
    const an = a[n] as number;
    c.push((an - b) / 2);
    a.push((an + b) / 2);
    b = Math.sqrt(an * b);
    n++;
  }
  let phi = 2 ** n * (a[n] as number) * u;
  for (let i = n; i >= 1; i--) {
    phi = (phi + Math.asin(((c[i] as number) / (a[i] as number)) * Math.sin(phi))) / 2;
  }
  const sn = Math.sin(phi);
  const cn = Math.cos(phi);
  // 1 - m sn^2 = (1 - m) + m cn^2 keeps full precision near m = 1
  return { sn, cn, dn: Math.sqrt(oneMinusM + m * cn * cn) };
}

interface Design {
  m: number;
  prototype: Prototype;
}

function design(order: number, rippleDb: number, stopbandDb: number): Design {
  const eps2 = Math.expm1((rippleDb * Math.LN10) / 10);
  const eps = Math.sqrt(eps2);
  if (order === 1) {
    return { m: 0, prototype: { zeros: [], poles: [{ re: -1 / eps, im: 0 }], gain: 1 / eps } };
  }
  const ck1Sq = eps2 / Math.expm1((stopbandDb * Math.LN10) / 10);
  // 1 - k1^2 = (10^(Rs/10) - 10^(Rp/10)) / (10^(Rs/10) - 1), without cancellation when Rs is close to Rp
  const oneMinusCk1Sq =
    (Math.exp((rippleDb * Math.LN10) / 10) * Math.expm1(((stopbandDb - rippleDb) * Math.LN10) / 10)) /
    Math.expm1((stopbandDb * Math.LN10) / 10);
  const k1 = completeK(oneMinusCk1Sq);
  const k1p = completeK(ck1Sq);
  // degree equation n K'(m) / K(m) = K1' / K1 through the nome series. The ratio r = K'(m) / K(m) is solved for the modulus
  // either from the nome q = exp(-pi r) (r >= 1, rapidly convergent) or, for r < 1 where the modulus is near 1 and the
  // series in q would not converge, from the complementary nome q' = exp(-pi / r) with m and 1 - m exchanged (Jacobi imaginary
  // transformation). The smaller of m and 1 - m is formed directly from the nome series and the other as its complement.
  const r = k1p / k1 / order;
  const direct = r >= 1;
  const qn = Math.exp(direct ? -Math.PI * r : -Math.PI / r);
  let num = 0;
  for (let i = 0; i <= 7; i++) num += qn ** (i * (i + 1));
  let den = 1;
  for (let i = 1; i <= 8; i++) den += 2 * qn ** (i * i);
  // theta2^4 / theta3^4 at the nome used; the complement (near 1 in the other branch) is taken as 1 - small, which is exact to
  // rounding because the small one is the only quantity that can be resolved
  const small = 16 * qn * (num / den) ** 4;
  const m = direct ? small : 1 - small;
  const oneMinusM = direct ? 1 - small : small;
  if (!(oneMinusM > Number.EPSILON)) {
    // 1 / k = 1 + (1 - m) / 2 + ...: below the unit roundoff the stop-band edge and the transmission zeros are the same binary64
    // number as the pass-band edge, so the pass band, transition band and stop band can no longer be told apart.
    throw new RftkDomainError(
      `order = ${order}, rippleDb = ${rippleDb}, stopbandDb = ${stopbandDb}: the transition band is narrower than the binary64 unit roundoff (stop-band edge ratio 1 + ${oneMinusM / 2}); reduce the order or widen the gap between rippleDb and stopbandDb`,
    );
  }
  const capK = completeK(oneMinusM);
  const sc1 = (() => {
    const phi = Math.atan(1 / eps);
    const s2 = 1 / eps2 / (1 + 1 / eps2);
    const c2 = 1 / (1 + 1 / eps2);
    return Math.sin(phi) * carlsonRf(c2, c2 + ck1Sq * s2, 1);
  })();
  const v0 = (capK * sc1) / (order * k1);
  const prim = jacobi(v0, oneMinusM, m);
  const sp = prim.sn;
  const cp = prim.cn;
  const dp = prim.dn;
  const sSq = sp * sp;
  const t = Math.sqrt(m);
  const zeroPairs: { z: number; dz: number }[] = [];
  const upperPoles: { re: number; im: number; unitOffset: number }[] = [];
  // Near m = 1 the zeros z = 1 / (sqrt(m) sn u) and the pole frequencies |Im p| bunch up at 1, and the distances z - 1 and
  // 1 - |Im p| cannot be recovered from the doubles. Two evaluations are made for each j: the direct one at u = j K / n, and one
  // from the complement v = K - u (sn u = cn v / dn v, cn u = sqrt(1 - m) sn v / dn v, dn u = sqrt(1 - m) / dn v, A&S 16.8), whose
  // distances have closed forms with no cancellation:
  //   z - 1 = (1 - m) / ((D + sqrt(m) C) sqrt(m) C),
  //   1 - |Im p| = (1 - m) br / ((E + C D dn') E)  with  br = D^2 (S^2 (1 - sn'^2) - sn'^2) + (1 - m) sn'^4,
  // S, C, D are sn, cn, dn of v, E = D^2 - (1 - m) sn'^2, and the primed functions are taken at v0 with parameter 1 - m.
  // The complement carries the relative error of cn v (an absolute rounding error of the amplitude divided by cn v), the direct
  // evaluation an absolute error of one rounding in 1 - |Im p|; the complement is used when its estimated absolute error
  // (distance / cn v) is the smaller.
  for (let j = 1 - (order % 2); j < order; j += 2) {
    const u = (j * capK) / order;
    const jd = j === 0 ? { sn: 0, cn: 1, dn: 1 } : jacobi(u, m, oneMinusM);
    const ddir = 1 - (jd.dn * sp) ** 2;
    let re = -(jd.cn * jd.dn * sp * cp) / ddir;
    let imAbs = (jd.sn * dp) / ddir;
    let offset = 1 - imAbs;
    let z = 1 / (t * jd.sn);
    let dz = z - 1;
    if (j !== 0) {
      const jc = jacobi(((order - j) * capK) / order, m, oneMinusM);
      const dv = Math.sqrt(jc.cn * jc.cn + oneMinusM * jc.sn * jc.sn);
      const e = dv * dv - oneMinusM * sSq;
      const br = dv * dv * (jc.sn * jc.sn * (1 - sSq) - sSq) + oneMinusM * sSq * sSq;
      const offsetC = (oneMinusM * br) / ((e + jc.cn * dv * dp) * e);
      if (Math.abs(offsetC) < jc.cn) {
        offset = offsetC;
        imAbs = (jc.cn * dv * dp) / e;
        re = -(oneMinusM * jc.sn * sp * cp) / e;
        z = dv / (t * jc.cn);
        dz = oneMinusM / ((dv + t * jc.cn) * t * jc.cn);
      }
      zeroPairs.push({ z, dz });
    }
    upperPoles.push({ re, im: imAbs, unitOffset: offset });
  }
  const poles: Pole[] = [];
  for (const p of upperPoles) {
    poles.push({ re: p.re, im: -p.im, unitOffset: p.unitOffset });
    if (Math.abs(p.im) > 2e-16 * Math.hypot(1, p.re)) poles.push({ re: p.re, im: p.im, unitOffset: p.unitOffset });
  }
  zeroPairs.sort((x, y) => x.z - y.z);
  const zeros = zeroPairs.map((q) => q.z);
  let prodP = 1;
  for (const p of poles) prodP *= Math.hypot(p.re, p.im);
  let prodZ = 1;
  for (const z of zeros) prodZ *= z * z;
  let gain = prodP / prodZ;
  if (order % 2 === 0) gain /= Math.sqrt(1 + eps2);
  return { m, prototype: { zeros, zeroOffsets: zeroPairs.map((q) => q.dz), poles, gain } };
}

function check(p: EllipticLowpassParams): number {
  requireFinite('order', p.order);
  if (!Number.isInteger(p.order) || p.order < 1 || p.order > MAX_ORDER) {
    throw new RftkDomainError(`order = ${p.order} must be an integer from 1 to ${MAX_ORDER}`);
  }
  requireFinite('rippleDb', p.rippleDb);
  requirePositive('rippleDb', p.rippleDb, 'dB');
  requireFinite('stopbandDb', p.stopbandDb);
  if (!(p.stopbandDb > p.rippleDb)) throw new RftkDomainError(`stopbandDb = ${p.stopbandDb} must exceed rippleDb = ${p.rippleDb}`);
  requireFinite('frequencyHz', p.frequencyHz);
  requirePositive('cornerHz', p.cornerHz, 'Hz');
  return p.frequencyHz / p.cornerHz;
}

/** Power transmission |H|^2 of the elliptic low-pass: 1 at DC for odd order, 10^(-Rp/10) for even order. */
export function ellipticLowpassPowerRatio(p: EllipticLowpassParams): number {
  const w = check(p);
  return prototypePower(design(p.order, p.rippleDb, p.stopbandDb).prototype, w);
}

/** Phase of the elliptic low-pass transmission, radians (jumps by +-pi at each transmission zero). */
export function ellipticLowpassPhaseRad(p: EllipticLowpassParams): number {
  const w = check(p);
  return prototypePhase(design(p.order, p.rippleDb, p.stopbandDb).prototype, w);
}

/** Group delay -d(phase)/d(omega) of the elliptic low-pass, seconds (the delay of the poles; zeros on the axis add none). */
export function ellipticLowpassGroupDelayS(p: EllipticLowpassParams): number {
  const w = check(p);
  return prototypeDelay(design(p.order, p.rippleDb, p.stopbandDb).prototype, w) / (2 * Math.PI * p.cornerHz);
}

/**
 * Stop-band edge 1 / k (k = sqrt m from the degree equation) and the finite transmission-zero frequencies, both as
 * multiples of the pass-band edge. At the stop-band edge the gain is exactly -Rs dB. Order 1 has no zero and no finite edge
 * (the edge is Infinity).
 */
export function ellipticLowpassStopbandGeometry(p: { order: number; rippleDb: number; stopbandDb: number }): {
  stopbandEdgeRatio: number;
  zeroRatios: number[];
} {
  const w = check({ ...p, frequencyHz: 0, cornerHz: 1 });
  void w;
  const d = design(p.order, p.rippleDb, p.stopbandDb);
  return { stopbandEdgeRatio: d.m === 0 ? Number.POSITIVE_INFINITY : 1 / Math.sqrt(d.m), zeroRatios: [...d.prototype.zeros] };
}

export interface EllipticBandstopParams {
  /** Frequency at which the response is evaluated, Hz (>= 0). */
  frequencyHz: number;
  /** Geometric centre sqrt(f1 f2) of the two pass-band edges, Hz (> 0). */
  centreHz: number;
  /** Separation of the two pass-band edges B = f2 - f1, Hz (> 0). */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer 1 to 30). */
  order: number;
  /** Pass-band ripple Rp, dB (> 0). */
  rippleDb: number;
  /** Minimum stop-band attenuation Rs, dB (> Rp). */
  stopbandDb: number;
}

/**
 * Power transmission |H|^2 of the elliptic band-stop: the low-pass prototype of {@link ellipticLowpassPowerRatio} at
 * Omega = B f / |f0^2 - f^2| (the exact low-pass to band-stop mapping S = B s / (s^2 + f0^2) taken in magnitude, as for the
 * Chebyshev band-pass). The two pass-band edges f1, f2 (f1 f2 = f0^2, f2 - f1 = B) are the two frequencies where Omega = 1,
 * with gain -Rp dB; the stop band is centred on f0 and is at least Rs dB down from the stop-band edge Omega = 1 / k outward.
 * At exactly f = f0 the prototype is evaluated at infinite frequency: 0 for odd order, and for even order a finite value
 * (the even-order elliptic prototype does not reach 0 at infinity; the limit is the square of its gain constant, at most
 * 10^(-Rs/10)).
 * Above Omega = 2 the prototype is evaluated in reciprocal form, so there is no overflow up to order 30 for any f. Near the pass-band edge the zero and pole offsets from 1 are carried, so the edge response keeps its accuracy.
 */
export function ellipticBandstopPowerRatio(p: EllipticBandstopParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  if (p.frequencyHz < 0) throw new RftkDomainError(`frequencyHz = ${p.frequencyHz} must be >= 0`);
  requirePositive('centreHz', p.centreHz, 'Hz');
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  check({ ...p, frequencyHz: 0, cornerHz: 1 });
  const proto = design(p.order, p.rippleDb, p.stopbandDb).prototype;
  const omega = bandstopOmega(p.frequencyHz, p.centreHz, p.bandwidthHz);
  return prototypePower(proto, omega);
}
