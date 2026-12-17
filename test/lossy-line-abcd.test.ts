import { afterAll, describe, expect, it } from 'vitest';
import { type Complex, cascadeAbcd, lossyLineAbcd, RftkDomainError, shuntAdmittanceAbcd, terminatedTwoPortResponse } from '../src';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('lossy-line-abcd');
afterAll(() => rec.flush());
const SOURCE = 'Steer, Microwave and RF Design II: Transmission Lines';
function check(
  id: string,
  evidence: 'analytical-limit' | 'physical-property' | 'cross-edition-regression',
  expected: number,
  actual: number,
  abs: number,
  unit = 'ohm',
): void {
  rec.check({
    caseId: id,
    model: 'LINK-LOSSY-LINE-ABCD',
    output: id,
    unit,
    sourceId: SOURCE,
    edition: 'section 2.5.3',
    locator: id,
    inputKey: id,
    evidence,
    expected,
    actual,
    tol: { abs, why: 'closed-form hand derivation against double-precision cosh/sinh evaluation' },
  });
}

// Expected values: hand derivations and limiting cases written in this file from the telegrapher's solution
// (Steer, Microwave and RF Design II: Transmission Lines, section 2.5.3), never from rftk's own output.
const SRC: Complex = { re: 50, im: 0 };
const zin = (z0: number, alpha: number, beta: number, len: number, zl: Complex): Complex =>
  terminatedTwoPortResponse({
    abcd: lossyLineAbcd({ z0Ohm: z0, attenuationNpPerM: alpha, phaseConstantRadPerM: beta, lengthM: len }),
    z0: 50,
    sourceImpedance: SRC,
    loadImpedance: zl,
  }).inputImpedance;

describe('lossyLineAbcd (cosh/sinh section, Steer 2.5.3)', () => {
  it('zero length is the identity chain matrix', () => {
    const m = lossyLineAbcd({ z0Ohm: 50, attenuationNpPerM: 0.3, phaseConstantRadPerM: 2, lengthM: 0 });
    expect(m.a).toEqual({ re: 1, im: 0 });
    expect(m.d).toEqual({ re: 1, im: 0 });
    expect(m.b).toEqual({ re: 0, im: 0 });
    expect(m.c).toEqual({ re: 0, im: 0 });
  });

  it('lossless eighth-wave 50 ohm line on 100 ohm gives Zin = 40 - j30 ohm (hand: 50 (100 + j50) / (50 + j100))', () => {
    const z = zin(50, 0, Math.PI / 4, 1, { re: 100, im: 0 });
    expect(z.re).toBeCloseTo(40, 12);
    expect(z.im).toBeCloseTo(-30, 12);
    check('EIGHTH-WAVE-RE', 'analytical-limit', 40, z.re, 0.5e-12);
    check('EIGHTH-WAVE-IM', 'analytical-limit', -30, z.im, 0.5e-12);
  });

  it('lossless quarter-wave line gives Zin = Z0^2 / ZL (50 ohm line on 100 ohm gives 25 ohm)', () => {
    const z = zin(50, 0, Math.PI / 2, 1, { re: 100, im: 0 });
    expect(z.re).toBeCloseTo(25, 12);
    expect(Math.abs(z.im)).toBeLessThan(1e-12);
    check('QUARTER-WAVE-RE', 'analytical-limit', 25, z.re, 0.5e-12);
    check('QUARTER-WAVE-IM', 'analytical-limit', 0, z.im, 1e-12);
  });

  it('lossless half-wave line repeats the load impedance', () => {
    const z = zin(50, 0, Math.PI, 1, { re: 30, im: 40 });
    expect(z.re).toBeCloseTo(30, 10);
    expect(z.im).toBeCloseTo(40, 10);
    check('HALF-WAVE-RE', 'analytical-limit', 30, z.re, 0.5e-10);
    check('HALF-WAVE-IM', 'analytical-limit', 40, z.im, 0.5e-10);
  });

  it('a line terminated in its own Z0 is matched for any loss and length', () => {
    for (const [alpha = 0, beta = 0, len = 0] of [
      [0.05, 1.3, 7],
      [0.4, 0.2, 2.5],
      [2, 9, 1],
    ]) {
      const z = zin(50, alpha, beta, len, { re: 50, im: 0 });
      expect(z.re).toBeCloseTo(50, 9);
      expect(Math.abs(z.im)).toBeLessThan(1e-9);
      check(`MATCHED-a${alpha}-b${beta}-l${len}-RE`, 'analytical-limit', 50, z.re, 0.5e-9);
      check(`MATCHED-a${alpha}-b${beta}-l${len}-IM`, 'analytical-limit', 0, z.im, 1e-9);
    }
  });

  it('shorted lossy line gives Z0 tanh(gl) (identity tanh(a + jb) = (sinh 2a + j sin 2b) / (cosh 2a + cos 2b))', () => {
    const a = 0.1;
    const b = 0.3;
    const den = Math.cosh(2 * a) + Math.cos(2 * b);
    const z = zin(75, a, b, 1, { re: 0, im: 0 });
    expect(z.re).toBeCloseTo((75 * Math.sinh(2 * a)) / den, 12);
    expect(z.im).toBeCloseTo((75 * Math.sin(2 * b)) / den, 12);
    check('SHORTED-LOSSY-RE', 'analytical-limit', (75 * Math.sinh(2 * a)) / den, z.re, 0.5e-12);
    check('SHORTED-LOSSY-IM', 'analytical-limit', (75 * Math.sin(2 * b)) / den, z.im, 0.5e-12);
  });

  it('[regression] two sections cascade to one section of the summed length (exp(g l1) exp(g l2) = exp(g (l1 + l2)))', () => {
    const p = { z0Ohm: 50, attenuationNpPerM: 0.07, phaseConstantRadPerM: 1.9 };
    const joined = cascadeAbcd([lossyLineAbcd({ ...p, lengthM: 0.8 }), lossyLineAbcd({ ...p, lengthM: 1.7 })]);
    const whole = lossyLineAbcd({ ...p, lengthM: 2.5 });
    for (const k of ['a', 'b', 'c', 'd'] as const) {
      expect(joined[k].re).toBeCloseTo(whole[k].re, 12);
      expect(joined[k].im).toBeCloseTo(whole[k].im, 12);
      check(`CASCADE-${k}-RE`, 'cross-edition-regression', whole[k].re, joined[k].re, 0.5e-12, '');
      check(`CASCADE-${k}-IM`, 'cross-edition-regression', whole[k].im, joined[k].im, 0.5e-12, '');
    }
  });

  it('is reciprocal: A D - B C = 1 (cosh^2 - sinh^2 = 1) over a seeded sweep', () => {
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 50; i += 1) {
      const m = lossyLineAbcd({ z0Ohm: 10 + 200 * rnd(), attenuationNpPerM: rnd(), phaseConstantRadPerM: 5 * rnd(), lengthM: 3 * rnd() });
      const ad = { re: m.a.re * m.d.re - m.a.im * m.d.im, im: m.a.re * m.d.im + m.a.im * m.d.re };
      const bc = { re: m.b.re * m.c.re - m.b.im * m.c.im, im: m.b.re * m.c.im + m.b.im * m.c.re };
      expect(ad.re - bc.re).toBeCloseTo(1, 9);
      expect(ad.im - bc.im).toBeCloseTo(0, 9);
      check(`RECIPROCITY-${i}-RE`, 'physical-property', 1, ad.re - bc.re, 0.5e-9, '');
      check(`RECIPROCITY-${i}-IM`, 'physical-property', 0, ad.im - bc.im, 0.5e-9, '');
    }
  });

  it('multi-bounce: a quarter-wave 70.71 ohm transformer after any 50 ohm lead matches 100 ohm exactly (Gamma_in = 0)', () => {
    const lead = lossyLineAbcd({ z0Ohm: 50, attenuationNpPerM: 0, phaseConstantRadPerM: 1.1, lengthM: 3.3 });
    const xfmr = lossyLineAbcd({ z0Ohm: Math.sqrt(50 * 100), attenuationNpPerM: 0, phaseConstantRadPerM: Math.PI / 2, lengthM: 1 });
    const r = terminatedTwoPortResponse({
      abcd: cascadeAbcd([lead, xfmr]),
      z0: 50,
      sourceImpedance: SRC,
      loadImpedance: { re: 100, im: 0 },
    });
    expect(Math.hypot(r.inputReflection.re, r.inputReflection.im)).toBeLessThan(1e-12);
    check('QUARTER-WAVE-TRANSFORMER-GAMMA', 'analytical-limit', 0, Math.hypot(r.inputReflection.re, r.inputReflection.im), 1e-12, '');
  });

  it('multi-bounce: lossless quarter-wave 100 ohm section on 200 ohm shows 50 ohm; a shunt 100 ohm stub adds 1/100 S (hand)', () => {
    const q = lossyLineAbcd({ z0Ohm: 100, attenuationNpPerM: 0, phaseConstantRadPerM: Math.PI / 2, lengthM: 1 });
    const r = terminatedTwoPortResponse({
      abcd: cascadeAbcd([shuntAdmittanceAbcd({ re: 0.01, im: 0 }), q]),
      z0: 50,
      sourceImpedance: SRC,
      loadImpedance: { re: 200, im: 0 },
    });
    // transformed load 100^2/200 = 50 ohm in parallel with 100 ohm: 1 / (1/50 + 1/100) = 33.333 ohm
    expect(r.inputImpedance.re).toBeCloseTo(100 / 3, 10);
    expect(Math.abs(r.inputImpedance.im)).toBeLessThan(1e-10);
    check('SHUNT-QUARTER-WAVE-RE', 'analytical-limit', 100 / 3, r.inputImpedance.re, 0.5e-10);
    check('SHUNT-QUARTER-WAVE-IM', 'analytical-limit', 0, r.inputImpedance.im, 1e-10);
  });

  it('LossyLine-style input (matched loss in dB, electrical length in rad) gives cosh/sinh of (dB ln10 / 20 + j rad), hand values', () => {
    // 20 log10(e) = 8.685889638065037 dB per neper, so 8.685889638065037 dB is alpha l = 1 Np; beta l = 0.6 rad.
    const m = lossyLineAbcd({ characteristicOhms: 50, matchedLossDb: 8.685889638065037, electricalLengthRad: 0.6 });
    const aRe = Math.cosh(1) * Math.cos(0.6);
    const aIm = Math.sinh(1) * Math.sin(0.6);
    expect(Math.abs(m.a.re - aRe)).toBeLessThan(1e-14);
    expect(Math.abs(m.a.im - aIm)).toBeLessThan(1e-14);
    expect(Math.abs(m.b.re - 50 * Math.sinh(1) * Math.cos(0.6))).toBeLessThan(1e-13);
    expect(Math.abs(m.b.im - 50 * Math.cosh(1) * Math.sin(0.6))).toBeLessThan(1e-13);
    check('LOSSYLINE-DB-A-RE', 'analytical-limit', aRe, m.a.re, 1e-14, '');
    check('LOSSYLINE-DB-A-IM', 'analytical-limit', aIm, m.a.im, 1e-14, '');
    // zero length, nonzero loss given as dB: pure attenuator-like section, no division by length needed
    const z = lossyLineAbcd({ characteristicOhms: 50, matchedLossDb: 0, electricalLengthRad: 0 });
    expect(z.a).toEqual({ re: 1, im: 0 });
  });

  it('alpha l above 700 Np throws RftkDomainError instead of returning NaN', () => {
    expect(() => lossyLineAbcd({ z0Ohm: 50, attenuationNpPerM: 800, phaseConstantRadPerM: 0, lengthM: 1 })).toThrow(RftkDomainError);
    expect(() => lossyLineAbcd({ characteristicOhms: 50, matchedLossDb: 7000, electricalLengthRad: 1 })).toThrow(RftkDomainError);
    const edge = lossyLineAbcd({ z0Ohm: 50, attenuationNpPerM: 600, phaseConstantRadPerM: 0, lengthM: 1 });
    expect(Number.isFinite(edge.a.re)).toBe(true);
    expect(Number.isFinite(edge.b.im)).toBe(true);
  });

  it('rejects invalid input with RftkDomainError', () => {
    const ok = { z0Ohm: 50, attenuationNpPerM: 0.1, phaseConstantRadPerM: 1, lengthM: 1 };
    for (const bad of [
      { z0Ohm: 0 },
      { z0Ohm: -50 },
      { z0Ohm: Number.NaN },
      { attenuationNpPerM: -0.1 },
      { attenuationNpPerM: Number.POSITIVE_INFINITY },
      { phaseConstantRadPerM: -1 },
      { phaseConstantRadPerM: Number.NaN },
      { lengthM: -1 },
      { lengthM: Number.POSITIVE_INFINITY },
    ]) {
      expect(() => lossyLineAbcd({ ...ok, ...bad })).toThrow(RftkDomainError);
    }
  });
});
