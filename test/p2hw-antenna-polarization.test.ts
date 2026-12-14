import { describe, expect, it } from 'vitest';
import {
  apertureGainDbi,
  axialRatioDbToLinear,
  axialRatioFromOppositeHandLossDb,
  carrierToIm3FromOip3Db,
  circularPolarizationEfficiency,
  circularPolarizationLossDb,
  dishMainLobeGainDbi,
  halfPowerBeamwidthDeg,
  linearOnCircularLossDb,
  linearPolarizationLossDb,
  RftkDomainError,
} from '../src';

// Published: NAWCWD TP 8347 4th ed. section 3-1 p. 3-1.1 (rules of thumb 1 and 7), section 3-2 Table 1 (polarization
// loss), ITU-R S.672-4 Annex 1 recommends 1 eq. (1), Keysight AN 150 (5952-0292, Feb 2026 print) chapter 6 pp. 89-91
// (third-order intercept). Analytical values: validation/benchmarks/p2hw.py (mpmath, 40 digits, Jones vectors),
// written from the printed relations and not from rftk.

describe('P2 hardware: amplifier third-order intercept', () => {
  it('carrierToIm3FromOip3Db: AN 150 p. 91 prints TOI = -30 dBm - (-85 dBc)/2 = +12.5 dBm, so -30 dBm carriers sit 85 dB above IM3', () => {
    expect(carrierToIm3FromOip3Db({ perToneOutputDbm: -30, oip3Dbm: 12.5 })).toBeCloseTo(85, 12);
  });

  it('carrierToIm3FromOip3Db: AN 150 p. 90 prints -105 dBc at -40 dBm (slope 2), which the +12.5 dBm intercept reproduces', () => {
    expect(carrierToIm3FromOip3Db({ perToneOutputDbm: -40, oip3Dbm: 12.5 })).toBeCloseTo(105, 12);
  });

  it('carrierToIm3FromOip3Db: C/IM3 is zero at the intercept and changes 2 dB per dB of carrier level (AN 150 p. 90 slope of 2)', () => {
    expect(carrierToIm3FromOip3Db({ perToneOutputDbm: 20, oip3Dbm: 20 })).toBe(0);
    const a = carrierToIm3FromOip3Db({ perToneOutputDbm: -20, oip3Dbm: 15 });
    const b = carrierToIm3FromOip3Db({ perToneOutputDbm: -21, oip3Dbm: 15 });
    expect(b - a).toBeCloseTo(2, 12);
  });

  it('carrierToIm3FromOip3Db: non-finite inputs throw', () => {
    expect(() => carrierToIm3FromOip3Db({ perToneOutputDbm: Number.NaN, oip3Dbm: 10 })).toThrow(RftkDomainError);
    expect(() => carrierToIm3FromOip3Db({ perToneOutputDbm: 0, oip3Dbm: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
  });
});

describe('P2 hardware: dish aperture gain and beamwidth', () => {
  it('apertureGainDbi: TP 8347 p. 3-1.1 rule 1, G = eta 4 pi A / lambda^2, 3 m at 10 GHz with eta 0.55 gives 47.35263538 dBi', () => {
    expect(apertureGainDbi({ diameterM: 3, frequencyHz: 10e9, efficiency: 0.55 })).toBeCloseTo(47.3526353846598, 9);
  });

  it('apertureGainDbi: 0.6 m at 12 GHz with eta 0.65 gives 35.68236689 dBi and 1.8 m at 4 GHz with eta 1 gives 37.55323332 dBi', () => {
    expect(apertureGainDbi({ diameterM: 0.6, frequencyHz: 12e9, efficiency: 0.65 })).toBeCloseTo(35.68236689037805, 9);
    expect(apertureGainDbi({ diameterM: 1.8, frequencyHz: 4e9, efficiency: 1 })).toBeCloseTo(37.5532333239495, 9);
  });

  it('apertureGainDbi: a 30 m dish at 8.4 GHz with eta 0.7 gives 66.88557461 dBi (D/lambda about 840)', () => {
    expect(apertureGainDbi({ diameterM: 30, frequencyHz: 8.4e9, efficiency: 0.7 })).toBeCloseTo(66.8855746110976, 9);
  });

  it('apertureGainDbi: doubling the diameter adds 6.0206 dB and a 0.5 efficiency removes 3.0103 dB (rule 1 scales as eta D^2)', () => {
    const base = apertureGainDbi({ diameterM: 2, frequencyHz: 6e9, efficiency: 0.6 });
    expect(apertureGainDbi({ diameterM: 4, frequencyHz: 6e9, efficiency: 0.6 }) - base).toBeCloseTo(6.020599913279624, 10);
    expect(apertureGainDbi({ diameterM: 2, frequencyHz: 6e9, efficiency: 0.3 }) - base).toBeCloseTo(-3.010299956639812, 10);
  });

  it('apertureGainDbi: non-positive diameter, efficiency outside (0, 1] and a non-positive frequency throw', () => {
    expect(() => apertureGainDbi({ diameterM: 0, frequencyHz: 1e9, efficiency: 0.5 })).toThrow(RftkDomainError);
    expect(() => apertureGainDbi({ diameterM: 1, frequencyHz: 1e9, efficiency: 0 })).toThrow(RftkDomainError);
    expect(() => apertureGainDbi({ diameterM: 1, frequencyHz: 1e9, efficiency: 1.01 })).toThrow(RftkDomainError);
    expect(() => apertureGainDbi({ diameterM: 1, frequencyHz: 0, efficiency: 0.5 })).toThrow(RftkDomainError);
  });

  it('halfPowerBeamwidthDeg: TP 8347 p. 3-1.1 rule 7, BW = 70 lambda / d, 3 m at 10 GHz gives 0.6995157353 deg', () => {
    expect(halfPowerBeamwidthDeg({ diameterM: 3, frequencyHz: 10e9, kFactorDeg: 70 })).toBeCloseTo(0.699515735333333, 12);
  });

  it('halfPowerBeamwidthDeg: 0.6 m at 12 GHz with k 70 gives 2.914648897 deg; the k factor is a plain multiplier (k 58, k 75)', () => {
    expect(halfPowerBeamwidthDeg({ diameterM: 0.6, frequencyHz: 12e9, kFactorDeg: 70 })).toBeCloseTo(2.91464889722222, 12);
    expect(halfPowerBeamwidthDeg({ diameterM: 30, frequencyHz: 8.4e9, kFactorDeg: 58 })).toBeCloseTo(0.0689998514444444, 12);
    expect(halfPowerBeamwidthDeg({ diameterM: 1.2, frequencyHz: 2.2e9, kFactorDeg: 75 })).toBeCloseTo(8.51683119318182, 12);
  });

  it('halfPowerBeamwidthDeg: non-positive diameter, k or frequency throw', () => {
    expect(() => halfPowerBeamwidthDeg({ diameterM: 0, frequencyHz: 1e9, kFactorDeg: 70 })).toThrow(RftkDomainError);
    expect(() => halfPowerBeamwidthDeg({ diameterM: 1, frequencyHz: 1e9, kFactorDeg: 0 })).toThrow(RftkDomainError);
    expect(() => halfPowerBeamwidthDeg({ diameterM: 1, frequencyHz: -1, kFactorDeg: 70 })).toThrow(RftkDomainError);
  });
});

describe('P2 hardware: dish main-lobe parabola', () => {
  it('dishMainLobeGainDbi: ITU-R S.672-4 Annex 1 eq. (1), G = Gm - 3 (psi / psi_b)^2 with psi_b = beamwidth / 2, is -3 dB at half the beamwidth', () => {
    expect(dishMainLobeGainDbi({ peakGainDbi: 45, offAxisDeg: 0.25, beamwidthDeg: 0.5 })).toBeCloseTo(42, 12);
  });

  it('dishMainLobeGainDbi: Gm 45 dBi, beamwidth 0.5 deg gives 44.52 dBi at 0.1 deg and 33 dBi at 0.5 deg (psi / psi_b = 2)', () => {
    expect(dishMainLobeGainDbi({ peakGainDbi: 45, offAxisDeg: 0.1, beamwidthDeg: 0.5 })).toBeCloseTo(44.52, 12);
    expect(dishMainLobeGainDbi({ peakGainDbi: 45, offAxisDeg: 0.5, beamwidthDeg: 0.5 })).toBeCloseTo(33, 12);
  });

  it('dishMainLobeGainDbi: Gm 38.2 dBi, beamwidth 0.5 deg gives 20.92 dBi at 0.6 deg; Gm 30 dBi, beamwidth 2 deg gives 25.68 dBi at 1.2 deg', () => {
    expect(dishMainLobeGainDbi({ peakGainDbi: 38.2, offAxisDeg: 0.6, beamwidthDeg: 0.5 })).toBeCloseTo(20.92, 12);
    expect(dishMainLobeGainDbi({ peakGainDbi: 30, offAxisDeg: 1.2, beamwidthDeg: 2 })).toBeCloseTo(25.68, 12);
  });

  it('dishMainLobeGainDbi: on axis it returns the peak gain; a negative offset, non-positive beamwidth and NaN peak throw', () => {
    expect(dishMainLobeGainDbi({ peakGainDbi: 45, offAxisDeg: 0, beamwidthDeg: 0.5 })).toBe(45);
    expect(() => dishMainLobeGainDbi({ peakGainDbi: 45, offAxisDeg: -0.1, beamwidthDeg: 0.5 })).toThrow(RftkDomainError);
    expect(() => dishMainLobeGainDbi({ peakGainDbi: 45, offAxisDeg: 0.1, beamwidthDeg: 0 })).toThrow(RftkDomainError);
    expect(() => dishMainLobeGainDbi({ peakGainDbi: Number.NaN, offAxisDeg: 0.1, beamwidthDeg: 0.5 })).toThrow(RftkDomainError);
  });
});

describe('P2 hardware: polarization mismatch', () => {
  it('linearPolarizationLossDb: TP 8347 Table 1 prints 0 dB for parallel linear, -3 dB for a 45 degree slant, infinite loss for crossed', () => {
    expect(linearPolarizationLossDb(0)).toBe(0);
    expect(linearPolarizationLossDb(45)).toBeCloseTo(3.0103, 4);
    expect(linearPolarizationLossDb(90)).toBe(Number.POSITIVE_INFINITY);
    expect(linearPolarizationLossDb(135)).toBeCloseTo(3.0103, 4);
  });

  it('linearPolarizationLossDb: -20 log10 cos(skew) from the unit Jones inner product, 10 to 80 degrees (1e-12 dB)', () => {
    expect(linearPolarizationLossDb(10)).toBeCloseTo(0.13297082060129, 12);
    expect(linearPolarizationLossDb(30)).toBeCloseTo(1.249387366083, 12);
    expect(linearPolarizationLossDb(45)).toBeCloseTo(3.01029995663981, 12);
    expect(linearPolarizationLossDb(60)).toBeCloseTo(6.02059991327962, 12);
    expect(linearPolarizationLossDb(80)).toBeCloseTo(15.206595399768, 12);
  });

  it('linearPolarizationLossDb: the loss is even in skew and repeats every 180 degrees; NaN throws', () => {
    expect(linearPolarizationLossDb(-30)).toBeCloseTo(1.249387366083, 12);
    expect(linearPolarizationLossDb(210)).toBeCloseTo(1.249387366083, 10);
    expect(() => linearPolarizationLossDb(Number.NaN)).toThrow(RftkDomainError);
  });

  it('linearOnCircularLossDb: TP 8347 Table 1 prints -3 dB (ratio 1/2) between linear and circular polarization, 10 log10 2 = 3.010299957 dB', () => {
    expect(linearOnCircularLossDb()).toBeCloseTo(3.010299956639812, 12);
  });

  it('axialRatioDbToLinear: r = 10^(AR/20), 0 dB gives 1, 3 dB gives 1.41253754462, 10 dB gives 3.16227766017, 20 dB gives 10', () => {
    expect(axialRatioDbToLinear(0)).toBe(1);
    expect(axialRatioDbToLinear(3)).toBeCloseTo(1.4125375446227544, 12);
    expect(axialRatioDbToLinear(10)).toBeCloseTo(3.162277660168379, 12);
    expect(axialRatioDbToLinear(20)).toBeCloseTo(10, 12);
  });

  it('axialRatioDbToLinear: a negative axial ratio in dB throws', () => {
    expect(() => axialRatioDbToLinear(-0.1)).toThrow(RftkDomainError);
  });

  it('circularPolarizationEfficiency: TP 8347 Table 1 prints 0 dB for same-hand circular and a null for opposite hand at axial ratio 1', () => {
    expect(circularPolarizationEfficiency({ axialRatio: 1, hand: 'matched' })).toBe(1);
    expect(circularPolarizationEfficiency({ axialRatio: 1, hand: 'opposite' })).toBe(0);
    expect(circularPolarizationLossDb({ axialRatio: 1, hand: 'opposite' })).toBe(Number.POSITIVE_INFINITY);
  });

  it('circularPolarizationEfficiency: a linear antenna (axial ratio infinity) receives half of a circular wave, either hand (TP 8347 Table 1, -3 dB)', () => {
    expect(circularPolarizationEfficiency({ axialRatio: Number.POSITIVE_INFINITY, hand: 'matched' })).toBe(0.5);
    expect(circularPolarizationEfficiency({ axialRatio: Number.POSITIVE_INFINITY, hand: 'opposite' })).toBe(0.5);
  });

  it('circularPolarizationEfficiency: matched hand at axial ratios 0.5, 1, 3, 6, 10 and 20 dB equals the Jones inner product |<p, c>|^2', () => {
    const rows: Array<[number, number]> = [
      [1.0592537251772889, 0.9991727206848112],
      [1.1220184543019633, 0.9967045164234938],
      [1.4125375446227544, 0.9715905974456966],
      [1.9952623149688795, 0.9005688801371283],
      [3.162277660168379, 0.7874797872880345],
      [10, 0.599009900990099],
    ];
    for (const [axialRatio, expected] of rows) {
      expect(circularPolarizationEfficiency({ axialRatio, hand: 'matched' })).toBeCloseTo(expected, 14);
    }
  });

  it('circularPolarizationEfficiency: opposite hand at axial ratios 0.5, 1, 3, 6, 10 and 20 dB equals the Jones inner product |<p, c>|^2', () => {
    const rows: Array<[number, number]> = [
      [1.0592537251772889, 0.0008272793151887598],
      [1.1220184543019633, 0.003295483576506194],
      [1.4125375446227544, 0.028409402554303364],
      [1.9952623149688795, 0.0994311198628717],
      [3.162277660168379, 0.21252021271196553],
      [10, 0.400990099009901],
    ];
    for (const [axialRatio, expected] of rows) {
      expect(circularPolarizationEfficiency({ axialRatio, hand: 'opposite' })).toBeCloseTo(expected, 14);
    }
  });

  it('circularPolarizationLossDb: matched hand at axial ratio 3, 6, 10 and 20 dB loses 0.1252, 0.4548, 1.0376 and 2.2257 dB', () => {
    expect(circularPolarizationLossDb({ axialRatio: 1.4125375446227544, hand: 'matched' })).toBeCloseTo(0.12516696725293824, 11);
    expect(circularPolarizationLossDb({ axialRatio: 1.9952623149688795, hand: 'matched' })).toBeCloseTo(0.4548306449970598, 11);
    expect(circularPolarizationLossDb({ axialRatio: 3.162277660168379, hand: 'matched' })).toBeCloseTo(1.03760584690017, 11);
    expect(circularPolarizationLossDb({ axialRatio: 10, hand: 'matched' })).toBeCloseTo(2.22565999130174, 11);
  });

  it('circularPolarizationLossDb: opposite hand at axial ratio 0.5, 1, 3, 6, 10 and 20 dB loses 30.8235, 24.8208, 15.4654, 10.0248, 6.7260 and 3.9687 dB', () => {
    const rows: Array<[number, number]> = [
      [1.0592537251772889, 30.82347834383717],
      [1.1220184543019633, 24.820808483844537],
      [1.4125375446227544, 15.4653789933224],
      [1.9952623149688795, 10.024776692292775],
      [3.162277660168379, 6.725997580757456],
      [10, 3.96866350567974],
    ];
    for (const [axialRatio, expected] of rows) {
      expect(circularPolarizationLossDb({ axialRatio, hand: 'opposite' })).toBeCloseTo(expected, 10);
    }
  });

  it('circularPolarizationEfficiency: the two hands sum to 1 and an axial ratio below 1 or NaN throws', () => {
    for (const axialRatio of [1.05, 1.4, 2, 7.5]) {
      const sum =
        circularPolarizationEfficiency({ axialRatio, hand: 'matched' }) + circularPolarizationEfficiency({ axialRatio, hand: 'opposite' });
      expect(sum).toBeCloseTo(1, 14);
    }
    expect(() => circularPolarizationEfficiency({ axialRatio: 0.9, hand: 'matched' })).toThrow(RftkDomainError);
    expect(() => circularPolarizationEfficiency({ axialRatio: Number.NaN, hand: 'matched' })).toThrow(RftkDomainError);
  });

  it('axialRatioFromOppositeHandLossDb: inverts the Jones-vector opposite-hand losses back to axial ratios 1.0593, 1.1220, 1.4125, 1.9953 and 10', () => {
    expect(axialRatioFromOppositeHandLossDb(30.82347834383717)).toBeCloseTo(1.0592537251772889, 10);
    expect(axialRatioFromOppositeHandLossDb(24.820808483844537)).toBeCloseTo(1.1220184543019633, 10);
    expect(axialRatioFromOppositeHandLossDb(15.4653789933224)).toBeCloseTo(1.4125375446227544, 10);
    expect(axialRatioFromOppositeHandLossDb(10.024776692292775)).toBeCloseTo(1.9952623149688795, 10);
    expect(axialRatioFromOppositeHandLossDb(3.96866350567974)).toBeCloseTo(10, 9);
  });

  it('axialRatioFromOppositeHandLossDb: a loss below the 3.0103 dB linear limit and NaN throw', () => {
    expect(() => axialRatioFromOppositeHandLossDb(2)).toThrow(RftkDomainError);
    expect(() => axialRatioFromOppositeHandLossDb(Number.NaN)).toThrow(RftkDomainError);
  });
});
