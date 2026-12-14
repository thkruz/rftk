import { describe, expect, it } from 'vitest';
import { blockageEfficiency, f1245AveragePatternDbi, RftkDomainError, ruzeEfficiency, ruzeLossDb } from '../src';

// Independent values: validation/benchmarks/antenna-refs.py (mpmath, 40 digits). Double-precision allowance for a few
// operations is below 1e-14 relative; 1e-12 relative (Ruze, blockage) and 1e-10 dB (pattern) are used.
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('Ruze surface-error efficiency against GBT Memo 302 eq. (8), eta_a = 0.71 exp[-(4 pi sigma / lambda)^2]', () => {
  it('ruzeEfficiency equals the exponential factor of eq. (8) for the listed surface errors and frequencies', () => {
    expect(rel(ruzeEfficiency({ surfaceRmsM: 0.000235, frequencyHz: 86000000000 }), 0.487898871667756)).toBeLessThan(1e-12);
    expect(rel(ruzeEfficiency({ surfaceRmsM: 0.00023, frequencyHz: 86000000000 }), 0.5028648547171127)).toBeLessThan(1e-12);
    expect(rel(ruzeEfficiency({ surfaceRmsM: 0, frequencyHz: 86000000000 }), 1)).toBeLessThan(1e-12);
    expect(rel(ruzeEfficiency({ surfaceRmsM: 0.000235, frequencyHz: 43000000000 }), 0.8357616775847843)).toBeLessThan(1e-12);
    expect(rel(ruzeEfficiency({ surfaceRmsM: 0.000235, frequencyHz: 10000000000 }), 0.9903437448685072)).toBeLessThan(1e-12);
    expect(rel(ruzeEfficiency({ surfaceRmsM: 0.000235, frequencyHz: 115000000000 }), 0.2771364115913862)).toBeLessThan(1e-12);
  });
  it('ruzeLossDb equals -10 log10 of the eq. (8) exponential for the listed cases', () => {
    expect(rel(ruzeLossDb({ surfaceRmsM: 0.000235, frequencyHz: 86000000000 }), 3.116701862514024)).toBeLessThan(1e-12);
    expect(rel(ruzeLossDb({ surfaceRmsM: 0.00023, frequencyHz: 86000000000 }), 2.9854871621003514)).toBeLessThan(1e-12);
    expect(rel(ruzeLossDb({ surfaceRmsM: 0.000235, frequencyHz: 43000000000 }), 0.779175465628506)).toBeLessThan(1e-12);
    expect(rel(ruzeLossDb({ surfaceRmsM: 0.000235, frequencyHz: 10000000000 }), 0.042140371315765604)).toBeLessThan(1e-12);
    expect(rel(ruzeLossDb({ surfaceRmsM: 0.000235, frequencyHz: 115000000000 }), 5.573064106510001)).toBeLessThan(1e-12);
    expect(ruzeLossDb({ surfaceRmsM: 0, frequencyHz: 86e9 })).toBe(0);
  });
  it('GBT at 86 GHz: eta_0 times the Ruze factor for 235 um is 0.3464, inside the printed Table 2 value 0.347 +/- 0.032', () => {
    // Table 2 (GBT Memo 302): sigma = 235 um, aperture efficiency 0.347 +/- 0.032; eq. (8) with eta_0 = 0.71.
    const eta = 0.71 * ruzeEfficiency({ surfaceRmsM: 235e-6, frequencyHz: 86e9 });
    expect(rel(eta, 0.34640819888410673)).toBeLessThan(1e-12);
    expect(Math.abs(eta - 0.347)).toBeLessThan(0.032);
    expect(Math.abs(eta - 0.347) / 0.347).toBeLessThan(0.01);
  });
  it('GBT at 230 um (the optimal-surface value printed in the memo) gives 0.3570 at 86 GHz', () => {
    const eta = 0.71 * ruzeEfficiency({ surfaceRmsM: 230e-6, frequencyHz: 86e9 });
    expect(rel(eta, 0.3570340468491501)).toBeLessThan(1e-12);
  });
});

describe('blockage efficiency (1 - a)^2 against numerical integration of a uniform aperture field', () => {
  it('a central circular blockage of radius ratio b/a gives (1 - (b/a)^2)^2 as the integrated field (annulus) says', () => {
    expect(Math.abs(blockageEfficiency({ blockedAreaFraction: 0 }) - 1)).toBeLessThan(1e-12);
    expect(Math.abs(blockageEfficiency({ blockedAreaFraction: 0.01 }) - 0.9801)).toBeLessThan(1e-12);
    expect(Math.abs(blockageEfficiency({ blockedAreaFraction: 0.04 }) - 0.9216)).toBeLessThan(1e-12);
    expect(Math.abs(blockageEfficiency({ blockedAreaFraction: 0.1 }) - 0.81)).toBeLessThan(1e-12);
    expect(Math.abs(blockageEfficiency({ blockedAreaFraction: 0.25 }) - 0.5625)).toBeLessThan(1e-12);
  });
  it('an off-centre circular blockage of the same area gives the same efficiency (the on-axis field depends on area only)', () => {
    // blocker centre 0.5, radius 0.2 (unit aperture radius)
    expect(Math.abs(blockageEfficiency({ blockedAreaFraction: 0.04 }) - 0.9216)).toBeLessThan(1e-12);
    // blocker centre 0.6, radius 0.3 (unit aperture radius)
    expect(Math.abs(blockageEfficiency({ blockedAreaFraction: 0.09 }) - 0.8281)).toBeLessThan(1e-12);
  });
  it('the domain is a in [0, 1] and throws outside', () => {
    expect(() => blockageEfficiency({ blockedAreaFraction: -0.01 })).toThrow(RftkDomainError);
    expect(() => blockageEfficiency({ blockedAreaFraction: 1.01 })).toThrow(RftkDomainError);
  });
});

describe('ITU-R F.1245-3 average pattern, recommends 2.1 and 2.2', () => {
  it('matches the printed piecewise formulas in every region for D/lambda 50 to 2000, both frequency ranges', () => {
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 0 }) - 57.2)).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 0.1 }) - 54.95)).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 0.2 }) - 48.2)).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 0.3 }) - 39.15681882079494),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 0.5 }) - 36.52574989159953),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 2 }) - 21.47425010840047),
    ).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 10 }) - 4)).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 47.9 }) - -13.008387835364081),
    ).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 48 }) - -13)).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 100 }) - -13)).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 180 }) - -13)).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 1000, gmaxDbi: 67.7, offAxisDeg: 0.05 }) - 61.45)).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 1000, gmaxDbi: 67.7, offAxisDeg: 0.15 }) - 47)).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 1000, gmaxDbi: 67.7, offAxisDeg: 0.3 }) - 42.07196863200844),
    ).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 1000, gmaxDbi: 67.7, offAxisDeg: 1 }) - 29)).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 1000, gmaxDbi: 67.7, offAxisDeg: 30 }) - -7.928031367991561),
    ).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 50, gmaxDbi: 41.7, offAxisDeg: 0 }) - 41.7)).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 50, gmaxDbi: 41.7, offAxisDeg: 0.5 }) - 40.1375)).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 50, gmaxDbi: 41.7, offAxisDeg: 1.2 }) - 32.7)).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 50, gmaxDbi: 41.7, offAxisDeg: 2 }) - 22.979400086720375),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 50, gmaxDbi: 41.7, offAxisDeg: 20 }) - -2.0205999132796237),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 50, gmaxDbi: 41.7, offAxisDeg: 48 }) - -11.494850021680094),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 50, gmaxDbi: 41.7, offAxisDeg: 90 }) - -11.494850021680094),
    ).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 47.7, offAxisDeg: 0.5 }) - 41.45)).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 47.7, offAxisDeg: 0.9 }) - 30.143937264016877),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 47.7, offAxisDeg: 5 }) - 11.52574989159953),
    ).toBeLessThan(1e-10);
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 47.7, offAxisDeg: 60 }) - -13)).toBeLessThan(1e-10);
    expect(
      Math.abs(
        f1245AveragePatternDbi({ diameterOverWavelength: 2000, gmaxDbi: 73.7, offAxisDeg: 0.1, band: 'from70To86GHz' }) - 51.51544993495972,
      ),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(
        f1245AveragePatternDbi({ diameterOverWavelength: 2000, gmaxDbi: 73.7, offAxisDeg: 0.5, band: 'from70To86GHz' }) - 36.52574989159953,
      ),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(
        f1245AveragePatternDbi({ diameterOverWavelength: 2000, gmaxDbi: 73.7, offAxisDeg: 5, band: 'from70To86GHz' }) - 11.52574989159953,
      ),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(
        f1245AveragePatternDbi({ diameterOverWavelength: 2000, gmaxDbi: 73.7, offAxisDeg: 119.9, band: 'from70To86GHz' }) -
          -22.970479577471217,
      ),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 2000, gmaxDbi: 73.7, offAxisDeg: 120, band: 'from70To86GHz' }) - -23),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 2000, gmaxDbi: 73.7, offAxisDeg: 170, band: 'from70To86GHz' }) - -23),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: 80, gmaxDbi: 45.7, offAxisDeg: 0.5, band: 'from70To86GHz' }) - 41.7),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(
        f1245AveragePatternDbi({ diameterOverWavelength: 80, gmaxDbi: 45.7, offAxisDeg: 1.5, band: 'from70To86GHz' }) - 25.08226858864825,
      ),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(
        f1245AveragePatternDbi({ diameterOverWavelength: 80, gmaxDbi: 45.7, offAxisDeg: 10, band: 'from70To86GHz' }) - 4.484550065040282,
      ),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(
        f1245AveragePatternDbi({ diameterOverWavelength: 80, gmaxDbi: 45.7, offAxisDeg: 119, band: 'from70To86GHz' }) - -22.404123969772986,
      ),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(
        f1245AveragePatternDbi({ diameterOverWavelength: 80, gmaxDbi: 45.7, offAxisDeg: 120, band: 'from70To86GHz' }) - -22.51544993495972,
      ),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(
        f1245AveragePatternDbi({ diameterOverWavelength: 80, gmaxDbi: 45.7, offAxisDeg: 150, band: 'from70To86GHz' }) - -22.51544993495972,
      ),
    ).toBeLessThan(1e-10);
  });
  it('Note 2: Gmax defaults to 20 log10(D/lambda) + 7.7', () => {
    const dl = 300;
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: dl, offAxisDeg: 0 }) - (20 * Math.log10(dl) + 7.7))).toBeLessThan(
      1e-12,
    );
  });
  it('Note 7: the main-lobe -3 dB angle is about 35 lambda / D (printed approximation, exact value 34.64 lambda / D)', () => {
    const dl = 300;
    const exact = 34.64101615137755 / dl;
    expect(Math.abs(f1245AveragePatternDbi({ diameterOverWavelength: dl, gmaxDbi: 57.2, offAxisDeg: exact }) - (57.2 - 3))).toBeLessThan(
      1e-9,
    );
    expect(Math.abs(exact - 35 / dl) / (35 / dl)).toBeLessThan(0.011);
  });
  it('takes the region boundaries as the printed inequalities (phi_m, 48 degrees)', () => {
    const p = { diameterOverWavelength: 300, gmaxDbi: 57.2 };
    const g1 = 2 + 15 * Math.log10(300);
    const phiM = (20 / 300) * Math.sqrt(57.2 - g1);
    expect(f1245AveragePatternDbi({ ...p, offAxisDeg: phiM })).toBeCloseTo(g1, 10);
    expect(f1245AveragePatternDbi({ ...p, offAxisDeg: 48 })).toBe(-13);
    expect(f1245AveragePatternDbi({ ...p, offAxisDeg: 47.999999 })).toBeCloseTo(29 - 25 * Math.log10(47.999999), 10);
  });
  it('rejects non-positive D/lambda, angles outside 0 to 180 degrees and Gmax below G1', () => {
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: 0, offAxisDeg: 1 })).toThrow(RftkDomainError);
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: 100, offAxisDeg: -1 })).toThrow(RftkDomainError);
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: 100, offAxisDeg: 181 })).toThrow(RftkDomainError);
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 20, offAxisDeg: 1 })).toThrow(RftkDomainError);
  });
});

describe('ITU-R F.1245-3 boresight: phi = 0 is the main-lobe formula, G(0) = Gmax, also when Gmax = G1 (phi_m = 0)', () => {
  // Expected values from the Recommendation's definition: the main-lobe term Gmax - 2.5e-3 (D phi / lambda)^2 at phi = 0,
  // Gmax = 2 + 15 log10(D/lambda) for the Gmax = G1 cases. Not computed with rftk.
  const g1 = (dl: number) => 2 + 15 * Math.log10(dl);
  it('D/lambda = 100, Gmax = 32 dBi (= G1), phi = 0 gives 32 dBi, both frequency ranges', () => {
    expect(f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 32, offAxisDeg: 0 })).toBe(32);
    expect(f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 32, offAxisDeg: 0, band: 'from70To86GHz' })).toBe(32);
  });
  it('D/lambda <= 100 with Gmax = G1 returns Gmax at phi = 0 (D/lambda = 50, 10, 1)', () => {
    for (const dl of [50, 10, 1]) {
      expect(f1245AveragePatternDbi({ diameterOverWavelength: dl, gmaxDbi: g1(dl), offAxisDeg: 0 })).toBeCloseTo(g1(dl), 12);
    }
  });
  it('D/lambda > 100 with Gmax = G1 returns Gmax at phi = 0 (D/lambda = 300, 1000)', () => {
    for (const dl of [300, 1000]) {
      expect(f1245AveragePatternDbi({ diameterOverWavelength: dl, gmaxDbi: g1(dl), offAxisDeg: 0 })).toBeCloseTo(g1(dl), 12);
    }
  });
  it('phi = 0 returns Gmax for Gmax above G1 in both D/lambda classes and the default Gmax', () => {
    expect(f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 47.7, offAxisDeg: 0 })).toBe(47.7);
    expect(f1245AveragePatternDbi({ diameterOverWavelength: 300, gmaxDbi: 57.2, offAxisDeg: 0 })).toBe(57.2);
    expect(f1245AveragePatternDbi({ diameterOverWavelength: 100, offAxisDeg: 0 })).toBeCloseTo(47.7, 12);
  });
  it('still validates inputs at phi = 0 (non-finite or non-positive D/lambda, non-finite Gmax, Gmax below G1, NaN angle)', () => {
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: 0, gmaxDbi: 32, offAxisDeg: 0 })).toThrow(RftkDomainError);
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: Infinity, gmaxDbi: 32, offAxisDeg: 0 })).toThrow(RftkDomainError);
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: NaN, offAxisDeg: 0 })).toThrow(RftkDomainError);
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 31.9, offAxisDeg: 0 })).toThrow(RftkDomainError);
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 32, offAxisDeg: NaN })).toThrow(RftkDomainError);
  });
});
