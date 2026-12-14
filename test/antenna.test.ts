import { afterAll, describe, expect, it } from 'vitest';
import * as rf from '../src';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('antenna');
afterAll(() => rec.flush());

// Evidence tags in names: [published] a value printed in a named datasheet/standard, [analytical] an independent
// closed form written in the test, [regression] equivalence with the SignalRange formula (not validation).
const C = 299_792_458;
const lambda = (f: number) => C / f;

describe('aperture gain', () => {
  it('[analytical] G = eta (pi D / lambda)^2 for D = 3 m, 12 GHz, eta = 0.6', () => {
    const k = (Math.PI * 3) / lambda(12e9);
    const expected = 10 * Math.log10(0.6 * k * k);
    expect(rf.apertureGainDbi({ diameterM: 3, frequencyHz: 12e9, efficiency: 0.6 })).toBeCloseTo(expected, 10);
  });
  it('[analytical] efficiency 1 and D = lambda / pi gives 0 dBi (k = 1)', () => {
    expect(rf.apertureGainDbi({ diameterM: lambda(5e9) / Math.PI, frequencyHz: 5e9, efficiency: 1 })).toBeCloseTo(0, 10);
  });
  it('[analytical] doubling the diameter adds 20 log10 2 (not 10 log10 2: catches a 10-vs-20 log mutation)', () => {
    const a = rf.apertureGainDbi({ diameterM: 2, frequencyHz: 4e9, efficiency: 0.65 });
    const b = rf.apertureGainDbi({ diameterM: 4, frequencyHz: 4e9, efficiency: 0.65 });
    expect(b - a).toBeCloseTo(6.020599913, 8);
  });
  it('[analytical] efficiency 0.5 costs 10 log10 2 relative to 1.0', () => {
    const a = rf.apertureGainDbi({ diameterM: 2, frequencyHz: 4e9, efficiency: 1 });
    const b = rf.apertureGainDbi({ diameterM: 2, frequencyHz: 4e9, efficiency: 0.5 });
    expect(a - b).toBeCloseTo(3.010299957, 8);
  });
  // Datasheet gain is printed to 0.1 dB (+/-0.05); the efficiencies 0.70 and 0.63 are inferred from the printed gain
  // (the datasheets print no efficiency), rounded to 2 digits (+/-0.005 = +/-0.03 dB). Tolerance 0.1 dB = both.
  it('[published] CPI 9.0 m Cassegrain 655-0025C, 4 GHz: 50.0 dBi (consistent with eta 0.70)', () => {
    const g = rf.apertureGainDbi({ diameterM: 9, frequencyHz: 4e9, efficiency: 0.7 });
    expect(Math.abs(g - 50.0)).toBeLessThan(0.1);
  });
  it('[published] Prodelin 1244 2.4 m, 11.725 GHz: 47.4 dBi (consistent with eta 0.63)', () => {
    const g = rf.apertureGainDbi({ diameterM: 2.4, frequencyHz: 11.725e9, efficiency: 0.63 });
    expect(Math.abs(g - 47.4)).toBeLessThan(0.1);
  });
  it('invalid input throws', () => {
    expect(() => rf.apertureGainDbi({ diameterM: 0, frequencyHz: 4e9, efficiency: 0.6 })).toThrow(RangeError);
    expect(() => rf.apertureGainDbi({ diameterM: 1, frequencyHz: -4e9, efficiency: 0.6 })).toThrow(RangeError);
    expect(() => rf.apertureGainDbi({ diameterM: 1, frequencyHz: 4e9, efficiency: 0 })).toThrow(RangeError);
    expect(() => rf.apertureGainDbi({ diameterM: 1, frequencyHz: 4e9, efficiency: 1.2 })).toThrow(RangeError);
    expect(() => rf.apertureGainDbi({ diameterM: Number.NaN, frequencyHz: 4e9, efficiency: 0.6 })).toThrow(RangeError);
  });
});

describe('Ruze surface error and blockage', () => {
  it('[analytical] sigma = lambda / (4 pi) gives exp(-1): 10 log10(e) = 4.3429448 dB', () => {
    const f = 10e9;
    const sigma = lambda(f) / (4 * Math.PI);
    expect(rf.ruzeEfficiency({ surfaceRmsM: sigma, frequencyHz: f })).toBeCloseTo(Math.exp(-1), 12);
    expect(rf.ruzeLossDb({ surfaceRmsM: sigma, frequencyHz: f })).toBeCloseTo(4.342944819, 8);
  });
  it('[analytical] small-error loss is 10 log10(e) (4 pi)^2 (sigma/lambda)^2 = 685.8 (sigma/lambda)^2 dB', () => {
    const f = 30e9;
    const ratio = 0.002;
    const expected = 10 * Math.log10(Math.E) * (4 * Math.PI) ** 2 * ratio ** 2;
    expect(rf.ruzeLossDb({ surfaceRmsM: ratio * lambda(f), frequencyHz: f })).toBeCloseTo(expected, 10);
  });
  it('[analytical] zero error costs nothing; loss grows with the square of sigma (not linearly)', () => {
    expect(rf.ruzeLossDb({ surfaceRmsM: 0, frequencyHz: 12e9 })).toBe(0);
    const a = rf.ruzeLossDb({ surfaceRmsM: 0.0005, frequencyHz: 12e9 });
    const b = rf.ruzeLossDb({ surfaceRmsM: 0.001, frequencyHz: 12e9 });
    expect(b / a).toBeCloseTo(4, 10);
  });
  it('[analytical] blockage (1 - a)^2: a = 0.1 gives 0.81, a = 0 gives 1, a = 1 gives 0', () => {
    expect(rf.blockageEfficiency({ blockedAreaFraction: 0.1 })).toBeCloseTo(0.81, 12);
    expect(rf.blockageEfficiency({ blockedAreaFraction: 0 })).toBe(1);
    expect(rf.blockageEfficiency({ blockedAreaFraction: 1 })).toBe(0);
  });
  it('invalid input throws', () => {
    expect(() => rf.ruzeEfficiency({ surfaceRmsM: -1e-3, frequencyHz: 12e9 })).toThrow(RangeError);
    expect(() => rf.ruzeEfficiency({ surfaceRmsM: 1e-3, frequencyHz: 0 })).toThrow(RangeError);
    expect(() => rf.blockageEfficiency({ blockedAreaFraction: 1.1 })).toThrow(RangeError);
    expect(() => rf.blockageEfficiency({ blockedAreaFraction: -0.1 })).toThrow(RangeError);
  });
});

describe('half-power beamwidth', () => {
  it('[analytical] k lambda / D: 70 deg, 9 m, 4 GHz = 70 * 0.0749481145 / 9 = 0.58293 deg', () => {
    const v = rf.halfPowerBeamwidthDeg({ diameterM: 9, frequencyHz: 4e9, kFactorDeg: 70 });
    expect(v).toBeCloseTo((70 * (C / 4e9)) / 9, 12);
  });
  it('[analytical] beamwidth is inversely proportional to diameter and frequency', () => {
    const a = rf.halfPowerBeamwidthDeg({ diameterM: 1, frequencyHz: 10e9, kFactorDeg: 70 });
    expect(rf.halfPowerBeamwidthDeg({ diameterM: 2, frequencyHz: 10e9, kFactorDeg: 70 })).toBeCloseTo(a / 2, 12);
    expect(rf.halfPowerBeamwidthDeg({ diameterM: 1, frequencyHz: 20e9, kFactorDeg: 70 })).toBeCloseTo(a / 2, 12);
  });
  it('invalid input throws', () => {
    expect(() => rf.halfPowerBeamwidthDeg({ diameterM: 0, frequencyHz: 4e9, kFactorDeg: 70 })).toThrow(RangeError);
    expect(() => rf.halfPowerBeamwidthDeg({ diameterM: 1, frequencyHz: 4e9, kFactorDeg: 0 })).toThrow(RangeError);
  });
  // Finding, not a pass criterion: the datasheet beamwidths are CPI 0.53 deg and Prodelin 0.7 deg, k = 70 gives
  // 0.583 and 0.746 deg (+10 %, +6.5 %); see the result file. The tests above only fix the formula.
});

describe('ITU-R sidelobe envelopes (regulatory maxima, not measured patterns)', () => {
  // The standard prints -3.5 dBi at 20 deg, 26.3 deg and -10 dBi at 48 deg, each rounded to 0.1 dB; the printed
  // breakpoint angles are rounded to 0.1 deg, and the slope is 25 dB/decade, so a 0.05 deg rounding in theta at 26.3 deg
  // moves the level by 25 * 0.05 / (26.3 ln 10) = 0.02 dB. Tolerance 0.05 dB covers printed rounding plus that.
  it('[published] S.580-6: 29 - 25 log10 theta reaches -3.5 dBi at 20 deg (Prodelin 1000-057 printed envelope)', () => {
    expect(Math.abs(rf.s580EnvelopeDbi(20) - -3.5)).toBeLessThan(0.05);
  });
  it('[published] S.580-6: -3.5 dBi flat between 20 and 26.3 deg, and 32 - 25 log10 theta meets it at 26.3 deg', () => {
    expect(rf.s580EnvelopeDbi(23)).toBe(-3.5);
    expect(Math.abs(32 - 25 * Math.log10(26.3) - -3.5)).toBeLessThan(0.05);
    expect(Math.abs(rf.s580EnvelopeDbi(26.3) - -3.5)).toBeLessThan(0.05);
  });
  it('[published] S.580-6 and S.465-6: -10 dBi at and beyond 48 deg, reached continuously from 32 - 25 log10 theta', () => {
    expect(rf.s580EnvelopeDbi(48)).toBe(-10);
    expect(rf.s465EnvelopeDbi(90)).toBe(-10);
    expect(Math.abs(rf.s465EnvelopeDbi(47.9) - -10)).toBeLessThan(0.05);
  });
  it('[analytical] S.465 and S.580 both equal 32 - 25 log10 theta at 30 deg; S.580 is 3 dB higher than S.465 at 10 deg', () => {
    const e = 32 - 25 * Math.log10(30);
    expect(rf.s465EnvelopeDbi(30)).toBeCloseTo(e, 12);
    expect(rf.s580EnvelopeDbi(30)).toBeCloseTo(e, 12);
    expect(rf.s465EnvelopeDbi(10) - rf.s580EnvelopeDbi(10)).toBeCloseTo(3, 12);
  });
  it('[analytical] envelopes are non-increasing with angle', () => {
    // S.580 as printed steps UP by 0.0257 dB at 20 deg (29 - 25 log10 20 = -3.5257, then a flat -3.5): the standard's
    // own rounding. The loop starts above 20 deg for S.580 and the step is asserted separately.
    let prev580 = Number.POSITIVE_INFINITY;
    let prev465 = Number.POSITIVE_INFINITY;
    for (let t = 1; t <= 100; t += 0.5) {
      const a = rf.s580EnvelopeDbi(t);
      const b = rf.s465EnvelopeDbi(t);
      if (t !== 20.5) expect(a).toBeLessThanOrEqual(prev580);
      expect(b).toBeLessThanOrEqual(prev465);
      prev580 = a;
      prev465 = b;
    }
  });
  it('[analytical] finding: S.580 as printed steps up 0.0257 dB across 20 deg (29 - 25 log10 20 to the flat -3.5)', () => {
    expect(rf.s580EnvelopeDbi(20.5) - rf.s580EnvelopeDbi(20)).toBeCloseTo(-3.5 - (29 - 25 * Math.log10(20)), 12);
  });
  it('invalid angle throws', () => {
    expect(() => rf.s580EnvelopeDbi(0)).toThrow(RangeError);
    expect(() => rf.s465EnvelopeDbi(-1)).toThrow(RangeError);
  });
  it('[analytical] G1 = 2 + 15 log10(D / lambda): D / lambda = 100 gives 32 dBi', () => {
    expect(rf.firstSidelobeLevelDbi({ diameterM: 100 * lambda(10e9), frequencyHz: 10e9 })).toBeCloseTo(32, 10);
  });
  it('[analytical] G1 = 2 + 15 log10(D / lambda) at D / lambda = 10, 50, 114 (F.699 worked antenna), 1000, from validation/benchmarks/antenna-misc.py', () => {
    // ITU-R F.699-6 recommends 2.1 / 2.2; expected values computed in Python, not by rftk
    const expected: Array<[number, number]> = [
      [10, 17],
      [50, 27.484550065040281],
      [114, 32.853572770047094],
      [1000, 47],
    ];
    for (const [ratio, g1] of expected) {
      expect(rf.firstSidelobeLevelDbi({ diameterM: ratio * lambda(10.7e9), frequencyHz: 10.7e9 })).toBeCloseTo(g1, 10);
    }
  });
});

describe('main lobe and composite pattern', () => {
  it('[analytical] half-power offset (theta3 / 2) is exactly 3 dB below peak', () => {
    const peak = 50;
    const g = rf.dishMainLobeGainDbi({ peakGainDbi: peak, offAxisDeg: 0.265, beamwidthDeg: 0.53 });
    expect(peak - g).toBeCloseTo(3, 12);
  });
  it('[analytical] composite pattern is also 3 dB down at theta3 / 2 (main lobe is above the floor)', () => {
    const d = 9;
    const f = 4e9;
    const bw = rf.halfPowerBeamwidthDeg({ diameterM: d, frequencyHz: f, kFactorDeg: 70 });
    const g = rf.dishPatternGainDbi({ peakGainDbi: 50, offAxisDeg: bw / 2, beamwidthDeg: bw, diameterM: d, frequencyHz: f });
    expect(50 - g).toBeCloseTo(3, 10);
    expect(
      rf.dishPointingLossDb({ peakGainDbi: 50, pointingErrorDeg: bw / 2, beamwidthDeg: bw, diameterM: d, frequencyHz: f }),
    ).toBeCloseTo(3, 10);
  });
  it('[analytical] on axis the pattern equals the peak and pointing loss is 0', () => {
    const p = { peakGainDbi: 50, beamwidthDeg: 0.58, diameterM: 9, frequencyHz: 4e9 };
    expect(rf.dishPatternGainDbi({ ...p, offAxisDeg: 0 })).toBe(50);
    expect(rf.dishPointingLossDb({ ...p, pointingErrorDeg: 0 })).toBe(0);
  });
  it('[analytical] pointing loss is quadratic in the error inside the main lobe (a tenth of a beamwidth costs 0.12 dB)', () => {
    const p = { peakGainDbi: 50, beamwidthDeg: 0.58, diameterM: 9, frequencyHz: 4e9 };
    expect(rf.dishPointingLossDb({ ...p, pointingErrorDeg: 0.058 })).toBeCloseTo(0.12, 10);
    expect(rf.dishPointingLossDb({ ...p, pointingErrorDeg: 0.116 })).toBeCloseTo(0.48, 10);
  });
  it('[analytical] far off axis the composite is the lower of G1 and the envelope: 10 deg, 9 m, 4 GHz, S.580', () => {
    const d = 9;
    const f = 4e9;
    const g1 = 2 + 15 * Math.log10(d / (C / f));
    const env = 29 - 25 * Math.log10(10);
    const g = rf.dishPatternGainDbi({ peakGainDbi: 50, offAxisDeg: 10, beamwidthDeg: 0.58, diameterM: d, frequencyHz: f });
    expect(g).toBeCloseTo(Math.min(g1, env), 10);
    expect(g).toBeCloseTo(4, 10);
  });
  it('[analytical] never exceeds the peak, never rises with angle once outside the main lobe, floor is -10 dBi', () => {
    const p = { peakGainDbi: 50, beamwidthDeg: 0.58, diameterM: 9, frequencyHz: 4e9 };
    let prev = 50;
    for (const t of [0.1, 0.3, 0.6, 1, 2, 5, 10, 20, 30, 48, 100, 180]) {
      const g = rf.dishPatternGainDbi({ ...p, offAxisDeg: t });
      expect(g).toBeLessThanOrEqual(prev);
      prev = g;
    }
    expect(prev).toBe(-10);
  });
  it('[analytical] envelope choice: explicit s465 at 10 deg is 3 dB above s580 where the envelope sets the floor', () => {
    const p = { peakGainDbi: 30, beamwidthDeg: 5, diameterM: 0.6, frequencyHz: 12e9, offAxisDeg: 30 };
    // D / lambda = 24 (< 50): default is s465
    expect(rf.dishPatternGainDbi(p)).toBeCloseTo(rf.dishPatternGainDbi({ ...p, envelope: 's465' }), 12);
  });
  it('[published] default envelope at exactly D / lambda = 50 is S.580 (S.580-6 Note 3: D / lambda greater than or equal to 50), 3 dB below S.465 at 10 deg', () => {
    // S.580-6 Note 3 "applies to antennas with D/lambda greater than or equal to 50"; 29 - 25 log10(10) = 4 dBi, S.465 gives 32 - 25 = 7 dBi
    const f = 12e9;
    const p = { peakGainDbi: 40, beamwidthDeg: 1, diameterM: 50 * lambda(f), frequencyHz: f, offAxisDeg: 10 };
    expect(rf.dishPatternGainDbi(p)).toBeCloseTo(4, 10);
    expect(rf.dishPatternGainDbi({ ...p, diameterM: 49.9 * lambda(f) })).toBeCloseTo(7, 10);
    expect(rf.dishPatternGainDbi({ ...p, diameterM: 50.1 * lambda(f) })).toBeCloseTo(4, 10);
  });
  it('[analytical] symmetric in sign convention: callers pass magnitude, negative angle throws', () => {
    expect(() => rf.dishMainLobeGainDbi({ peakGainDbi: 50, offAxisDeg: -1, beamwidthDeg: 0.5 })).toThrow(RangeError);
    expect(() => rf.dishMainLobeGainDbi({ peakGainDbi: 50, offAxisDeg: 1, beamwidthDeg: 0 })).toThrow(RangeError);
  });
  it('[regression] SignalRange 9 m C-band at 10 deg off axis: 4 dBi (DEV-ANT docs: "about 46 dB down")', () => {
    // SignalRange antenna-core.ts patternGain_dBi_ comment: 4 dBi at 10 deg for a 9 m C-band dish
    const g = rf.dishPatternGainDbi({ peakGainDbi: 50, offAxisDeg: 10, beamwidthDeg: 0.58, diameterM: 9, frequencyHz: 4e9 });
    expect(Math.abs(g - 4)).toBeLessThan(0.05);
  });
});

describe('polarization mismatch', () => {
  it('[analytical] linear: 0 at 0 deg, 3.0103 dB at 45 deg, +Infinity at 90 deg', () => {
    expect(rf.linearPolarizationLossDb(0)).toBe(0);
    expect(rf.linearPolarizationLossDb(45)).toBeCloseTo(10 * Math.log10(2), 12);
    expect(rf.linearPolarizationLossDb(90)).toBe(Number.POSITIVE_INFINITY);
    expect(rf.linearPolarizationLossDb(-90)).toBe(Number.POSITIVE_INFINITY);
  });
  it('[analytical] linear: cos^2 of skew, symmetric under sign and 180 deg, 20 log (not 10 log) of the field cosine', () => {
    for (const s of [10, 30, 60, 75]) {
      const expected = -10 * Math.log10(Math.cos((s * Math.PI) / 180) ** 2);
      expect(rf.linearPolarizationLossDb(s)).toBeCloseTo(expected, 12);
      expect(rf.linearPolarizationLossDb(-s)).toBeCloseTo(expected, 12);
      expect(rf.linearPolarizationLossDb(180 - s)).toBeCloseTo(expected, 10);
    }
    // 60 deg: cos^2 = 0.25 -> 6.0206 dB (a 10 log10 |cos| mutation would give 3.01)
    expect(rf.linearPolarizationLossDb(60)).toBeCloseTo(6.020599913, 8);
  });
  it('[analytical] degrees not radians: pi/2 = 1.5708 deg skew costs -20 log10 cos(1.5708 deg) = 0.00326 dB, not infinity', () => {
    expect(rf.linearPolarizationLossDb(Math.PI / 2)).toBeCloseTo(-20 * Math.log10(Math.cos((Math.PI / 2) * (Math.PI / 180))), 12);
  });
  it('[analytical] with finite XPD the crossed null is -10 log10(L) = the XPD', () => {
    expect(rf.linearPolarizationLossWithXpdDb({ skewDeg: 90, xpdDb: 30 })).toBeCloseTo(30, 10);
    expect(rf.linearPolarizationLossWithXpdDb({ skewDeg: 0, xpdDb: 30 })).toBeCloseTo(0, 12);
    // 45 deg: (1 + L) / 2 with L = 0.001
    expect(rf.linearPolarizationLossWithXpdDb({ skewDeg: 45, xpdDb: 30 })).toBeCloseTo(-10 * Math.log10((1 + 0.001) / 2), 10);
  });
  it('[analytical] linear on circular is 10 log10 2 = 3.0103 dB', () => {
    expect(rf.linearOnCircularLossDb()).toBeCloseTo(3.010299957, 8);
  });
  it('[analytical] circular efficiencies: ideal feed AR 1 is lossless matched and rejects the other hand', () => {
    expect(rf.circularPolarizationLossDb({ axialRatio: 1, hand: 'matched' })).toBe(0);
    expect(rf.circularPolarizationLossDb({ axialRatio: 1, hand: 'opposite' })).toBe(Number.POSITIVE_INFINITY);
  });
  it('[analytical] linear antenna (AR infinite) is 3.0103 dB for either hand', () => {
    for (const hand of ['matched', 'opposite'] as const) {
      expect(rf.circularPolarizationLossDb({ axialRatio: Number.POSITIVE_INFINITY, hand })).toBeCloseTo(3.010299957, 8);
    }
  });
  it('[analytical] matched + opposite efficiencies sum to 1 for any axial ratio', () => {
    for (const r of [1, 1.02, 1.12, 1.5, 2, 5, 100, 1e6]) {
      const m = rf.circularPolarizationEfficiency({ axialRatio: r, hand: 'matched' });
      const o = rf.circularPolarizationEfficiency({ axialRatio: r, hand: 'opposite' });
      expect(m + o).toBeCloseTo(1, 12);
    }
  });
  it('[analytical] AR 3 dB (r = 1.4125): matched efficiency 0.9716 (0.1252 dB), opposite 0.0284, from a Jones-vector inner product in Python', () => {
    // validation/benchmarks/antenna-misc.py: |<e_antenna, e_wave>|^2 for a unit Jones ellipse (r : 1) and an ideal circular wave
    const r = 10 ** (3 / 20);
    expect(rf.axialRatioDbToLinear(3)).toBeCloseTo(r, 12);
    expect(rf.circularPolarizationEfficiency({ axialRatio: r, hand: 'matched' })).toBeCloseTo(0.971590597445697, 12);
    expect(rf.circularPolarizationLossDb({ axialRatio: r, hand: 'matched' })).toBeCloseTo(0.125166967252938, 12);
    expect(rf.circularPolarizationEfficiency({ axialRatio: r, hand: 'opposite' })).toBeCloseTo(0.028409402554303, 12);
  });
  it('[analytical] axialRatioFromOppositeHandLossDb inverts the opposite-hand loss (round trip at 10 to 40 dB)', () => {
    for (const xdb of [3.5, 10, 18, 25, 30, 40]) {
      const r = rf.axialRatioFromOppositeHandLossDb(xdb);
      expect(r).toBeGreaterThanOrEqual(1);
      expect(rf.circularPolarizationLossDb({ axialRatio: r, hand: 'opposite' })).toBeCloseTo(xdb, 8);
    }
  });
  it('[analytical] 18 dB opposite-hand rejection costs 0.07 dB matched (known-deviations DEV-ANT-POL-02)', () => {
    // Hand check: rho = 10^-1.8 = 0.015849; r = (1 + sqrt(1 - a^2)) / a with a = 1 - 2 rho = 0.968302
    const rho = 10 ** -1.8;
    const a = 1 - 2 * rho;
    const r = (1 + Math.sqrt(1 - a * a)) / a;
    const matched = -10 * Math.log10((1 + r) ** 2 / (2 * (1 + r * r)));
    expect(rf.circularPolarizationLossDb({ axialRatio: rf.axialRatioFromOppositeHandLossDb(18), hand: 'matched' })).toBeCloseTo(
      matched,
      10,
    );
    expect(Math.abs(matched - 0.07)).toBeLessThan(0.005);
  });
  it('[analytical] opposite-hand loss at the linear limit 3.0103 dB is infinite axial ratio; below it throws', () => {
    expect(rf.axialRatioFromOppositeHandLossDb(10 * Math.log10(2))).toBe(Number.POSITIVE_INFINITY);
    expect(() => rf.axialRatioFromOppositeHandLossDb(2)).toThrow(RangeError);
  });
  it('invalid input throws', () => {
    expect(() => rf.circularPolarizationEfficiency({ axialRatio: 0.9, hand: 'matched' })).toThrow(RangeError);
    expect(() => rf.circularPolarizationEfficiency({ axialRatio: Number.NaN, hand: 'matched' })).toThrow(RangeError);
    expect(() => rf.linearPolarizationLossDb(Number.NaN)).toThrow(RangeError);
    expect(() => rf.linearPolarizationLossWithXpdDb({ skewDeg: 0, xpdDb: -1 })).toThrow(RangeError);
    expect(() => rf.axialRatioDbToLinear(-1)).toThrow(RangeError);
  });
});

describe('recorded datasheet and standard anchors', () => {
  it('[published] S.580 -3.5 dBi at 20 deg recorded for the accuracy report', () => {
    rec.check({
      caseId: 'ANT-PAT-S580-20DEG',
      model: 'ANT-PAT-01',
      output: 's580EnvelopeDbi',
      unit: 'dBi',
      sourceId: 'itu-r-s580-6',
      edition: 'S.580-6',
      locator: 'envelope breakpoint 20 deg',
      inputKey: 'theta=20',
      evidence: 'published-vector',
      expected: -3.5,
      actual: rf.s580EnvelopeDbi(20),
      tol: { abs: 0.05, why: 'printed to 0.1 dB; 29 - 25 log10 20 = -3.526 dBi' },
    });
  });
  it('[published] CPI 9 m 4 GHz gain 50.0 dBi recorded', () => {
    rec.check({
      caseId: 'ANT-GAIN-CPI9M-C',
      model: 'ANT-GAIN-01',
      output: 'apertureGainDbi',
      unit: 'dBi',
      sourceId: 'cpi-655-0025c',
      edition: '655-0025C 10-2023',
      locator: 'Ext. C-band linear, 4 GHz receive gain',
      inputKey: 'D=9,f=4e9,eta=0.70',
      evidence: 'manufacturer-datasheet',
      expected: 50.0,
      actual: rf.apertureGainDbi({ diameterM: 9, frequencyHz: 4e9, efficiency: 0.7 }),
      tol: { abs: 0.1, why: 'datasheet +/-0.05 dB rounding plus efficiency inferred to 2 digits (+/-0.03 dB)' },
    });
  });
});
