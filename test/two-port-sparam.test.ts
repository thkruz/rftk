import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  abcdToS,
  type Complex,
  cascadeAbcd,
  cascadeS,
  couplerFigures,
  directionalCouplerSMatrix,
  maxSingularValue,
  nonIdealDirectionalCouplerSMatrix,
  RftkDomainError,
  seriesImpedanceAbcd,
  sMatrixProperties,
  sToAbcd,
  type TwoPortS,
  terminatedTwoPortResponse,
  twoPortSToMatrix,
} from '../src';

// Expected values: validation/reference/two-port-sparam.py (NumPy; Qucs Technical Papers 15.1.3 conventions, Stiles EECS 622 3G p. 17).
type P = [number, number];
type M2 = P[][];
const ref = JSON.parse(readFileSync(new URL('../validation/reference/two-port-sparam-reference.json', import.meta.url), 'utf8')) as {
  cases: { s: M2; abcd: M2; back: M2 }[];
  series_10_15: { abcd: M2; s: M2; s21: number };
  cascade: { stages: M2[]; s: M2 }[];
  terminated: { s: M2; zs: P; zl: P; zin: P; gin: P; v2v1: P; v2vs: P; gt: number }[];
  props: { s: M2; recip: number; sigma: number; unit: number }[];
  coupler: {
    s11: P;
    s21: P;
    s41: P;
    c: number;
    phase: number;
    order: number[];
    s: M2;
    fig: { coupling: number; directivity: number; isolation: number; mainline: number };
    sigma: number;
  }[];
};
const cx = (p: P | undefined): Complex => ({ re: (p as P)[0], im: (p as P)[1] });
const el = (m: M2, i: number, k: number): P => (m[i] as P[])[k] as P;
const toS = (m: M2): TwoPortS => ({ s11: cx(el(m, 0, 0)), s12: cx(el(m, 0, 1)), s21: cx(el(m, 1, 0)), s22: cx(el(m, 1, 1)) });
const err = (a: Complex, p: P): number => Math.max(Math.abs(a.re - p[0]), Math.abs(a.im - p[1]));
const relErr = (a: Complex, p: P): number => Math.hypot(a.re - p[0], a.im - p[1]) / Math.max(Math.hypot(p[0], p[1]), 1e-300);
const Z0 = 50;
const TOL = 1e-12;

describe('two-port S <-> ABCD (Qucs 15.1.3 chain convention, equal real z0)', () => {
  it('series 10 ohm then 15 ohm between 50 ohm ports gives S21 = 0.8 (printed worked value, 2 z0 / (2 z0 + 25))', () => {
    const abcd = cascadeAbcd([seriesImpedanceAbcd({ re: 10, im: 0 }), seriesImpedanceAbcd({ re: 15, im: 0 })]);
    const s = abcdToS({ abcd, z0: Z0 });
    expect(Math.abs(s.s21.re - 0.8)).toBeLessThan(1e-15);
    expect(Math.abs(s.s21.im)).toBeLessThan(1e-15);
    expect(Math.abs(s.s12.re - 0.8)).toBeLessThan(1e-15);
    expect(Math.abs(s.s11.re - 25 / 125)).toBeLessThan(1e-15);
    expect(Math.abs(ref.series_10_15.s21 - 0.8)).toBe(0);
    expect(err(s.s21, el(ref.series_10_15.s, 1, 0))).toBeLessThan(TOL);
  });
  it('S -> ABCD and ABCD -> S match the wave-equation reference on random complex two-ports and round-trip', () => {
    for (const r of ref.cases) {
      const s = toS(r.s);
      const abcd = sToAbcd({ s, z0: Z0 });
      expect(relErr(abcd.a, el(r.abcd, 0, 0))).toBeLessThan(TOL);
      expect(relErr(abcd.b, el(r.abcd, 0, 1))).toBeLessThan(TOL);
      expect(relErr(abcd.c, el(r.abcd, 1, 0))).toBeLessThan(TOL);
      expect(relErr(abcd.d, el(r.abcd, 1, 1))).toBeLessThan(TOL);
      const back = abcdToS({ abcd, z0: Z0 });
      expect(err(back.s11, el(r.s, 0, 0))).toBeLessThan(TOL);
      expect(err(back.s22, el(r.s, 1, 1))).toBeLessThan(TOL);
      expect(err(back.s12, el(r.s, 0, 1))).toBeLessThan(TOL);
      expect(err(back.s21, el(r.s, 1, 0))).toBeLessThan(TOL);
    }
  });
  it('cascade of three S two-ports matches the ABCD-product reference', () => {
    for (const r of ref.cascade) {
      const s = cascadeS({ stages: r.stages.map(toS), z0: Z0 });
      for (const [k, i, j] of [
        ['s11', 0, 0],
        ['s12', 0, 1],
        ['s21', 1, 0],
        ['s22', 1, 1],
      ] as const) {
        expect(err(s[k], el(r.s, i, j))).toBeLessThan(TOL);
      }
    }
  });
  it('terminated response (input impedance, reflection, V2/V1, V2/Vs, transducer gain) matches the circuit-solve reference', () => {
    for (const r of ref.terminated) {
      const abcd = sToAbcd({ s: toS(r.s), z0: Z0 });
      const o = terminatedTwoPortResponse({ abcd, z0: Z0, sourceImpedance: cx(r.zs), loadImpedance: cx(r.zl) });
      expect(relErr(o.inputImpedance, r.zin)).toBeLessThan(TOL);
      expect(err(o.inputReflection, r.gin)).toBeLessThan(TOL);
      expect(relErr(o.voltageRatioV2OverV1, r.v2v1)).toBeLessThan(TOL);
      expect(relErr(o.voltageRatioV2OverVs, r.v2vs)).toBeLessThan(TOL);
      expect(Math.abs(o.transducerPowerGain / r.gt - 1)).toBeLessThan(TOL);
    }
  });
  it('the matched series 25 ohm network delivers transducer gain 0.64 = 0.8^2 between 50 ohm terminations', () => {
    const abcd = seriesImpedanceAbcd({ re: 25, im: 0 });
    const o = terminatedTwoPortResponse({ abcd, z0: Z0, sourceImpedance: { re: 50, im: 0 }, loadImpedance: { re: 50, im: 0 } });
    expect(Math.abs(o.transducerPowerGain - 0.64)).toBeLessThan(1e-15);
    expect(Math.abs(o.voltageRatioV2OverVs.re - 0.4)).toBeLessThan(1e-15);
  });
  it('throws near zero transmission instead of clamping, and the guard is a parameter', () => {
    const blocked: TwoPortS = { s11: { re: 1, im: 0 }, s12: { re: 0, im: 0 }, s21: { re: 0, im: 0 }, s22: { re: 1, im: 0 } };
    expect(() => sToAbcd({ s: blocked, z0: Z0 })).toThrow(RftkDomainError);
    const weak: TwoPortS = { ...blocked, s21: { re: 1e-14, im: 0 } };
    expect(() => sToAbcd({ s: weak, z0: Z0 })).toThrow(RftkDomainError);
    expect(() => sToAbcd({ s: weak, z0: Z0, minTransmissionMagnitude: 1e-16 })).not.toThrow();
    expect(() => cascadeS({ stages: [blocked], z0: Z0 })).toThrow(RftkDomainError);
    expect(() => sToAbcd({ s: blocked, z0: -1 })).toThrow(RftkDomainError);
  });
});

describe('S-matrix properties: reciprocity, passivity (max singular value), unitarity', () => {
  it('residuals and the largest singular value match NumPy for 2x2 and 4x4 cases', () => {
    for (const r of ref.props) {
      const s = r.s.map((row) => row.map(cx));
      const p = sMatrixProperties(s);
      expect(Math.abs(p.reciprocityResidual - r.recip)).toBeLessThan(1e-14);
      expect(Math.abs(p.maxSingularValue - r.sigma)).toBeLessThan(1e-12);
      expect(Math.abs(p.unitarityResidual - r.unit)).toBeLessThan(1e-12);
      expect(Math.abs(maxSingularValue(s) - r.sigma)).toBeLessThan(1e-12);
    }
  });
  it('lossy reciprocal series network: passive, reciprocal, not unitary', () => {
    const p = sMatrixProperties(twoPortSToMatrix(abcdToS({ abcd: seriesImpedanceAbcd({ re: 25, im: 0 }), z0: Z0 })));
    // S = [[0.2, 0.8], [0.8, 0.2]]: the even mode (1, 1) is reflected with unit magnitude, so sigma_max is exactly 1 (hand eigenvalues 1.0 and -0.6).
    expect(Math.abs(p.maxSingularValue - 1)).toBeLessThan(1e-14);
    expect(p.reciprocityResidual).toBeLessThan(1e-15);
    expect(p.unitarityResidual).toBeGreaterThan(0.1);
  });
  it('a one-way device is not reciprocal (S12 = 0, S21 = 1) yet passive; an amplifier exceeds sigma 1', () => {
    const iso = ref.props[1] as (typeof ref.props)[number];
    expect(iso.recip).toBe(1);
    const p = sMatrixProperties(iso.s.map((row) => row.map(cx)));
    expect(p.reciprocityResidual).toBeCloseTo(1, 14);
    expect(p.maxSingularValue).toBeCloseTo(1, 12);
    const active = sMatrixProperties((ref.props[3] as (typeof ref.props)[number]).s.map((row) => row.map(cx)));
    expect(active.maxSingularValue).toBeGreaterThan(1);
  });
  it('a lossless line is unitary to rounding', () => {
    const p = sMatrixProperties((ref.props[2] as (typeof ref.props)[number]).s.map((row) => row.map(cx)));
    expect(p.unitarityResidual).toBeLessThan(1e-15);
    expect(p.maxSingularValue).toBeCloseTo(1, 14);
  });
  it('rejects non-square input', () => {
    expect(() =>
      maxSingularValue(
        [[{ re: 1, im: 0 }]].concat([
          [
            { re: 1, im: 0 },
            { re: 0, im: 0 },
          ],
        ]),
      ),
    ).toThrow(RftkDomainError);
  });
});

describe('Stiles non-ideal four-port coupler (EECS 622 section 3G, PDF p. 17)', () => {
  it('matrix equals the printed form for every port order and phase convention in the reference', () => {
    for (const r of ref.coupler) {
      const s = nonIdealDirectionalCouplerSMatrix({
        s11: cx(r.s11),
        s21: cx(r.s21),
        s41: cx(r.s41),
        couplingCoefficient: r.c,
        couplingPhaseRad: r.phase,
        portOrder: {
          input: r.order[0] as number,
          through: r.order[1] as number,
          coupled: r.order[2] as number,
          isolated: r.order[3] as number,
        },
      });
      for (let i = 0; i < 4; i++)
        for (let k = 0; k < 4; k++) expect(err((s[i] as Complex[])[k] as Complex, el(r.s, i, k))).toBeLessThan(1e-15);
      expect(Math.abs(maxSingularValue(s) - r.sigma)).toBeLessThan(1e-12);
    }
  });
  it('with S11 = S41 = 0, S21 = sqrt(1 - c^2) it reduces to the ideal directionalCouplerSMatrix', () => {
    const c = 0.3;
    const z = { re: 0, im: 0 };
    const s = nonIdealDirectionalCouplerSMatrix({ s11: z, s21: { re: Math.sqrt(1 - c * c), im: 0 }, s41: z, couplingCoefficient: c });
    const ideal = directionalCouplerSMatrix({ couplingCoefficient: c });
    for (let i = 0; i < 4; i++)
      for (let k = 0; k < 4; k++) {
        const a = (s[i] as Complex[])[k] as Complex;
        const b = (ideal[i] as Complex[])[k] as Complex;
        expect(Math.abs(a.re - b.re) + Math.abs(a.im - b.im)).toBeLessThan(1e-15);
      }
  });
  it('coupling, directivity, isolation and mainline loss follow the printed formulas and I = C + D', () => {
    for (const r of ref.coupler) {
      const f = couplerFigures({ s21: cx(r.s21), s41: cx(r.s41), couplingCoefficient: r.c });
      expect(Math.abs(f.couplingDb - r.fig.coupling)).toBeLessThan(1e-12);
      expect(Math.abs(f.directivityDb - r.fig.directivity)).toBeLessThan(1e-12);
      expect(Math.abs(f.isolationDb - r.fig.isolation)).toBeLessThan(1e-12);
      expect(Math.abs(f.mainlineLossDb - r.fig.mainline)).toBeLessThan(1e-12);
      expect(Math.abs(f.isolationDb - (f.couplingDb + f.directivityDb))).toBeLessThan(1e-12);
    }
  });
  it('rejects a port order that is not a permutation and a negative coupling', () => {
    const z = { re: 0, im: 0 };
    const base = { s11: z, s21: { re: 0.9, im: 0 }, s41: z, couplingCoefficient: 0.3 };
    expect(() => nonIdealDirectionalCouplerSMatrix({ ...base, portOrder: { input: 0, through: 0, coupled: 2, isolated: 3 } })).toThrow(
      RftkDomainError,
    );
    expect(() => nonIdealDirectionalCouplerSMatrix({ ...base, couplingCoefficient: -0.1 })).toThrow(RftkDomainError);
    expect(() => couplerFigures({ s21: base.s21, s41: z, couplingCoefficient: 0.3 })).toThrow(RftkDomainError);
  });
});
