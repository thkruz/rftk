import { afterAll, describe, expect, it } from 'vitest';
import * as rf from '../src';
import type { EvidenceClass, Tolerance } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('amplifier-intermodulation');
afterAll(() => rec.flush());

function check(id: string, evidence: EvidenceClass, source: string, expected: number, actual: number, tol: Tolerance) {
  rec.check({
    caseId: id,
    model: 'AMP-IM3',
    output: id,
    unit: 'dB',
    sourceId: source,
    edition: 'rftk-amplifier@1',
    locator: id,
    inputKey: id,
    evidence,
    expected,
    actual,
    tol,
  });
}

// Unit Saleh curve: saturating input and peak output are both 0 dBm; amplitude gain 2, bA = 1 per mW.
const saleh0: rf.AmplifierModel = { kind: 'saleh', gainDb: 10 * Math.log10(4), psatDbm: 0, smoothness: 1 };
const salehPm: rf.AmplifierModel = { ...saleh0, amPm: { alphaPhi: Math.PI / 3, betaPhi: 1 } };

describe('two-tone C/IM3 [benchmark: mpmath Fourier quadrature of the curve, validation/benchmarks/amplifier.py]', () => {
  // Quadrature in mpmath is exact to 40 digits; the 512-point sum of a smooth periodic integrand converges
  // geometrically, observed error below 1e-9 dB; that is the stated tolerance (not widened).
  const TOL: Tolerance = { abs: 1e-9, why: '512-point midpoint rule on an analytic periodic integrand against 40-digit quadrature' };
  const rows: Array<[number, number, number]> = [
    [30, -27.00271813519956, 62.81974637650644],
    [20, -17.118922934930076, 42.94752101520978],
    [10, -8.19432990000878, 24.106237492283647],
    [6, -5.716181078039673, 17.687603830070206],
    [3, -4.704794115649121, 13.678173788011129],
  ];
  it.each(rows)('Saleh with AM/PM, total input back-off %i dB from saturation', (ibo, perTone, cim3) => {
    const r = rf.twoToneResponse(salehPm, -ibo);
    check(`IM3-PERTONE-${ibo}`, 'independent-benchmark', 'amplifier.py', perTone, r.perToneOutputDbm, TOL);
    check(`IM3-CIM3-${ibo}`, 'independent-benchmark', 'amplifier.py', cim3, r.carrierToIm3Db, TOL);
    expect(r.carrierToIm3Db).toBeCloseTo(r.perToneOutputDbm - r.im3Dbm, 12);
    expect(rf.carrierToIm3Db(salehPm, -ibo)).toBe(r.carrierToIm3Db);
  });
});

describe('two-tone small-signal limit [analytical]', () => {
  // Hand derivation: A(r) = a r (1 - b r^2 + ...). Two tones of amplitude a give envelope 2a cos(pi t); the cos(3 pi t)
  // component of (2a cos)^3 is (2a)^3/4, so IM3 = a b (2a)^3/4 and the carrier is 2 a x ... ratio C/IM3 = 1/(b a_tone^2)
  // with b = 1 per mW and a_tone^2 = P_total / 2: C/IM3 = 20 log10(2 / P_total) = 6.0206 + 2 IBO dB. With AM/PM the
  // cubic coefficient is complex, (-b + j (pi/3) b), so C/IM3 drops by 10 log10(1 + (pi/3)^2).
  // Next-order terms are relative O(b a^2 x few); at IBO 40 (a^2 = 5e-5) they move C/IM3 by under 2e-3 dB.
  const TOL: Tolerance = { abs: 2e-3, why: 'fifth-order terms are relative 1e-4 at IBO 40 dB; 20 log10(1 + 2e-4) = 1.7e-3 dB' };
  it('Saleh, no AM/PM: 6.0206 + 2 IBO (IBO 40 and 50 dB)', () => {
    for (const ibo of [40, 50]) {
      check(
        `IM3-CUBIC-${ibo}`,
        'analytical-limit',
        'hand derivation',
        20 * Math.log10(2 / 10 ** (-ibo / 10)),
        rf.carrierToIm3Db(saleh0, -ibo),
        TOL,
      );
    }
  });
  it('Saleh with AM/PM: lower by 10 log10(1 + (pi/3)^2) = 3.2204 dB', () => {
    const lower = 10 * Math.log10(1 + (Math.PI / 3) ** 2);
    check(
      'IM3-CUBIC-PM-40',
      'analytical-limit',
      'hand derivation',
      20 * Math.log10(2 / 1e-4) - lower,
      rf.carrierToIm3Db(salehPm, -40),
      TOL,
    );
  });
  it('IM3 rises 2 dB per dB of back-off given up in the cubic region', () => {
    const d = rf.carrierToIm3Db(saleh0, -50) - rf.carrierToIm3Db(saleh0, -40);
    expect(d).toBeCloseTo(20, 2);
  });
  it('a hard limiter (Rapp s = 200) has finite IM3 even driven far over saturation; a linear region has none (huge C/IM3)', () => {
    const rapp: rf.AmplifierModel = { kind: 'rapp', gainDb: 0, psatDbm: 0, smoothness: 200 };
    expect(rf.carrierToIm3Db(rapp, 10)).toBeLessThan(25);
    expect(rf.carrierToIm3Db(rapp, -30)).toBeGreaterThan(100);
  });
});

describe('third-order intercept line [analytical]', () => {
  it('C/IM3 = 2 (OIP3 - Pout): carrier 10 dB under OIP3 gives 20 dB (mutation: 1x instead of 2x would give 10)', () => {
    expect(rf.carrierToIm3FromOip3Db({ perToneOutputDbm: 20, oip3Dbm: 30 })).toBe(20);
    expect(rf.carrierToIm3FromOip3Db({ perToneOutputDbm: 0, oip3Dbm: 40 })).toBe(80);
  });
});

describe('invalid input', () => {
  it('throws on non-finite drive and intercept inputs', () => {
    expect(() => rf.twoToneResponse(saleh0, Number.NaN)).toThrow(rf.RftkDomainError);
    expect(() => rf.carrierToIm3Db(saleh0, Number.POSITIVE_INFINITY)).toThrow(rf.RftkDomainError);
    expect(() => rf.carrierToIm3FromOip3Db({ perToneOutputDbm: Number.NaN, oip3Dbm: 30 })).toThrow(rf.RftkDomainError);
  });
});
