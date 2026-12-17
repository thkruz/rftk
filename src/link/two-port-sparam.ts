/**
 * Complex two-port scattering and chain (ABCD) matrices with equal real reference impedances, plus the S-matrix checks
 * (reciprocity, passivity, unitarity) and the non-ideal four-port directional coupler of J. Stiles, The University of
 * Kansas, EECS 622 lecture notes, section 3G (The Directional Coupler, PDF p. 17).
 *
 * Conventions (explicit, Qucs Technical Papers section 15.1.3, figure 15.1 and equation 15.14): both port currents
 * I1 and I2 point INTO the two-port; the chain matrix relates [V1; I1] = [[A, B], [C, D]] [V2; -I2], so the chain
 * matrix of a cascade is the product A = A1 A2 in signal-flow order (port 2 of the first device joins port 1 of the
 * next). S parameters are voltage-wave coefficients a = (V + Z0 I) / (2 sqrt(Z0)), b = (V - Z0 I) / (2 sqrt(Z0)) with
 * the same real Z0 at both ports, so S[i][j] is the wave leaving port i+1 (0-based i) per wave entering port j+1.
 *
 * Complex numbers are plain `{ re, im }` objects. Frequency dependence, unequal or complex reference impedances and
 * noise are not modelled; the caller evaluates a device at one frequency.
 */
import type { Complex } from '../core/transmission-line';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

/** Two-port S parameters, `sXY` = wave out of port X per wave into port Y. */
export interface TwoPortS {
  s11: Complex;
  s12: Complex;
  s21: Complex;
  s22: Complex;
}

/** Chain (ABCD) parameters in the convention [V1; I1] = [[A, B], [C, D]] [V2; -I2] (Qucs equation 15.14). */
export interface TwoPortAbcd {
  a: Complex;
  b: Complex;
  c: Complex;
  d: Complex;
}

const add = (x: Complex, y: Complex): Complex => ({ re: x.re + y.re, im: x.im + y.im });
const sub = (x: Complex, y: Complex): Complex => ({ re: x.re - y.re, im: x.im - y.im });
const mul = (x: Complex, y: Complex): Complex => ({ re: x.re * y.re - x.im * y.im, im: x.re * y.im + x.im * y.re });
const scale = (x: Complex, k: number): Complex => ({ re: x.re * k, im: x.im * k });
const abs2 = (x: Complex): number => x.re * x.re + x.im * x.im;
const div = (x: Complex, y: Complex): Complex => {
  const d = abs2(y);
  return { re: (x.re * y.re + x.im * y.im) / d, im: (x.im * y.re - x.re * y.im) / d };
};
const ONE: Complex = { re: 1, im: 0 };

function requireComplex(name: string, z: Complex): void {
  requireFinite(`${name}.re`, z.re);
  requireFinite(`${name}.im`, z.im);
}

/**
 * Chain matrix from S parameters, equal real reference impedance z0:
 * A = ((1+S11)(1-S22) + S12 S21) / (2 S21), B = z0 ((1+S11)(1+S22) - S12 S21) / (2 S21),
 * C = ((1-S11)(1-S22) - S12 S21) / (2 S21 z0), D = ((1-S11)(1+S22) + S12 S21) / (2 S21).
 * The conversion divides by S21. When |S21| is below `minTransmissionMagnitude` (default 1e-12, a numerical guard on the
 * division, not a physical limit) the chain matrix is ill-conditioned or does not exist and a RftkDomainError is thrown;
 * nothing is clamped.
 */
export function sToAbcd(params: { s: TwoPortS; z0: number; minTransmissionMagnitude?: number }): TwoPortAbcd {
  const { s, z0 } = params;
  const guard = params.minTransmissionMagnitude ?? 1e-12;
  requirePositive('z0', z0, 'ohm');
  requireFinite('minTransmissionMagnitude', guard);
  for (const [k, v] of Object.entries(s)) requireComplex(k, v);
  if (Math.sqrt(abs2(s.s21)) < guard || abs2(s.s21) === 0) {
    throw new RftkDomainError(`|S21| = ${Math.sqrt(abs2(s.s21))} is below ${guard}: the chain matrix is ill-conditioned or undefined`);
  }
  const d12 = mul(s.s12, s.s21);
  const twoS21 = scale(s.s21, 2);
  const a = div(add(mul(add(ONE, s.s11), sub(ONE, s.s22)), d12), twoS21);
  const b = scale(div(sub(mul(add(ONE, s.s11), add(ONE, s.s22)), d12), twoS21), z0);
  const c = scale(div(sub(mul(sub(ONE, s.s11), sub(ONE, s.s22)), d12), twoS21), 1 / z0);
  const d = div(add(mul(sub(ONE, s.s11), add(ONE, s.s22)), d12), twoS21);
  return { a, b, c, d };
}

/**
 * S parameters from the chain matrix, equal real reference impedance z0, with Dn = A + B/z0 + C z0 + D:
 * S11 = (A + B/z0 - C z0 - D)/Dn, S12 = 2 (A D - B C)/Dn, S21 = 2/Dn, S22 = (-A + B/z0 - C z0 + D)/Dn.
 * Throws RftkDomainError when Dn is zero or not finite (no passive, finite-S network does that).
 */
export function abcdToS(params: { abcd: TwoPortAbcd; z0: number }): TwoPortS {
  const { abcd, z0 } = params;
  requirePositive('z0', z0, 'ohm');
  for (const [k, v] of Object.entries(abcd)) requireComplex(k, v);
  const { a, b, c, d } = abcd;
  const bz = scale(b, 1 / z0);
  const cz = scale(c, z0);
  const dn = add(add(a, bz), add(cz, d));
  if (abs2(dn) === 0 || !Number.isFinite(abs2(dn))) throw new RftkDomainError('A + B/z0 + C z0 + D is zero or not finite: S is undefined');
  return {
    s11: div(sub(add(a, bz), add(cz, d)), dn),
    s12: div(scale(sub(mul(a, d), mul(b, c)), 2), dn),
    s21: div({ re: 2, im: 0 }, dn),
    s22: div(add(sub(d, a), sub(bz, cz)), dn),
  };
}

/** Product of chain matrices in signal-flow order: the first entry is nearest port 1 (Qucs: A = A1 A2). At least one is required. */
export function cascadeAbcd(stages: readonly TwoPortAbcd[]): TwoPortAbcd {
  if (stages.length === 0) throw new RftkDomainError('at least one two-port is required');
  let acc = stages[0] as TwoPortAbcd;
  for (const [k, v] of Object.entries(acc)) requireComplex(k, v);
  for (const n of stages.slice(1)) {
    for (const [k, v] of Object.entries(n)) requireComplex(k, v);
    acc = {
      a: add(mul(acc.a, n.a), mul(acc.b, n.c)),
      b: add(mul(acc.a, n.b), mul(acc.b, n.d)),
      c: add(mul(acc.c, n.a), mul(acc.d, n.c)),
      d: add(mul(acc.c, n.b), mul(acc.d, n.d)),
    };
  }
  return acc;
}

/** Cascade of S-parameter two-ports through their chain matrices (same z0 for all; see sToAbcd for the S21 guard). */
export function cascadeS(params: { stages: readonly TwoPortS[]; z0: number; minTransmissionMagnitude?: number }): TwoPortS {
  const guard = params.minTransmissionMagnitude;
  const chain = params.stages.map((s) =>
    sToAbcd(guard === undefined ? { s, z0: params.z0 } : { s, z0: params.z0, minTransmissionMagnitude: guard }),
  );
  return abcdToS({ abcd: cascadeAbcd(chain), z0: params.z0 });
}

/** Chain matrix of a series impedance Z: [[1, Z], [0, 1]]. */
export function seriesImpedanceAbcd(z: Complex): TwoPortAbcd {
  requireComplex('z', z);
  return { a: ONE, b: z, c: { re: 0, im: 0 }, d: ONE };
}

/** Chain matrix of a shunt admittance Y: [[1, 0], [Y, 1]]. */
export function shuntAdmittanceAbcd(y: Complex): TwoPortAbcd {
  requireComplex('y', y);
  return { a: ONE, b: { re: 0, im: 0 }, c: y, d: ONE };
}

/** Largest alpha l, Np, for which cosh and sinh stay finite with room for the Z0 scaling (cosh overflows near 710). */
const LOSSY_LINE_MAX_NEPERS = 700;

/**
 * Chain matrix of a uniform lossy transmission-line section of real characteristic impedance Z0, attenuation constant
 * alpha (Np/m), phase constant beta (rad/m) and length l: [[cosh(gl), Z0 sinh(gl)], [sinh(gl) / Z0, cosh(gl)]] with
 * gl = (alpha + j beta) l. Derivation (in-repo, from the telegrapher's solution V(x) = V+ e^(-gx) + V- e^(gx),
 * I(x) = (V+ e^(-gx) - V- e^(gx)) / Z0 evaluated at x = 0 and x = l) matches the lossy-line input impedance
 * Z0 (ZL + Z0 tanh(gl)) / (Z0 + ZL tanh(gl)) of Steer, Microwave and RF Design II: Transmission Lines, section 2.5.3.
 * With cascadeAbcd and terminatedTwoPortResponse this gives the exact multi-bounce response of a path of several line
 * sections and lumped discontinuities (series or shunt elements); {@link lossyLineInputReflection} is the single-bounce
 * special case. The section is given either as Z0, alpha (Np/m), beta (rad/m) and length, or in the {@link LossyLine} terms
 * (characteristicOhms, matchedLossDb = 20 log10(e) alpha l, electricalLengthRad = beta l). Z0 is real (low-loss line;
 * error bound in docs/validation/derivations.md#lossy-line-abcd); a zero-length section is the identity; alpha l above
 * 700 Np throws RftkDomainError. A step in characteristic impedance
 * needs no element: V and I are continuous, so give each section its own Z0 and cascade them.
 */
export function lossyLineAbcd(
  params:
    | { z0Ohm: number; attenuationNpPerM: number; phaseConstantRadPerM: number; lengthM: number }
    | { characteristicOhms: number; matchedLossDb: number; electricalLengthRad: number },
): TwoPortAbcd {
  let z0Ohm: number;
  let x: number; // alpha l, Np
  let y: number; // beta l, rad
  if ('characteristicOhms' in params) {
    // Same description as LossyLine in core/transmission-line.ts: matched loss in dB is 20 log10(e) alpha l, so zero-length
    // and lengthless elements need no division by length.
    z0Ohm = params.characteristicOhms;
    requirePositive('characteristicOhms', z0Ohm, 'ohm');
    requireNonNegative('matchedLossDb', params.matchedLossDb, 'dB');
    requireNonNegative('electricalLengthRad', params.electricalLengthRad, 'rad');
    x = (params.matchedLossDb * Math.LN10) / 20;
    y = params.electricalLengthRad;
  } else {
    z0Ohm = params.z0Ohm;
    requirePositive('z0Ohm', z0Ohm, 'ohm');
    requireFinite('attenuationNpPerM', params.attenuationNpPerM);
    requireFinite('phaseConstantRadPerM', params.phaseConstantRadPerM);
    requireFinite('lengthM', params.lengthM);
    if (params.attenuationNpPerM < 0) throw new RftkDomainError(`attenuationNpPerM = ${params.attenuationNpPerM} must be >= 0`);
    if (params.phaseConstantRadPerM < 0) throw new RftkDomainError(`phaseConstantRadPerM = ${params.phaseConstantRadPerM} must be >= 0`);
    if (params.lengthM < 0) throw new RftkDomainError(`lengthM = ${params.lengthM} must be >= 0`);
    x = params.attenuationNpPerM * params.lengthM;
    y = params.phaseConstantRadPerM * params.lengthM;
  }
  if (!Number.isFinite(y)) throw new RftkDomainError(`phase beta l = ${y} rad is not finite`);
  if (!(x <= LOSSY_LINE_MAX_NEPERS))
    throw new RftkDomainError(`attenuation alpha l = ${x} Np exceeds ${LOSSY_LINE_MAX_NEPERS} Np (about 6000 dB), where cosh overflows`);
  // cosh(x + jy) = cosh x cos y + j sinh x sin y; sinh(x + jy) = sinh x cos y + j cosh x sin y
  const ch: Complex = { re: Math.cosh(x) * Math.cos(y), im: Math.sinh(x) * Math.sin(y) };
  const sh: Complex = { re: Math.sinh(x) * Math.cos(y), im: Math.cosh(x) * Math.sin(y) };
  return { a: ch, b: scale(sh, z0Ohm), c: scale(sh, 1 / z0Ohm), d: ch };
}

export interface TerminatedTwoPortResponse {
  /** Input impedance seen at port 1, (A ZL + B) / (C ZL + D), in ohm. */
  inputImpedance: Complex;
  /** Input reflection coefficient (Zin - z0) / (Zin + z0) at port 1. */
  inputReflection: Complex;
  /** Voltage ratio V2 / V1 across the load. */
  voltageRatioV2OverV1: Complex;
  /** Voltage ratio V2 / Vs for a Thevenin source (Vs, Zs). */
  voltageRatioV2OverVs: Complex;
  /** Transducer power gain P_load / P_available(source) = 4 Re(Zs) Re(ZL) |V2/Vs|^2 / |ZL|^2. */
  transducerPowerGain: number;
}

/**
 * Response of a two-port (chain matrix) driven by a Thevenin source of impedance Zs and loaded by ZL. The port
 * reference impedance z0 only sets the reflection coefficient. Impedances must have a non-negative real part and
 * finite values; a short-circuit load (ZL = 0) is allowed. Singular terminations (zero denominator) throw.
 */
export function terminatedTwoPortResponse(params: {
  abcd: TwoPortAbcd;
  z0: number;
  sourceImpedance: Complex;
  loadImpedance: Complex;
}): TerminatedTwoPortResponse {
  const { abcd, z0, sourceImpedance: zs, loadImpedance: zl } = params;
  requirePositive('z0', z0, 'ohm');
  for (const [k, v] of Object.entries(abcd)) requireComplex(k, v);
  requireComplex('sourceImpedance', zs);
  requireComplex('loadImpedance', zl);
  if (zs.re < 0 || zl.re < 0) throw new RftkDomainError('source and load impedances must have a non-negative real part');
  const num = add(mul(abcd.a, zl), abcd.b); // A ZL + B
  const den = add(mul(abcd.c, zl), abcd.d); // C ZL + D
  if (abs2(den) === 0) throw new RftkDomainError('C ZL + D is zero: the input impedance is infinite');
  const zin = div(num, den);
  const denTot = add(num, mul(zs, den)); // A ZL + B + Zs (C ZL + D)
  if (abs2(denTot) === 0) throw new RftkDomainError('the terminated network has no finite response');
  const z0c: Complex = { re: z0, im: 0 };
  const v2OverV1 = div(zl, num);
  const v2OverVs = div(zl, denTot);
  const zlMag2 = abs2(zl);
  return {
    inputImpedance: zin,
    inputReflection: div(sub(zin, z0c), add(zin, z0c)),
    voltageRatioV2OverV1: v2OverV1,
    voltageRatioV2OverVs: v2OverVs,
    transducerPowerGain: zlMag2 === 0 ? 0 : (4 * zs.re * zl.re * abs2(v2OverVs)) / zlMag2,
  };
}

/** Square complex matrix as rows of `{ re, im }`. */
export type SMatrix = Complex[][];

function requireSquare(s: SMatrix): number {
  const n = s.length;
  if (n === 0) throw new RftkDomainError('empty S matrix');
  for (const row of s) {
    if (row.length !== n) throw new RftkDomainError('S matrix must be square');
    for (const z of row) requireComplex('S entry', z);
  }
  return n;
}

const at = (s: SMatrix, i: number, k: number): Complex => (s[i] as Complex[])[k] as Complex;

/** Largest singular value of a complex square matrix (spectral norm), by Jacobi diagonalisation of the real embedding of S^H S. */
export function maxSingularValue(s: SMatrix): number {
  const n = requireSquare(s);
  // Hermitian H = S^H S = P + jQ (P symmetric, Q antisymmetric); real embedding [[P, -Q], [Q, P]] has the same eigenvalues twice.
  const m = 2 * n;
  const e: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) {
      let re = 0;
      let im = 0;
      for (let r = 0; r < n; r++) {
        const x = at(s, r, i);
        const y = at(s, r, k);
        re += x.re * y.re + x.im * y.im; // conj(x) y
        im += x.re * y.im - x.im * y.re;
      }
      (e[i] as number[])[k] = re;
      (e[i + n] as number[])[k + n] = re;
      (e[i] as number[])[k + n] = -im;
      (e[i + n] as number[])[k] = im;
    }
  }
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < m; p++) for (let q = p + 1; q < m; q++) off += ((e[p] as number[])[q] as number) ** 2;
    if (off < 1e-300) break;
    for (let p = 0; p < m; p++) {
      for (let q = p + 1; q < m; q++) {
        const rowP = e[p] as number[];
        const rowQ = e[q] as number[];
        const apq = rowP[q] as number;
        if (apq === 0) continue;
        const theta = ((rowQ[q] as number) - (rowP[p] as number)) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const sn = t * c;
        for (let k = 0; k < m; k++) {
          const kp = (e[k] as number[])[p] as number;
          const kq = (e[k] as number[])[q] as number;
          (e[k] as number[])[p] = c * kp - sn * kq;
          (e[k] as number[])[q] = sn * kp + c * kq;
        }
        for (let k = 0; k < m; k++) {
          const pk = (e[p] as number[])[k] as number;
          const qk = (e[q] as number[])[k] as number;
          (e[p] as number[])[k] = c * pk - sn * qk;
          (e[q] as number[])[k] = sn * pk + c * qk;
        }
      }
    }
  }
  let max = 0;
  for (let i = 0; i < m; i++) max = Math.max(max, (e[i] as number[])[i] as number);
  return Math.sqrt(Math.max(max, 0));
}

export interface SMatrixProperties {
  /** max |S[i][j] - S[j][i]|; zero for a reciprocal network. A non-reciprocal device (isolator, circulator) legitimately has a non-zero value. */
  reciprocityResidual: number;
  /** Spectral norm of S; a passive network has this at most 1. */
  maxSingularValue: number;
  /** max |(S^H S - I)[i][j]|; zero only for a lossless network. A lossy passive network has a non-zero value. */
  unitarityResidual: number;
}

/**
 * Reciprocity residual, passivity measure (maximum singular value) and unitarity residual of an S matrix. These are
 * measurements, not verdicts: reciprocity holds only for reciprocal devices, passivity needs maxSingularValue <= 1 (plus
 * a caller tolerance for rounding) and unitarity holds only for lossless networks.
 */
export function sMatrixProperties(s: SMatrix): SMatrixProperties {
  const n = requireSquare(s);
  let recip = 0;
  let unit = 0;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) {
      const d = sub(at(s, i, k), at(s, k, i));
      recip = Math.max(recip, Math.hypot(d.re, d.im));
      let re = i === k ? -1 : 0;
      let im = 0;
      for (let r = 0; r < n; r++) {
        const x = at(s, r, i);
        const y = at(s, r, k);
        re += x.re * y.re + x.im * y.im;
        im += x.re * y.im - x.im * y.re;
      }
      unit = Math.max(unit, Math.hypot(re, im));
    }
  }
  return { reciprocityResidual: recip, maxSingularValue: maxSingularValue(s), unitarityResidual: unit };
}

/** 2x2 matrix form of a two-port S parameter set, rows = output port. */
export function twoPortSToMatrix(s: TwoPortS): SMatrix {
  return [
    [s.s11, s.s12],
    [s.s21, s.s22],
  ];
}

/** Port roles of a four-port directional coupler as 0-based indices into the output matrix. */
export interface CouplerPortOrder {
  input: number;
  through: number;
  coupled: number;
  isolated: number;
}

/**
 * Non-ideal directional coupler S matrix, Stiles (EECS 622, section 3G, PDF p. 17):
 *   S = [[S11, S21, jc, S41], [S21, S11, S41, jc], [jc, S41, S11, S21], [S41, jc, S21, S11]]
 * for the printed roles input = 1, through = 2, coupled = 3, isolated = 4. `s11` (reflection), `s21` (through, slightly
 * below sqrt(1 - c^2)) and `s41` (leakage to the isolated port) are caller inputs, as is the coupled-port entry
 * `coupling * exp(j couplingPhaseRad)`; the source prints j c (couplingPhaseRad = pi/2, the default) with c real. Other
 * phases (for example -pi/2 or 0) select the other published conventions. `portOrder` places the roles on other port
 * numbers (a permutation of 0..3, default [0, 1, 2, 3]); the matrix is then S[portOrder[r]][portOrder[c]] = printed[r][c].
 * The source places no energy-conservation condition on the entries; use sMatrixProperties to check passivity.
 */
export function nonIdealDirectionalCouplerSMatrix(params: {
  s11: Complex;
  s21: Complex;
  s41: Complex;
  couplingCoefficient: number;
  couplingPhaseRad?: number;
  portOrder?: CouplerPortOrder;
}): SMatrix {
  const { s11, s21, s41, couplingCoefficient: c } = params;
  const phase = params.couplingPhaseRad ?? Math.PI / 2;
  const order = params.portOrder ?? { input: 0, through: 1, coupled: 2, isolated: 3 };
  requireComplex('s11', s11);
  requireComplex('s21', s21);
  requireComplex('s41', s41);
  requireFinite('couplingCoefficient', c);
  requireFinite('couplingPhaseRad', phase);
  if (c < 0) throw new RftkDomainError(`couplingCoefficient = ${c} must be non-negative`);
  const perm = [order.input, order.through, order.coupled, order.isolated];
  if ([...perm].sort().join(',') !== '0,1,2,3') throw new RftkDomainError('portOrder must be a permutation of ports 0 to 3');
  const jc: Complex = { re: c * Math.cos(phase), im: c * Math.sin(phase) };
  const printed: SMatrix = [
    [s11, s21, jc, s41],
    [s21, s11, s41, jc],
    [jc, s41, s11, s21],
    [s41, jc, s21, s11],
  ];
  const out: SMatrix = Array.from({ length: 4 }, () => new Array<Complex>(4));
  for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) (out[perm[r] as number] as Complex[])[perm[k] as number] = at(printed, r, k);
  return out;
}

export interface CouplerFigures {
  /** C = -10 log10 |jc|^2 (Stiles p. 17-18), dB. */
  couplingDb: number;
  /** D = 10 log10 (|jc|^2 / |S41|^2), dB. */
  directivityDb: number;
  /** I = -10 log10 |S41|^2, dB. */
  isolationDb: number;
  /** ML = -10 log10 |S21|^2, input power over through-port power, dB. */
  mainlineLossDb: number;
}

/** Coupling, directivity, isolation and mainline loss of the Stiles non-ideal coupler; I = C + D holds by construction. Zero entries throw. */
export function couplerFigures(params: { s21: Complex; s41: Complex; couplingCoefficient: number }): CouplerFigures {
  const { s21, s41, couplingCoefficient: c } = params;
  requireComplex('s21', s21);
  requireComplex('s41', s41);
  requirePositive('couplingCoefficient', c, 'voltage ratio');
  if (abs2(s41) === 0 || abs2(s21) === 0) throw new RftkDomainError('S21 and S41 must be non-zero for dB figures');
  return {
    couplingDb: -10 * Math.log10(c * c),
    directivityDb: 10 * Math.log10((c * c) / abs2(s41)),
    isolationDb: -10 * Math.log10(abs2(s41)),
    mainlineLossDb: -10 * Math.log10(abs2(s21)),
  };
}
