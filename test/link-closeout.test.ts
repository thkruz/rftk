import { describe, expect, it } from 'vitest';
import {
  carrierToNoisePlusInterference,
  carrierToNoisePlusInterferenceDb,
  combineCarrierToNoiseDb,
  ebN0Db,
  linearPolarizationLossWithXpdDb,
  linkCarrierToNoiseDensityDbHz,
  transparentTransponderCn0DbHz,
} from '../src';

// Expected values: validation/benchmarks/link-closeout.py (mpmath, 50 digits), written from
// docs/validation/derivations.md (#link-noise-sum, #polarization-xpd-phase-average) and not from rftk.
// Published anchors: ITU-R Handbook, Mobile-satellite service (2002), printed p. 83 (PDF p. 97), the reciprocal C/N0
// equation and Table 12; JHU APL Technical Digest 20(3) (1999) p. 291, C/N0 = (Eb/N0) R.

const near = (actual: number, expected: number, tol: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
const DB_TOL = 1e-10;

describe('Link closeout: C/(N + sum I)', () => {
  it('carrierToNoisePlusInterference: linear powers from the reciprocal-sum derivation, one, two and three interferers', () => {
    const cases: [number, number, number[], number][] = [
      [1e-12, 2e-14, [3e-14, 5e-14], 10],
      [1e-12, 2e-14, [], 50],
      [1e-9, 1e-12, [4e-13], 714.2857142857143],
      [3.7e-11, 1.1e-13, [2e-13, 7e-14, 9e-15], 95.11568123393316],
    ];
    for (const [c, n, ints, expected] of cases) {
      const v = carrierToNoisePlusInterference({ carrierW: c, noiseW: n, interferenceW: ints });
      near(v / expected, 1, 1e-12);
    }
  });

  it('carrierToNoisePlusInterferenceDb: dB of the reciprocal sum, one, two and three interferers', () => {
    const cases: [number, number, number[], number][] = [
      [1e-12, 2e-14, [3e-14, 5e-14], 10],
      [1e-12, 2e-14, [], 16.989700043360187],
      [1e-9, 1e-12, [4e-13], 28.53871964321762],
      [3.7e-11, 1.1e-13, [2e-13, 7e-14, 9e-15], 19.78252122741287],
    ];
    for (const [c, n, ints, expected] of cases) {
      const v = carrierToNoisePlusInterferenceDb({ carrierW: c, noiseW: n, interferenceW: ints });
      near(v, expected, DB_TOL);
    }
  });
});

describe('Link closeout: series combination of C/N values', () => {
  it('combineCarrierToNoiseDb: reciprocal sum against mpmath for two to four terms and the single-term identity', () => {
    near(combineCarrierToNoiseDb([49.3, 67.0, 54.5]), 48.097625771293615, DB_TOL);
    near(combineCarrierToNoiseDb([15, 20]), 13.806689519339054, DB_TOL);
    near(combineCarrierToNoiseDb([10, 10]), 6.989700043360188, DB_TOL);
    near(combineCarrierToNoiseDb([30, 40, 50]), 29.546770212133424, DB_TOL);
    near(combineCarrierToNoiseDb([13.5]), 13.5, DB_TOL);
    near(combineCarrierToNoiseDb([25, 25, 25, 25]), 18.979400086720375, DB_TOL);
    near(combineCarrierToNoiseDb([-3, 6]), -3.5149694202523016, DB_TOL);
  });
});

describe('Link closeout: Eb/N0 from C/N0', () => {
  it('ebN0Db: C/N0 = (Eb/N0) R (JHU APL Technical Digest p. 291) against mpmath at six rates', () => {
    near(ebN0Db({ cn0DbHz: 80, bitRateBps: 1e6 }), 20, DB_TOL);
    near(ebN0Db({ cn0DbHz: 63.2, bitRateBps: 9600 }), 23.377287669604318, DB_TOL);
    near(ebN0Db({ cn0DbHz: 57.5, bitRateBps: 2400 }), 23.69788758288394, DB_TOL);
    near(ebN0Db({ cn0DbHz: 57.5, bitRateBps: 24000 }), 13.69788758288394, DB_TOL);
    near(ebN0Db({ cn0DbHz: 45, bitRateBps: 1 }), 45, DB_TOL);
    near(ebN0Db({ cn0DbHz: 100, bitRateBps: 5e7 }), 23.010299956639813, DB_TOL);
  });
});

describe('Link closeout: one-hop C/N0', () => {
  it('linkCarrierToNoiseDensityDbHz: Table 12 hops against mpmath with the exact Boltzmann constant', () => {
    near(
      linkCarrierToNoiseDensityDbHz({ eirpDbw: 30.0, pathLossDb: 190.3, otherLossesDb: 5.0, gOverTDbPerK: -14.0 }),
      49.29916717321767,
      DB_TOL,
    );
    near(
      linkCarrierToNoiseDensityDbHz({ eirpDbw: -4.5, pathLossDb: 197.6, otherLossesDb: 1.0, gOverTDbPerK: 29.0 }),
      54.499167173217664,
      DB_TOL,
    );
  });

  it('linkCarrierToNoiseDensityDbHz: GEO budget from the linear form EIRP (G/T) / (k L), 12 GHz at 38000 km', () => {
    // FSPL 205.62708007517207 dB from (4 pi d f / c)^2 in mpmath; 52 dBW, 17.5 dB/K, 2.3 dB other losses
    const fspl = 205.62708007517207;
    near(
      linkCarrierToNoiseDensityDbHz({ eirpDbw: 52, pathLossDb: fspl, otherLossesDb: 2.3, gOverTDbPerK: 17.5 }),
      90.1720870980456,
      DB_TOL,
    );
    near(linkCarrierToNoiseDensityDbHz({ eirpDbw: 52, pathLossDb: fspl, gOverTDbPerK: 17.5 }), 92.47208709804559, DB_TOL);
  });
});

describe('Link closeout: transparent transponder', () => {
  it('transparentTransponderCn0DbHz: uplink, IM and downlink reciprocal sum against mpmath; absent IM and Infinity terms', () => {
    near(transparentTransponderCn0DbHz({ uplinkCn0DbHz: 49.3, intermodCn0DbHz: 67.0, downlinkCn0DbHz: 54.5 }), 48.097625771293615, DB_TOL);
    near(transparentTransponderCn0DbHz({ uplinkCn0DbHz: 15, downlinkCn0DbHz: 20 }), 13.806689519339054, DB_TOL);
    near(transparentTransponderCn0DbHz({ uplinkCn0DbHz: 10, downlinkCn0DbHz: 10 }), 6.989700043360188, DB_TOL);
    near(transparentTransponderCn0DbHz({ uplinkCn0DbHz: 60, downlinkCn0DbHz: Number.POSITIVE_INFINITY }), 60, DB_TOL);
  });
});

describe('Link closeout: ITU Handbook MSS Table 12 return link', () => {
  // Printed values (dB-Hz): uplink C/N0 49.3, C/IM0 67.0, downlink C/N0 54.5, overall 48.1. All printed to 0.1 dB.
  // Tolerance, derived analytically:
  //  - Combination: the 3 inputs carry rounding e_i with |e_i| <= 0.05. The combination y(x) = -10 log10 sum 10^(-x_i/10)
  //    is increasing in every x_i and y(x + c) = y(x) + c for a common shift c, so y(p + e) lies between y(p - 0.05) and
  //    y(p + 0.05), that is within 0.05 of y(p) exactly (no linearisation). The printed output adds 0.05 of its own
  //    rounding: total bound 0.05 + 0.05 = 0.10 dB.
  //  - Hop: taking the printed inputs as the arithmetic's inputs, only the printed result's rounding (0.05) and the
  //    handbook's use of 10 log k = -228.6 versus -228.5992 (0.0008) remain: bound 0.051 dB.
  const COMBINE_BOUND = 0.1;
  const HOP_BOUND = 0.051;

  it('linkCarrierToNoiseDensityDbHz: uplink hop C/N0 = e.i.r.p. - L + G/T - 10 log k - M is 49.3 dB-Hz (printed)', () => {
    const up = linkCarrierToNoiseDensityDbHz({ eirpDbw: 30.0, pathLossDb: 190.3, otherLossesDb: 5.0, gOverTDbPerK: -14.0 });
    near(up, 49.3, HOP_BOUND);
  });

  it('linkCarrierToNoiseDensityDbHz: downlink hop is 54.5 dB-Hz (printed)', () => {
    const down = linkCarrierToNoiseDensityDbHz({ eirpDbw: -4.5, pathLossDb: 197.6, otherLossesDb: 1.0, gOverTDbPerK: 29.0 });
    near(down, 54.5, HOP_BOUND);
  });

  it('combineCarrierToNoiseDb: printed 49.3, 67.0 and 54.5 dB-Hz combine to the printed 48.1 dB-Hz within 0.1 dB', () => {
    near(combineCarrierToNoiseDb([49.3, 67.0, 54.5]), 48.1, COMBINE_BOUND);
  });

  it('transparentTransponderCn0DbHz: hops computed from the printed e.i.r.p., L, G/T and M give the printed 48.1 dB-Hz within 0.1 dB', () => {
    const up = linkCarrierToNoiseDensityDbHz({ eirpDbw: 30.0, pathLossDb: 190.3, otherLossesDb: 5.0, gOverTDbPerK: -14.0 });
    const down = linkCarrierToNoiseDensityDbHz({ eirpDbw: -4.5, pathLossDb: 197.6, otherLossesDb: 1.0, gOverTDbPerK: 29.0 });
    near(transparentTransponderCn0DbHz({ uplinkCn0DbHz: up, intermodCn0DbHz: 67.0, downlinkCn0DbHz: down }), 48.1, COMBINE_BOUND);
  });
});

describe('Link closeout: polarization loss with finite XPD, phase average', () => {
  // Mean over a uniform relative phase of |cos psi + sqrt(L) sin psi e^(j phi)|^2, loss = -10 log10 of the mean,
  // by mpmath quadrature (link-closeout.py). Columns: skew deg, XPD dB, expected dB, coherent best, coherent worst.
  const rows: [number, number, number, number, number][] = [
    [10, 20, 0.13162075662723427, -0.01885024068186454, 0.2874928494653864],
    [30, 25, 1.2448119113424312, 0.9718655295792425, 1.5360697630617417],
    [45, 20, 2.967086218813386, 2.182446253475311, 3.9254497678533147],
    [45, 30, 3.0059591818466256, 2.7398815144790487, 3.289408634280929],
    [60, 15, 5.626980977933289, 3.6883983581122073, 9.218566249434206],
    [80, 30, 15.069110690667296, 13.773802463530998, 16.92334784247026],
    [89, 30, 28.846285312242983, 26.183613924454818, 36.97532880456914],
    [90, 25, 25, 25, 25],
    [90, 40, 40, 40, 40],
    [20, 10, 0.48312854895970114, -0.405973125678602, 1.6023751718230954],
  ];

  it('linearPolarizationLossWithXpdDb: equals the phase-averaged coherent loss from mpmath quadrature at ten (skew, XPD) pairs', () => {
    for (const [psi, xpd, expected] of rows) near(linearPolarizationLossWithXpdDb({ skewDeg: psi, xpdDb: xpd }), expected, DB_TOL);
    expect(linearPolarizationLossWithXpdDb({ skewDeg: 0, xpdDb: 20 })).toBe(0);
  });

  it('linearPolarizationLossWithXpdDb: equals a phase-grid average of the complex field coupling computed in the test', () => {
    // Independent of the implementation: the mean of a degree-1 trigonometric polynomial is exact on a uniform grid.
    const n = 720;
    for (const [psi, xpd] of rows) {
      const s = 10 ** (-xpd / 20);
      const a = (psi * Math.PI) / 180;
      let sum = 0;
      for (let k = 0; k < n; k++) {
        const ph = (2 * Math.PI * (k + 0.5)) / n;
        const re = Math.cos(a) + s * Math.sin(a) * Math.cos(ph);
        const im = s * Math.sin(a) * Math.sin(ph);
        sum += re * re + im * im;
      }
      near(linearPolarizationLossWithXpdDb({ skewDeg: psi, xpdDb: xpd }), -10 * Math.log10(sum / n), 1e-9);
    }
  });

  it('linearPolarizationLossWithXpdDb: lies between the coherent best and worst case (mpmath) for every pair', () => {
    for (const [psi, xpd, , best, worst] of rows) {
      const v = linearPolarizationLossWithXpdDb({ skewDeg: psi, xpdDb: xpd });
      expect(v).toBeGreaterThanOrEqual(best - DB_TOL);
      expect(v).toBeLessThanOrEqual(worst + DB_TOL);
    }
  });
});
