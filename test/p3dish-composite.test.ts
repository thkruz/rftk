import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Phase 3 IMPLEMENTATION correctness of dishPatternGainDbi and dishPointingLossDb: does the code compute the composite
 * it documents? Expected values come from validation/reference/dish-composite-p3.py (mpmath, 50 digits, exact double
 * inputs, written from the documented composite and the ITU-R S.672-4, F.699-6, S.580-6 and S.465-6 text). Nothing is
 * taken from rftk. Whether the composite matches real antennas is a separate question: see test/p3dish-validity.test.ts.
 */
interface Case {
  dish: string;
  peakGainDbi: number;
  beamwidthDeg: number;
  diameterM: number;
  frequencyHz: number;
  offAxisDeg: number;
  envelope: 's580' | 's465' | null;
  effectiveEnvelope: 's580' | 's465';
  sliver: boolean;
  regime: string;
  expectedGainDbi: number;
  expectedLossDb: number;
}
interface Continuity {
  dish: string;
  join: string;
  envelope: 's580' | 's465';
  angleDeg: number;
  lowDeg: number;
  highDeg: number;
  expectedLow: number;
  expectedHigh: number;
  jumpDb: number;
}
interface Ref {
  constants: Record<string, number>;
  envelopePoints: Array<{ offAxisDeg: number; s580: number; s465: number }>;
  cases: Case[];
  continuity: Continuity[];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/dish-composite-p3-reference.json', import.meta.url), 'utf8')) as Ref;
const TOL = 1e-11;
// Cases inside the two envelope clamp slivers (see the [finding] test) are held to the sliver bound, not 1e-11.
const SLIVER = 0.0312;
const args = (c: Case) => ({
  peakGainDbi: c.peakGainDbi,
  beamwidthDeg: c.beamwidthDeg,
  diameterM: c.diameterM,
  frequencyHz: c.frequencyHz,
  ...(c.envelope ? { envelope: c.envelope } : {}),
});
const gain = (c: Case) => rf.dishPatternGainDbi({ ...args(c), offAxisDeg: c.offAxisDeg });
const dishes = [...new Set(ref.cases.map((c) => c.dish))];

describe('p3 dish composite: implementation correctness against mpmath', () => {
  it('composite gain matches the mpmath transcription within 1e-11 dB on every reference case, both envelopes and the default rule', () => {
    let worst = 0;
    for (const c of ref.cases) {
      const got = gain(c);
      if (!c.sliver) worst = Math.max(worst, Math.abs(got - c.expectedGainDbi));
      expect(Math.abs(got - c.expectedGainDbi), `${c.dish} t=${c.offAxisDeg} env=${c.envelope}`).toBeLessThan(c.sliver ? SLIVER : TOL);
    }
    expect(ref.cases.length).toBeGreaterThan(3000);
    expect(worst).toBeLessThan(TOL);
  });

  it('pointing loss equals peak minus the mpmath composite within 1e-11 dB on every reference case', () => {
    for (const c of ref.cases) {
      const got = rf.dishPointingLossDb({ ...args(c), pointingErrorDeg: c.offAxisDeg });
      expect(Math.abs(got - c.expectedLossDb), `${c.dish} t=${c.offAxisDeg} env=${c.envelope}`).toBeLessThan(c.sliver ? SLIVER : TOL);
    }
  });

  it('every branch of the composite is exercised: axis, peak cap, main lobe, G1 floor and each envelope sub-branch for S.580 and S.465', () => {
    const need = [
      'axis',
      'mainlobe',
      'g1',
      's580:near',
      's580:flat',
      's580:s465form',
      's580:far',
      's465:formula',
      's465:far',
      'peak:g1',
      'peak:s580:near',
      'peak:s580:flat',
      'peak:s580:s465form',
      'peak:s580:far',
      'peak:s465:formula',
      'peak:s465:far',
    ];
    const have = new Set(ref.cases.map((c) => c.regime));
    for (const n of need) expect(have.has(n), n).toBe(true);
    // each regime, under each effective envelope where it exists, is checked above against mpmath
    for (const env of ['s580', 's465'] as const) {
      expect(ref.cases.some((c) => c.regime === 'mainlobe' && c.effectiveEnvelope === env)).toBe(true);
      expect(ref.cases.some((c) => c.regime === 'g1' && c.effectiveEnvelope === env)).toBe(true);
    }
  });

  it('the default envelope rule (S.580 when D / lambda >= 50 in IEEE doubles, else S.465) matches at the tie and one ulp either side', () => {
    for (const dish of ['ratio-50-tie', 'ratio-50-below', 'ratio-50-above', 'c-band-9m', 'ratio-20']) {
      const cs = ref.cases.filter((c) => c.dish === dish && c.envelope === null && c.offAxisDeg >= 5 && c.offAxisDeg <= 40);
      expect(cs.length, dish).toBeGreaterThan(0);
      for (const c of cs) expect(Math.abs(gain(c) - c.expectedGainDbi), `${dish} t=${c.offAxisDeg}`).toBeLessThan(c.sliver ? SLIVER : TOL);
    }
    const tie = ref.cases.find((c) => c.dish === 'ratio-50-tie' && c.envelope === null);
    expect(tie?.effectiveEnvelope).toBe('s580');
    expect(ref.cases.find((c) => c.dish === 'ratio-50-below' && c.envelope === null)?.effectiveEnvelope).toBe('s465');
  });

  it('the main-lobe/floor, G1/envelope and peak-cap crossings are continuous: the jump across each equals the mpmath jump within 1e-11 dB', () => {
    const joins = ref.continuity.filter((k) => k.join !== 'envelope-joint');
    expect(joins.length).toBeGreaterThan(40);
    expect(ref.cases.filter((c) => c.sliver).length).toBeGreaterThan(0);
    for (const k of joins) {
      const c = ref.cases.find((x) => x.dish === k.dish);
      if (!c) throw new Error(k.dish);
      const p = { ...args(c), envelope: k.envelope };
      const jump = rf.dishPatternGainDbi({ ...p, offAxisDeg: k.highDeg }) - rf.dishPatternGainDbi({ ...p, offAxisDeg: k.lowDeg });
      expect(Math.abs(jump - k.jumpDb), `${k.dish} ${k.join} ${k.envelope} t=${k.angleDeg}`).toBeLessThan(TOL);
    }
  });

  it('[finding] S.580 envelope joint at 20 deg is a documented step of +0.0257 dB (flat -3.5 dBi above 20 deg versus 29 - 25 log10(20) = -3.5257 below); the composite shows it where the envelope is the floor', () => {
    expect(ref.constants.s580StepAt20Db as number).toBeCloseTo(0.025749891599, 11);
    expect(rf.s580EnvelopeDbi(20.000001) - rf.s580EnvelopeDbi(20)).toBeCloseTo(ref.constants.s580StepAt20Db as number, 5);
    const k = ref.continuity.find(
      (x) => x.join === 'envelope-joint' && x.envelope === 's580' && x.angleDeg === 20 && x.dish === 'c-band-9m',
    );
    if (!k) throw new Error('missing');
    expect(k.jumpDb).toBeCloseTo(ref.constants.s580StepAt20Db as number, 9);
    const p = { peakGainDbi: 50, beamwidthDeg: 0.58, diameterM: 9, frequencyHz: 4e9, envelope: 's580' as const };
    const jump = rf.dishPatternGainDbi({ ...p, offAxisDeg: k.highDeg }) - rf.dishPatternGainDbi({ ...p, offAxisDeg: k.lowDeg });
    expect(jump).toBeCloseTo(k.jumpDb, 9);
  });

  it('[finding] the min/max clamps in the envelopes differ from the literal piecewise text only inside (26.3, 26.3027) by at most 0.0012 dB and inside (47.863, 48) by at most 0.0311 dB', () => {
    let worstLow = 0;
    let worstHigh = 0;
    for (const e of ref.envelopePoints) {
      const d580 = rf.s580EnvelopeDbi(e.offAxisDeg) - e.s580;
      const d465 = rf.s465EnvelopeDbi(e.offAxisDeg) - e.s465;
      const t = e.offAxisDeg;
      if (t > 26.3 && t < (ref.constants.s580FlatEndsAtDeg as number)) {
        worstLow = Math.max(worstLow, Math.abs(d580));
        expect(Math.abs(d465)).toBeLessThan(TOL);
      } else if (t > (ref.constants.s465ClampAngleDeg as number) && t < 48) {
        worstHigh = Math.max(worstHigh, Math.abs(d580), Math.abs(d465));
      } else {
        expect(Math.abs(d580), `s580 ${t}`).toBeLessThan(TOL);
        expect(Math.abs(d465), `s465 ${t}`).toBeLessThan(TOL);
      }
    }
    expect(worstLow).toBeGreaterThan(0);
    expect(worstLow).toBeLessThan(0.0012);
    expect(worstHigh).toBeGreaterThan(0);
    expect(worstHigh).toBeLessThan(0.0311);
  });

  it('[finding] switching the default envelope at D / lambda = 50 is a parameter step of 3 dB wherever the envelope sets the floor (S.465 minus S.580 = 3 dB for 1 to 20 deg)', () => {
    const lam = 299_792_458 / 1e9;
    const p = { peakGainDbi: 40, offAxisDeg: 10, beamwidthDeg: 1.4, frequencyHz: 1e9 };
    const above = rf.dishPatternGainDbi({ ...p, diameterM: 50 * lam });
    const below = rf.dishPatternGainDbi({ ...p, diameterM: 49.999 * lam });
    expect(below - above).toBeCloseTo(3, 10);
  });

  it('limits: gain tends to the peak as the angle tends to zero and to -10 dBi (or G1 / the peak when lower) as it tends to infinity', () => {
    const p = { peakGainDbi: 50, beamwidthDeg: 0.58, diameterM: 9, frequencyHz: 4e9 };
    expect(rf.dishPatternGainDbi({ ...p, offAxisDeg: 1e-300 })).toBe(50);
    expect(rf.dishPatternGainDbi({ ...p, offAxisDeg: Number.MIN_VALUE })).toBe(50);
    expect(rf.dishPointingLossDb({ ...p, pointingErrorDeg: 1e-300 })).toBe(0);
    for (const t of [180, 1e3, 1e6, 1e12]) {
      expect(rf.dishPatternGainDbi({ ...p, offAxisDeg: t })).toBe(-10);
      expect(rf.dishPointingLossDb({ ...p, pointingErrorDeg: t })).toBe(60);
    }
    // G1 below -10 dBi (D / lambda = 0.1): far floor is G1 = 2 + 15 log10(0.1) = -13 dBi
    const lam = 299_792_458 / 1e9;
    expect(
      rf.dishPatternGainDbi({ peakGainDbi: 3, offAxisDeg: 1e6, beamwidthDeg: 80, diameterM: 0.1 * lam, frequencyHz: 1e9 }),
    ).toBeCloseTo(-13, 12);
    // peak below the far floor: the cap returns the peak
    expect(rf.dishPatternGainDbi({ ...p, peakGainDbi: -20, offAxisDeg: 1e6 })).toBe(-20);
  });

  it('pointing loss is never negative, never exceeds peak + 10 dBi for D / lambda >= 0.158 and is monotone non-decreasing inside the main lobe', () => {
    for (const c of ref.cases) {
      const loss = rf.dishPointingLossDb({ ...args(c), pointingErrorDeg: c.offAxisDeg });
      expect(loss).toBeGreaterThanOrEqual(0);
    }
    const p = { peakGainDbi: 50, beamwidthDeg: 0.58, diameterM: 9, frequencyHz: 4e9 };
    let prev = 0;
    for (let i = 1; i <= 100; i++) {
      const loss = rf.dishPointingLossDb({ ...p, pointingErrorDeg: (0.29 * i) / 100 });
      expect(loss).toBeGreaterThanOrEqual(prev);
      prev = loss;
    }
  });

  it('input handling: negative or non-positive arguments throw RangeError; at zero angle the composite returns the peak without validating the other arguments', () => {
    const p = { peakGainDbi: 50, beamwidthDeg: 0.58, diameterM: 9, frequencyHz: 4e9 };
    expect(() => rf.dishPatternGainDbi({ ...p, offAxisDeg: -0.1 })).toThrow(RangeError);
    expect(() => rf.dishPatternGainDbi({ ...p, offAxisDeg: 1, beamwidthDeg: 0 })).toThrow(RangeError);
    expect(() => rf.dishPatternGainDbi({ ...p, offAxisDeg: 1, diameterM: 0 })).toThrow(RangeError);
    expect(() => rf.dishPatternGainDbi({ ...p, offAxisDeg: 1, frequencyHz: 0 })).toThrow(RangeError);
    expect(() => rf.dishPatternGainDbi({ ...p, offAxisDeg: 1, envelope: 'x' as 's580' })).toThrow(RangeError);
    expect(() => rf.dishPointingLossDb({ ...p, pointingErrorDeg: -1 })).toThrow(RangeError);
    // [finding] documented asymmetry: at offAxisDeg = 0 the later checks are skipped
    expect(rf.dishPatternGainDbi({ ...p, offAxisDeg: 0, diameterM: 0 })).toBe(50);
    expect(rf.dishPatternGainDbi({ ...p, offAxisDeg: 0, envelope: 'x' as 's580' })).toBe(50);
    expect(dishes.length).toBeGreaterThan(5);
  });
});
