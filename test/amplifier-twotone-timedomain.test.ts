import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as rf from '../src';
import type { Tolerance } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

// Expected values: validation/fixtures/two-tone-timedomain.json, written by validation/benchmarks/two-tone-timedomain.py:
// a real two-tone record on a coherent FFT grid, instantaneous envelope by the analytic signal, the Saleh/Rapp curve
// (Rapp 1991 eqs. 11, 12, 14) applied to it sample by sample, spectrum by FFT. No window, no leakage; nothing is read
// from rftk. Derivation and assumptions: docs/validation/derivations.md#two-tone-envelope.
interface Row {
  totalInputDbm: number;
  perToneOutputDbm: number;
  im3Dbm: number;
  carrierToIm3Db: number;
  toneAsymmetryDb: number;
  im3AsymmetryDb: number;
  gridChangeDb: number;
}
interface Case {
  name: string;
  model: { kind: 'saleh' | 'rapp'; gainDb: number; psatDbm: number; smoothness?: number; amPm?: { alphaPhi: number; betaPhi: number } };
  rows: Row[];
}
interface Study {
  realCubic: Array<{ toneAmplitude: number; polyCarrier: number; polyIm3: number; closedFormCarrier: number; closedFormIm3: number }>;
  salehMatchedCubic: Array<{ totalInputDbm: number; polyCarrierToIm3Db: number }>;
  harmonicOverlap: Array<{ f1Bin: number; spacingBins: number; carrierToIm3Db: number }>;
  matchedC: number;
  salehGainAmplitude: number;
}
const fx = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'validation', 'fixtures', 'two-tone-timedomain.json'), 'utf8')) as {
  cases: Case[];
  assumptionStudy: Study;
};

const rec = recorder('amplifier-twotone-timedomain');
afterAll(() => rec.flush());
// The recorded actual is rounded to 12 significant digits. The Rapp s = 5 rows differ between Windows Node 24.22 and Linux
// Node 24.24 in the last 4 to 5 bits (3.6e-14 against 2.8e-14 dB), which made the committed accuracy report fail the CI
// freshness check. 12 digits is 1e-12 relative, far inside every tolerance here (1e-9 dB or more), and the pass/fail
// verdict is unchanged; only platform-dependent trailing digits leave the report.
const stable = (x: number): number => Number(x.toPrecision(12));
function check(id: string, expected: number, actual: number, tol: Tolerance) {
  actual = stable(actual);
  rec.check({
    caseId: id,
    model: 'AMP-IM3',
    output: id,
    unit: 'dB',
    sourceId: 'two-tone-timedomain.py',
    edition: 'rftk-amplifier@1',
    locator: id,
    inputKey: id,
    evidence: 'independent-benchmark',
    expected,
    actual,
    tol,
  });
}

const modelOf = (c: Case): rf.AmplifierModel => ({ smoothness: 1, ...c.model }) as rf.AmplifierModel;
// Reference noise floor. The reference is a double-precision Hilbert transform and FFT chain over 2^16 to 2^18 samples; its
// error in any spectral line is about 1e-14 of the carrier amplitude (roughly 45 machine epsilons; observed 0.8e-14 to
// 1.0e-14 when the 2^16 and 2^18 records are compared with rftk across 40 rows). An IM3 line 10^(-C/20) below the carrier
// therefore carries a dB error of (20 / ln 10) 1e-14 10^(C/20). The tolerance is that floor plus 1e-9 dB for the
// per-tone level and the 512-point sum; rows whose floor exceeds 1e-6 dB (C/IM3 above 140 dB) are not used, because the
// reference cannot resolve them. Nothing is widened to fit: the bound is set by the reference, and it is 1e-9 dB where
// the reference is clean.
const REF_FLOOR = 1e-14;
const USABLE_CIM3_DB = 140;
const usable = (c: Case): Row[] => c.rows.filter((r) => r.carrierToIm3Db <= USABLE_CIM3_DB);
const tolFor = (cim3Db: number): Tolerance => ({
  abs: 1e-9 + (20 / Math.LN10) * REF_FLOOR * 10 ** (cim3Db / 20),
  why: 'reference roundoff floor 1e-14 of carrier amplitude relative to the IM3 line, plus 1e-9 dB',
});

describe('two-tone time-domain FFT reference, coherent grid', () => {
  it('fixture covers Saleh with and without AM/PM and Rapp s = 1, 2, 5 from -50 to +20 dBm total input', () => {
    expect(fx.cases.map((c) => c.name)).toEqual(['saleh-noampm', 'saleh-ampm', 'rapp-s1', 'rapp-s2', 'rapp-s5']);
    for (const c of fx.cases) expect(usable(c).length).toBeGreaterThanOrEqual(7);
  });

  it('record is symmetric: the two carriers and the two IM3 products agree, so one level each is meaningful', () => {
    for (const c of fx.cases)
      for (const r of usable(c)) {
        expect(r.toneAsymmetryDb).toBeLessThan(1e-9);
        // each IM3 line alone carries ten times the roundoff floor that their mean does (observed 1.03e-13 of the carrier at worst); the bound is 2e-13
        expect(r.im3AsymmetryDb).toBeLessThan(1e-9 + (20 / Math.LN10) * 2e-13 * 10 ** (r.carrierToIm3Db / 20));
      }
  });

  const matchesReference = (name: string): void => {
    const c = fx.cases.find((x) => x.name === name) as Case;
    const m = modelOf(c);
    for (const r of usable(c)) {
      const got = rf.twoToneResponse(m, r.totalInputDbm);
      const tol = tolFor(r.carrierToIm3Db);
      check(`${name}-${r.totalInputDbm}-pertone`, r.perToneOutputDbm, got.perToneOutputDbm, tol);
      check(`${name}-${r.totalInputDbm}-im3`, r.im3Dbm, got.im3Dbm, tol);
      check(`${name}-${r.totalInputDbm}-cim3`, r.carrierToIm3Db, got.carrierToIm3Db, tol);
      expect(Math.abs(got.perToneOutputDbm - r.perToneOutputDbm)).toBeLessThan(tol.abs);
      expect(Math.abs(got.im3Dbm - r.im3Dbm)).toBeLessThan(tol.abs);
      expect(Math.abs(got.carrierToIm3Db - r.carrierToIm3Db)).toBeLessThan(tol.abs);
    }
  };

  it('twoToneResponse matches the FFT reference for Saleh without AM/PM: per-tone, IM3 and C/IM3 at every converged drive level', () => {
    matchesReference('saleh-noampm');
  });

  it('twoToneResponse matches the FFT reference for Saleh with AM/PM: per-tone, IM3 and C/IM3 at every converged drive level', () => {
    matchesReference('saleh-ampm');
  });

  it('twoToneResponse matches the FFT reference for Rapp s = 1: per-tone, IM3 and C/IM3 at every converged drive level', () => {
    matchesReference('rapp-s1');
  });

  it('twoToneResponse matches the FFT reference for Rapp s = 2: per-tone, IM3 and C/IM3 at every converged drive level', () => {
    matchesReference('rapp-s2');
  });

  it('twoToneResponse matches the FFT reference for Rapp s = 5: per-tone, IM3 and C/IM3 at every converged drive level', () => {
    matchesReference('rapp-s5');
  });

  it('carrierToIm3Db equals the FFT reference C/IM3 near and beyond compression (Saleh with AM/PM, Rapp s = 2)', () => {
    for (const name of ['saleh-ampm', 'rapp-s2']) {
      const c = fx.cases.find((x) => x.name === name) as Case;
      for (const r of usable(c).filter((x) => x.totalInputDbm >= 3)) {
        expect(Math.abs(rf.carrierToIm3Db(modelOf(c), r.totalInputDbm) - r.carrierToIm3Db)).toBeLessThan(tolFor(r.carrierToIm3Db).abs);
      }
    }
  });

  it('drive levels reach 1 dB compression and beyond (Saleh single-carrier P1dB is at 6.9 dBm input, peak envelope is 3 dB above the total)', () => {
    const c = fx.cases.find((x) => x.name === 'saleh-noampm') as Case;
    const m = modelOf(c);
    const hi = usable(c).filter((r) => rf.compressionDb(m, r.totalInputDbm + 3) >= 1);
    expect(hi.length).toBeGreaterThanOrEqual(3);
  });
});

describe('two-tone envelope-only assumption, where it holds and where it does not', () => {
  const s = fx.assumptionStudy;
  it('a real passband cubic y = g x - c x^3 gives carrier (g a - 9/4 c a^3) and IM3 3/4 c a^3: the envelope model with A = g r - 3/4 c r^3 is exact', () => {
    // closed form from expanding (a cos w1 t + a cos w2 t)^3; the FFT of the real record reproduces it to roundoff
    for (const r of s.realCubic) {
      expect(Math.abs(r.polyCarrier / r.closedFormCarrier - 1)).toBeLessThan(1e-9);
      // reference roundoff 1e-13 of the carrier amplitude against the IM3 line: relative power error 2e-13 sqrt(C/I)
      expect(Math.abs(r.polyIm3 / r.closedFormIm3 - 1)).toBeLessThan(2e-13 * Math.sqrt(r.polyCarrier / r.closedFormIm3));
    }
  });

  it('Saleh C/IM3 agrees with its matched real passband cubic in the small-signal limit and departs by the fifth-order term', () => {
    // Matched cubic: c = (4/3) aA bA. Next-order difference is relative ~ b a^2 per tone; at -50 dBm total (a^2 = 5e-6 mW,
    // b = 1e-3 per mW here) it is 1e-8 relative, at -20 dBm 1e-5 times a small factor. Tolerance 20 log10(1 + 1e-4) = 8.7e-4 dB
    // at -50, -40, -30; at -20 the measured difference is reported not asserted.
    const m: rf.AmplifierModel = { kind: 'saleh', gainDb: 30, psatDbm: 40, smoothness: 1 };
    for (const r of s.salehMatchedCubic.filter((x) => x.totalInputDbm <= -30)) {
      expect(Math.abs(rf.carrierToIm3Db(m, r.totalInputDbm) - r.polyCarrierToIm3Db)).toBeLessThan(8.7e-4);
    }
    const r20 = s.salehMatchedCubic.find((x) => x.totalInputDbm === -20) as { polyCarrierToIm3Db: number };
    const diff = Math.abs(rf.carrierToIm3Db(m, -20) - r20.polyCarrierToIm3Db);
    expect(diff).toBeGreaterThan(8.7e-4); // the cubic stops being a valid substitute here
    expect(diff).toBeLessThan(0.05);
  });

  it('moving the carrier to 2 beat spacings of DC (centre 32 bins, spacing 16) moves the envelope-only C/IM3 by 0.2 dB, and is unchanged from 8008 down to 68 bins: the narrowband limit', () => {
    const o = s.harmonicOverlap;
    const base = o[0]?.carrierToIm3Db as number;
    for (const r of o.slice(0, 3)) expect(Math.abs(r.carrierToIm3Db - base)).toBeLessThan(1e-9);
    const close = o.find((r) => r.f1Bin === 24);
    expect(Math.abs((close?.carrierToIm3Db as number) - base)).toBeGreaterThan(0.1);
  });
});
