import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import * as rf from '../src';
import type { EvidenceClass, Tolerance } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('amplifier');
afterAll(() => rec.flush());

// Expected values tagged [benchmark] come from validation/benchmarks/amplifier.py (mpmath, 40 digits, root-finding
// on the curve definitions, no closed forms from src/amplifier). [analytical] values are hand derivations written
// in the test. [regression] values were produced by SignalRange amplifier-models.ts (branch fix/circular-polarization)
// and prove equivalence with it, not correctness.
const MP: Tolerance = {
  abs: 1e-9,
  why: 'double-precision chain of a few logs/powers against a 40-digit reference: < 1e-12; 1e-9 allows 1e-9 dB bisection-free closed forms',
};
function check(id: string, evidence: EvidenceClass, source: string, expected: number, actual: number, tol: Tolerance, unit = 'dB') {
  rec.check({
    caseId: id,
    model: 'AMP-MODEL',
    output: id,
    unit,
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

// Saleh curve normalised so the peak output and the saturating input are both 0 dB (mW): gain 10 log10 4, Psat 0 dBm.
const SALEH_PHASE = { alphaPhi: Math.PI / 3, betaPhi: 1 };
const saleh0: rf.AmplifierModel = { kind: 'saleh', gainDb: 10 * Math.log10(4), psatDbm: 0, smoothness: 1 };
const salehPm: rf.AmplifierModel = { ...saleh0, amPm: SALEH_PHASE };
const rappUnit = (s: number): rf.AmplifierModel => ({ kind: 'rapp', gainDb: 0, psatDbm: 0, smoothness: s });

describe('Saleh closed forms [analytical]', () => {
  const aA = 2.1587;
  const bA = 1.1517;
  it('AM/AM eq. (1) peaks at r = 1/sqrt(bA) with A = aA / (2 sqrt(bA)) (dA/dr = 0 hand derivation)', () => {
    const rSat = 1 / Math.sqrt(bA);
    check(
      'SALEH-PEAK-R',
      'analytical-limit',
      'hand derivation',
      aA / (2 * Math.sqrt(bA)),
      rf.salehAmplitude(rSat, aA, bA),
      { abs: 1e-14, why: 'one division and one sqrt, 1e-16 relative' },
      'sqrt(mW)',
    );
    // the amplitude falls on either side of the peak
    expect(rf.salehAmplitude(rSat * 0.99, aA, bA)).toBeLessThan(rf.salehAmplitude(rSat, aA, bA));
    expect(rf.salehAmplitude(rSat * 1.01, aA, bA)).toBeLessThan(rf.salehAmplitude(rSat, aA, bA));
  });
  it('AM/PM eq. (2) is aP/bP at infinite drive and half of it at r^2 = 1/bP', () => {
    const aP = 4.0033;
    const bP = 9.104;
    expect(rf.salehPhaseRad(1e6, aP, bP)).toBeCloseTo(aP / bP, 9);
    check(
      'SALEH-PM-HALF',
      'analytical-limit',
      'hand derivation',
      aP / bP / 2,
      rf.salehPhaseRad(1 / Math.sqrt(bP), aP, bP),
      { abs: 1e-15, why: 'exact algebra, rounding only' },
      'rad',
    );
  });
  it('small-signal limit: amplitude -> aA r and the model gain -> gainDb', () => {
    check(
      'SALEH-SS-GAIN',
      'analytical-limit',
      'hand derivation',
      40,
      rf.outputPowerDbm({ ...saleh0, gainDb: 40, psatDbm: 44 }, -100) + 100,
      { abs: 1e-8, why: 'compression is 8.69 bA r^2 dB with bA r^2 about 1e-11 here' },
    );
    expect(rf.compressionDb({ ...saleh0, gainDb: 40, psatDbm: 44 }, -100)).toBeCloseTo(0, 8);
  });
  it('output power at the saturating input equals Psat in dBm (mutation: dBW/dBm 30 dB or 10 vs 20 log would move it)', () => {
    const m: rf.AmplifierModel = { kind: 'saleh', gainDb: 40, psatDbm: 44, smoothness: 1 };
    check(
      'SALEH-PSAT',
      'analytical-limit',
      'hand derivation',
      44,
      rf.outputPowerDbm(m, rf.salehSaturationInputDbm(m)),
      { abs: 1e-12, why: 'closed form at the peak' },
      'dBm',
    );
    expect(rf.salehSaturationInputDbm(m)).toBeCloseTo(44 - 40 + 6.020599913279624, 12);
  });
  it('P1dB: output 1 dB compression exactly at the model P1dB, Saleh and Rapp (compression definition)', () => {
    for (const m of [saleh0, rappUnit(1), rappUnit(2), rappUnit(3.5), { ...rappUnit(5), gainDb: 20, psatDbm: 30 }]) {
      const pin = rf.inputForOutputDbm(m, rf.p1dbDbm(m));
      check(`P1DB-COMPRESSION-${m.kind}-${m.smoothness}`, 'analytical-limit', 'definition', 1, rf.compressionDb(m, pin), {
        abs: 1e-9,
        why: 'inverse is closed form; float rounding of a few logs',
      });
    }
  });
  it('P1dB below Psat [benchmark]: Saleh 4.115144895103403 dB, Rapp s=1,2,3,5 (root-found in mpmath)', () => {
    check('P1DB-GAP-SALEH', 'independent-benchmark', 'amplifier.py', 4.115144895103403, rf.p1dbBelowPsatDb('saleh'), MP);
    check('P1DB-GAP-RAPP-1', 'independent-benchmark', 'amplifier.py', 6.868253243801155, rf.p1dbBelowPsatDb('rapp', 1), MP);
    check('P1DB-GAP-RAPP-2', 'independent-benchmark', 'amplifier.py', 2.164617166681241, rf.p1dbBelowPsatDb('rapp', 2), MP);
    check('P1DB-GAP-RAPP-3', 'independent-benchmark', 'amplifier.py', 1.006874799761001, rf.p1dbBelowPsatDb('rapp', 3), MP);
    check('P1DB-GAP-RAPP-5', 'independent-benchmark', 'amplifier.py', 0.3301770772535395, rf.p1dbBelowPsatDb('rapp', 5), MP);
  });
  it('P1dB input is 9.135744808383027 dB below the saturating input [benchmark]', () => {
    const pin = rf.inputForOutputDbm(saleh0, rf.p1dbDbm(saleh0));
    check(
      'P1DB-IBO-SALEH',
      'independent-benchmark',
      'amplifier.py',
      -9.135744808383027,
      pin - rf.salehSaturationInputDbm(saleh0),
      MP,
      'dB',
    );
  });
});

describe('Rapp closed forms [analytical]', () => {
  it('limit s -> infinity is a hard limiter: min(g r, Asat)', () => {
    const g = 3;
    const vsat = 2;
    for (const r of [0.1, 0.5, 0.6, 0.7, 1, 5, 50]) {
      const hard = Math.min(g * r, vsat);
      // away from the knee (g r / Asat = 0.3 to 7.5) the error is q^(-2s) / (2s) or smaller, below 1e-9 for q >= 1.05 at s = 200
      expect(Math.abs(rf.rappAmplitude(r, g, vsat, 200) - hard)).toBeLessThan(1e-9 * hard);
    }
    // 1 % either side of the knee: error ~ q^-2s/(2s) with s = 200 is below 1e-3
    expect(Math.abs(rf.rappAmplitude((vsat / g) * 1.01, g, vsat, 200) - vsat)).toBeLessThan(vsat * 2e-3);
  });
  it('s = 1 closed form: Pout = G P / sqrt-free (1 + (G r/A)^2)^(1/2) amplitude (hand expansion)', () => {
    // s = 1: A(r) = g r / sqrt(1 + (g r / Asat)^2); at g r = Asat the amplitude is Asat / sqrt 2
    expect(rf.rappAmplitude(1, 2, 2, 1)).toBeCloseTo(2 / Math.SQRT2, 14);
  });
  it('P1dB gap tends to 0 as s grows (the hard-limiter limit)', () => {
    expect(rf.p1dbBelowPsatDb('rapp', 100)).toBeLessThan(0.02);
    expect(rf.p1dbBelowPsatDb('rapp', 100)).toBeGreaterThan(0);
  });
  it('P1dB gap at large s [benchmark]: finite and positive to s = 3000, 0 in the limit (no overflow at s = 5000)', () => {
    const REL: Tolerance = {
      abs: 0,
      rel: 1e-12,
      why: 'log1p/expm1 closed form against a 4000-digit evaluation of the curve definition: a few ulp',
    };
    check(
      'P1DB-GAP-RAPP-50',
      'independent-benchmark',
      'amplifier-rapp-large-s.py',
      8.68593306780276e-7,
      rf.p1dbBelowPsatDb('rapp', 50),
      REL,
    );
    check(
      'P1DB-GAP-RAPP-200',
      'independent-benchmark',
      'amplifier-rapp-large-s.py',
      2.171472409516259e-22,
      rf.p1dbBelowPsatDb('rapp', 200),
      REL,
    );
    check(
      'P1DB-GAP-RAPP-1000',
      'independent-benchmark',
      'amplifier-rapp-large-s.py',
      4.342944819032518e-103,
      rf.p1dbBelowPsatDb('rapp', 1000),
      REL,
    );
    check(
      'P1DB-GAP-RAPP-3000',
      'independent-benchmark',
      'amplifier-rapp-large-s.py',
      1.447648273010839e-303,
      rf.p1dbBelowPsatDb('rapp', 3000),
      REL,
    );
    // true value 8.7e-504 underflows a double: the hard-limiter limit is 0
    const g5000 = rf.p1dbBelowPsatDb('rapp', 5000);
    expect(Number.isFinite(g5000)).toBe(true);
    check('P1DB-GAP-RAPP-5000', 'independent-benchmark', 'amplifier-rapp-large-s.py', 0, g5000, {
      abs: 1e-300,
      why: 'true value 8.7e-504 underflows a double',
    });
    expect(rf.p1dbBelowPsatDb('rapp', 1e6)).toBe(0);
    const m = { kind: 'rapp' as const, gainDb: 30, psatDbm: 39, smoothness: 5000 };
    expect(rf.p1dbDbm(m)).toBeCloseTo(39, 12);
  });
  it('rappSmoothnessForGap inverts the gap [benchmark s=2 and s=3]', () => {
    check(
      'RAPP-S-FOR-GAP-2',
      'independent-benchmark',
      'amplifier.py',
      2,
      rf.rappSmoothnessForGap(2.164617166681241),
      { abs: 1e-9, why: 'gap source printed to 1e-15; slope ds/dgap about 1 so 1e-9 is generous but not widened' },
      '1',
    );
    check(
      'RAPP-S-FOR-GAP-3',
      'independent-benchmark',
      'amplifier.py',
      3,
      rf.rappSmoothnessForGap(1.006874799761001),
      { abs: 1e-9, why: 'as above; slope about 20 s per dB, source precision 1e-15' },
      '1',
    );
  });
});

describe('back-off with an explicit reference', () => {
  it('[benchmark] Saleh output back-off from saturation at input back-off 0, 3, 6, 10 dB', () => {
    const exp = [
      [0, 0],
      [3, 0.5080973354500827],
      [6, 1.925855960894285],
      [10, 4.807253789884877],
    ] as const;
    for (const [ibo, obo] of exp) {
      const pin = rf.salehSaturationInputDbm(saleh0) - ibo;
      check(`OBO-SAT-IBO-${ibo}`, 'independent-benchmark', 'amplifier.py', obo, rf.outputBackoffFromSaturationDb(saleh0, pin), MP);
      expect(rf.inputBackoffFromSaturationDb(saleh0, pin)).toBeCloseTo(ibo, 12);
    }
  });
  it('finding AMP-HPA-01 [benchmark]: at P1dB a Saleh TWTA is 0 dB from P1dB and 4.115144895103403 dB from saturation', () => {
    const pin = rf.inputForOutputDbm(saleh0, rf.p1dbDbm(saleh0));
    check('HPA01-FROM-P1DB', 'analytical-limit', 'definition', 0, rf.outputBackoffFromP1dbDb(saleh0, pin), {
      abs: 1e-9,
      why: 'inverse then forward closed forms',
    });
    check('HPA01-FROM-SAT', 'independent-benchmark', 'amplifier.py', 4.115144895103403, rf.outputBackoffFromSaturationDb(saleh0, pin), MP);
  });
  it('the two output references differ by exactly the P1dB gap at every drive', () => {
    for (const pin of [-30, -10, 0, 5]) {
      const diff = rf.outputBackoffFromP1dbDb(saleh0, pin) - rf.outputBackoffFromSaturationDb(saleh0, pin);
      expect(diff).toBeCloseTo(-rf.p1dbBelowPsatDb('saleh'), 12);
    }
  });
  it('inversion: input for an output back-off is closed form and round-trips; Rapp uses the linear intercept reference', () => {
    for (const obo of [0.5, 3, 6, 10, 20]) {
      const pin = rf.inputForOutputBackoffFromSaturationDb(saleh0, obo);
      expect(rf.outputBackoffFromSaturationDb(saleh0, pin)).toBeCloseTo(obo, 9);
      expect(rf.inputBackoffFromSaturationForOutputBackoffDb(saleh0, obo)).toBeCloseTo(rf.salehSaturationInputDbm(saleh0) - pin, 12);
    }
    const rapp = rappUnit(2);
    const pin = rf.inputForOutputBackoffFromSaturationDb(rapp, 3);
    expect(rf.outputBackoffFromSaturationDb(rapp, pin)).toBeCloseTo(3, 9);
    expect(rf.inputBackoffFromLinearInterceptForOutputBackoffDb(rapp, 3)).toBeCloseTo(0 - pin, 12);
    // small-signal region: output back-off equals input back-off from the intercept. Hand derivation: the
    // compression is 10 log10(1 + z^2s)^(1/s) = 4.343 z^(2s) / s dB = 2.17e-6 dB for s = 2 at 30 dB (z^4 = 1e-12 * ... o^4)
    expect(Math.abs(rf.inputBackoffFromLinearInterceptForOutputBackoffDb(rapp, 30) - 30)).toBeLessThan(3e-6);
  });
  it('a Rapp curve has no saturating input: a Saleh-only reference throws for it', () => {
    expect(() => rf.salehSaturationInputDbm(rappUnit(2))).toThrow(rf.RftkDomainError);
    expect(() => rf.inputForOutputBackoffFromSaturationDb(rappUnit(2), 0)).toThrow(rf.RftkDomainError);
  });
});

describe('equivalence with SignalRange amplifier-models [regression, not validation]', () => {
  // SignalRange amplifierFromDatasheet('saleh', 40, 40): Psat = 44.12 (rounded 4.12 dB constant, rftk uses 4.115144895).
  const sr: rf.AmplifierModel = { kind: 'saleh', gainDb: 40, psatDbm: 44.12, smoothness: 1, amPm: SALEH_PHASE };
  it('Saleh output powers', () => {
    const inputs = [-40, -30, -20, -10, 0, 10];
    const out = [-0.00008409152206939227, 9.999159121412603, 19.991594875116675, 29.916312528008223, 39.19733703824533, 44.11886209281945];
    inputs.forEach((x, i) => {
      check(
        `SR-SALEH-OUT-${x}`,
        'cross-edition-regression',
        'SignalRange amplifier-models.ts',
        out[i] as number,
        rf.outputPowerDbm(sr, x),
        { abs: 1e-9, why: 'same algebra; float rounding' },
        'dBm',
      );
    });
  });
  it('Rapp output powers and two-tone C/IM3 (Psat 39, s = 2.0898764024997867, gain 30)', () => {
    const rapp: rf.AmplifierModel = { kind: 'rapp', gainDb: 30, psatDbm: 39, smoothness: 2.0898764024997867 };
    const inputs = [-10, 0, 10, 20, 30];
    const out = [19.999777732830694, 29.972839749111856, 38, 38.9895837647592, 38.99991509868984];
    inputs.forEach((x, i) => {
      // 38 at input 10 dBm is 10 + 30 - 2 (compressed) per SignalRange; compare as printed
      check(
        `SR-RAPP-OUT-${x}`,
        'cross-edition-regression',
        'SignalRange amplifier-models.ts',
        out[i] as number,
        rf.outputPowerDbm(rapp, x),
        { abs: 1e-9, why: 'same algebra; float rounding' },
        'dBm',
      );
    });
    const im3 = [172.88305942846097, 89.28996588305738, 47.726878106091235];
    [-30, -10, 0].forEach((x, i) => {
      check(`SR-RAPP-IM3-${x}`, 'cross-edition-regression', 'SignalRange twoToneResponse', im3[i] as number, rf.carrierToIm3Db(rapp, x), {
        abs: 1e-6,
        why: 'same 512-point sum; the 172 dB point is rounding-dominated (products 1e-17 of the carrier)',
      });
    });
  });
  it('rappSmoothnessForGap(2) with Psat 39, P1dB 37 reproduces the SignalRange smoothness', () => {
    check(
      'SR-RAPP-S',
      'cross-edition-regression',
      'SignalRange rappSmoothnessForGap',
      2.0898764024997867,
      rf.rappSmoothnessForGap(2),
      { abs: 1e-9, why: 'both bisect to 1e-15' },
      '1',
    );
  });
  it('datasheet Saleh psat uses the exact closed-form gap, 0.005 dB from SignalRange rounded 4.12', () => {
    const m = rf.amplifierFromDatasheet({ kind: 'saleh', gainDb: 40, p1dbDbm: 40 });
    expect(m.psatDbm - 44.12).toBeCloseTo(-0.004855, 5);
  });
});

describe('properties [analytical]', () => {
  const arbModel = fc.record({
    kind: fc.constantFrom<'rapp' | 'saleh'>('rapp', 'saleh'),
    gainDb: fc.double({ min: -10, max: 60, noNaN: true }),
    psatDbm: fc.double({ min: -20, max: 60, noNaN: true }),
    smoothness: fc.double({ min: 0.5, max: 10, noNaN: true }),
  });
  it('power conservation: output never exceeds Psat nor the linear small-signal output (seeded)', () => {
    fc.assert(
      fc.property(arbModel, fc.double({ min: -80, max: 80, noNaN: true }), (m, pin) => {
        const out = rf.outputPowerDbm(m, pin);
        return out <= m.psatDbm + 1e-9 && out <= pin + m.gainDb + 1e-9;
      }),
      { seed: 20261214, numRuns: 500 },
    );
  });
  it('Saleh rising branch is monotone below saturation; inverse round-trips (seeded)', () => {
    fc.assert(
      fc.property(fc.double({ min: -60, max: -0.01, noNaN: true }), (ibo) => {
        const pin = rf.salehSaturationInputDbm(saleh0) + ibo;
        const out = rf.outputPowerDbm(saleh0, pin);
        const back = rf.inputForOutputDbm(saleh0, out);
        return Math.abs(back - pin) < 1e-6 && rf.outputPowerDbm(saleh0, pin + 0.01) > out;
      }),
      { seed: 20261214, numRuns: 300 },
    );
  });
  it('output falls again past saturation for Saleh, never for Rapp', () => {
    expect(rf.outputPowerDbm(saleh0, 10)).toBeLessThan(rf.outputPowerDbm(saleh0, 0));
    expect(rf.outputPowerDbm(rappUnit(2), 10)).toBeGreaterThanOrEqual(rf.outputPowerDbm(rappUnit(2), 0));
  });
  it('AM/PM: phase is 0 without amPm and pi/6 at the saturating input with the (pi/3, 1) shape', () => {
    expect(rf.envelopeResponse(saleh0, 1).phase).toBe(0);
    expect(rf.envelopeResponse(salehPm, 1).phase).toBeCloseTo(Math.PI / 6, 14);
  });
});

describe('invalid input and boundaries', () => {
  it('throws on NaN, Infinity, negative envelope, unreachable inverse and bad smoothness', () => {
    expect(() => rf.outputPowerDbm(saleh0, Number.NaN)).toThrow(rf.RftkDomainError);
    expect(() => rf.outputPowerDbm(saleh0, Number.NEGATIVE_INFINITY)).toThrow(rf.RftkDomainError);
    expect(() => rf.envelopeResponse(saleh0, -1)).toThrow(rf.RftkDomainError);
    expect(() => rf.inputForOutputDbm(saleh0, 0)).toThrow(rf.RftkDomainError);
    expect(() => rf.inputForOutputDbm(saleh0, 1)).toThrow(rf.RftkDomainError);
    expect(() => rf.rappAmplitude(1, 1, 1, 0)).toThrow(rf.RftkDomainError);
    expect(() => rf.p1dbBelowPsatDb('rapp', -1)).toThrow(rf.RftkDomainError);
    expect(() => rf.rappSmoothnessForGap(0)).toThrow(rf.RftkDomainError);
    expect(() => rf.rappSmoothnessForGap(100)).toThrow(rf.RftkDomainError);
    expect(() => rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: 30, p1dbDbm: 37 })).toThrow(rf.RftkDomainError);
    expect(() => rf.inputForOutputBackoffFromSaturationDb(saleh0, -1)).toThrow(rf.RftkDomainError);
  });
  it('zero drive gives zero amplitude and -Infinity dBm without throwing; a datasheet Rapp model reproduces its P1dB and Psat', () => {
    expect(rf.envelopeResponse(saleh0, 0)).toEqual({ amplitude: 0, phase: 0 });
    const m = rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: 30, p1dbDbm: 37, psatDbm: 39 });
    expect(rf.p1dbDbm(m)).toBeCloseTo(37, 9);
    expect(m.psatDbm).toBe(39);
  });
});
