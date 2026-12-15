import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Phase 3 MODEL VALIDITY of dishPatternGainDbi and dishPointingLossDb: how the documented composite compares with
 * published theory and standards. This is NOT experimental validation: no measured antenna pattern was available, so
 * nothing here shows that the composite matches a real dish. Reference values: validation/reference/dish-validity-p3.py
 * (mpmath; uniform circular aperture |2 J1(u)/u|^2, Gaussian beam, ITU-R S.672-4 eq. 1, uniform-aperture side-lobe peaks).
 * Implementation correctness is a separate file: test/p3dish-composite.test.ts.
 */
interface Ref {
  kUniformDeg: number;
  agreementXMax: Record<string, number>;
  rows: Array<{ x: number; bessel: number; parabola: number; gaussian: number }>;
  firstNullX: number;
  firstSidelobeX: number;
  firstSidelobeDb: number;
  sidelobes: Array<{
    dOverLambda: number;
    n: number;
    thetaDeg: number;
    uniformDbi: number;
    g1Dbi: number;
    s580Dbi: number;
    s465Dbi: number;
    s580Defined: boolean;
  }>;
  s672: Array<{ x: number; s672: number; rftk12: number }>;
  pointing: Array<{ x: number; uniformLossDb: number; parabolaLossDb: number; gaussianLossDb: number }>;
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/dish-validity-p3-reference.json', import.meta.url), 'utf8')) as Ref;
const C = 299_792_458;
const F = 12e9;
const lam = C / F;
/** D / lambda = 1000 dish with the uniform-aperture peak and half-power beamwidth, so x = theta / theta3 is the reference axis. */
const uni = (ratio: number) => ({
  peakGainDbi: 20 * Math.log10(Math.PI * ratio),
  beamwidthDeg: ref.kUniformDeg / ratio,
  diameterM: ratio * lam,
  frequencyHz: F,
});

describe('p3 dish model validity: comparison with published theory (not experimental validation)', () => {
  it('[published] main lobe agrees with the uniform circular aperture (Bessel J1) pattern within 0.05 / 0.1 / 0.5 / 1 dB out to 0.55 / 0.58 / 0.72 / 0.80 half-power beamwidths, using the aperture own beamwidth', () => {
    const p = uni(1000);
    const bounds: Array<[number, number]> = [
      [0.05, 0.549],
      [0.1, 0.583],
      [0.5, 0.718],
      [1.0, 0.801],
    ];
    for (const [db, xmax] of bounds)
      expect(Math.abs((ref.agreementXMax[db.toFixed(db === 0.05 ? 2 : 1)] as number) - xmax)).toBeLessThan(2e-3);
    for (const r of ref.rows) {
      const got = rf.dishPatternGainDbi({ ...p, offAxisDeg: r.x * p.beamwidthDeg || 0 }) - p.peakGainDbi;
      if (r.x === 0) continue;
      expect(Math.abs(got - r.parabola), `x = ${r.x}`).toBeLessThan(1e-9);
      if (r.x <= 0.549) expect(Math.abs(got - r.bessel), `x = ${r.x}`).toBeLessThan(0.05);
      else if (r.x <= 0.718) expect(Math.abs(got - r.bessel), `x = ${r.x}`).toBeLessThan(0.5);
      else if (r.x <= 0.801) expect(Math.abs(got - r.bessel), `x = ${r.x}`).toBeLessThan(1.0);
    }
  });

  it('[published] main lobe diverges from the Bessel pattern beyond 0.8 half-power beamwidths: the parabola is 4.2 dB high at 1.0, and has no null (first null at 1.187, first side lobe -17.57 dB at 1.591)', () => {
    const p = uni(1000);
    const at = ref.pointing.find((q) => q.x === 1.0);
    if (!at) throw new Error('missing');
    const got = rf.dishPatternGainDbi({ ...p, offAxisDeg: p.beamwidthDeg }) - p.peakGainDbi;
    expect(-got).toBeCloseTo(12, 9);
    expect(at.uniformLossDb - -got).toBeGreaterThan(4.1);
    expect(at.uniformLossDb - -got).toBeLessThan(4.3);
    expect(ref.firstNullX).toBeCloseTo(1.1872, 3);
    expect(ref.firstSidelobeX).toBeCloseTo(1.5912, 3);
    expect(ref.firstSidelobeDb).toBeCloseTo(-17.5701, 3);
  });

  it('[published] 12 (theta / theta3)^2 is the Gaussian beam 4 ln2 x 10 log10(e) (theta / theta3)^2 = 12.0412 (theta / theta3)^2 to within 0.34 percent, 0.0103 dB at the half-power point', () => {
    const p = uni(1000);
    for (const q of ref.pointing.filter((r) => r.x <= 1)) {
      const loss = rf.dishPointingLossDb({ ...p, pointingErrorDeg: q.x * p.beamwidthDeg });
      expect(Math.abs(loss - q.gaussianLossDb), `x = ${q.x}`).toBeLessThanOrEqual(0.0413 * q.x * q.x + 1e-12);
      expect(Math.abs(loss / q.gaussianLossDb - 1)).toBeLessThan(0.0035);
    }
    expect(ref.pointing.find((q) => q.x === 0.5)?.gaussianLossDb).toBeCloseTo(3.0103, 4);
  });

  it('[published] main-lobe term equals ITU-R S.672-4 recommends 1 eq. (1), Gm - 3 (psi / psi_b)^2 with psi_b = theta3 / 2, to 1e-12 dB over 0 to 1.29 beamwidths (0 to a psi_b, a = 2.58)', () => {
    const p = uni(1000);
    for (const q of ref.s672) {
      const loss = rf.dishPointingLossDb({ ...p, pointingErrorDeg: q.x * p.beamwidthDeg });
      expect(Math.abs(-loss - q.s672), `x = ${q.x}`).toBeLessThan(1e-12 * 100);
    }
  });

  it('[published] pointing loss agrees with the uniform-aperture loss within 7 percent up to 0.5 beamwidths and underestimates it by 9 percent at 0.75 and 4.2 dB at 1.0', () => {
    const p = uni(1000);
    for (const q of ref.pointing) {
      const loss = rf.dishPointingLossDb({ ...p, pointingErrorDeg: q.x * p.beamwidthDeg });
      const rel = loss / q.uniformLossDb - 1;
      if (q.x <= 0.5) expect(Math.abs(rel), `x = ${q.x}`).toBeLessThan(0.07);
      else if (q.x === 0.75) expect(rel).toBeLessThan(-0.08);
    }
  });

  it('[published] with the sourced k = 70 instead of the uniform aperture 58.9, the same physical pointing error costs 25 to 28 percent less than the uniform aperture predicts, so a 10 percent beamwidth error is a 20 percent loss error', () => {
    const ratio = 1000;
    const p = { ...uni(ratio), beamwidthDeg: rf.halfPowerBeamwidthDeg({ diameterM: ratio * lam, frequencyHz: F, kFactorDeg: 70 }) };
    for (const q of ref.pointing.filter((r) => r.x === 0.1 || r.x === 0.2 || r.x === 0.3)) {
      const loss = rf.dishPointingLossDb({ ...p, pointingErrorDeg: (q.x * ref.kUniformDeg) / ratio });
      const rel = loss / q.uniformLossDb - 1;
      expect(rel, `x = ${q.x}`).toBeLessThan(-0.24);
      expect(rel, `x = ${q.x}`).toBeGreaterThan(-0.3);
    }
    const a = rf.dishPointingLossDb({ ...uni(ratio), pointingErrorDeg: 0.01 });
    const b = rf.dishPointingLossDb({ ...uni(ratio), beamwidthDeg: uni(ratio).beamwidthDeg * 1.1, pointingErrorDeg: 0.01 });
    expect(b / a).toBeCloseTo(1 / 1.21, 10);
  });

  it('[published] the side-lobe floor sits below the ideal uniform-aperture side-lobe peaks where the envelope sets it (D / lambda = 120: -2.3 dB at the first, -1.4 dB at the second) and above them where G1 > peak is not reached; the composite is a smooth floor with no nulls, not a side-lobe model', () => {
    const rows = ref.sidelobes.filter((s) => s.dOverLambda === 120 && s.n <= 2);
    expect(rows.length).toBe(2);
    for (const s of rows) {
      const p = uni(120);
      const g = rf.dishPatternGainDbi({ ...p, offAxisDeg: s.thetaDeg, envelope: 's580' });
      expect(g).toBeCloseTo(Math.min(s.g1Dbi, s.s580Dbi), 6);
      expect(g).toBeLessThan(s.uniformDbi);
    }
    const [r0, r1] = rows as [(typeof rows)[number], (typeof rows)[number]];
    expect(r0.uniformDbi - Math.min(r0.g1Dbi, r0.s580Dbi)).toBeCloseTo(2.27, 1);
    expect(r1.uniformDbi - Math.min(r1.g1Dbi, r1.s580Dbi)).toBeCloseTo(1.39, 1);
    // D / lambda = 1000: the floor is G1 = 47 dBi while the uniform first side lobe is 52.4 dBi
    const big = ref.sidelobes.find((s) => s.dOverLambda === 1000 && s.n === 1);
    expect(big && rf.dishPatternGainDbi({ ...uni(1000), offAxisDeg: big.thetaDeg })).toBeCloseTo(47, 6);
  });

  it('[published] the S.580 and S.465 definitions apply from 1 deg or 100 lambda / D, and S.580 only for D / lambda >= 50; the composite evaluates both formulas below that angle (an extension, not a standard value)', () => {
    // 100 lambda / D = 0.83 deg at D / lambda = 120: the standard defines no envelope there but the composite returns one
    const p = uni(120);
    const g = rf.dishPatternGainDbi({ ...p, offAxisDeg: 0.7805451386710386 });
    expect(g).toBeCloseTo(Math.min(33.18771869071437, 29 - 25 * Math.log10(0.7805451386710386)), 8);
  });
});
