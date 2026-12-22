import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch D: satellite antenna reference patterns, dipole, uniform linear array, general polarization efficiency,
 * coherent cross-polar loss, scan loss and coaxial line attenuation. Expected values come from
 * validation/reference/antenna-matrix-d.py (mpmath, scipy and numpy, written from the printed text of each source) and from
 * values printed in the sources. Nothing is taken from rftk.
 */
interface Ref {
  s672: { gm: number; psib: number; ln: -20 | -25; a: number; psi: number; g: number }[];
  s1528: { gm: number; psib: number; ln: -15 | -20 | -25 | -30; z: number; psi: number; g: number }[];
  s1528mask: { orbit: 'MEO' | 'LEO'; gm: number; lf: number; psib: number; psi: number; g: number }[];
  taylor: { slr: number; l: number; a: number; sigma: number; mu: number[]; values: { u: number; dbRelative: number }[] }[];
  s1428: { dl: number; psi: number; g: number }[];
  dipole: { L: number; theta: number; f: number }[];
  ula: { n: number; d: number; delta: number; theta: number; p: number }[];
  lobes: { n: number; d: number; delta: number; lobes: number[] }[];
  grating: { scan: number; limit: number; below: number; above: number }[];
  pol: { r1: number; t1: number; h1: 'left' | 'right'; r2: number; t2: number; h2: 'left' | 'right'; rho: number }[];
  polSpecial: { r1: number | null; t1: number; h1: 'left' | 'right'; r2: number | null; t2: number; h2: 'left' | 'right'; rho: number }[];
  xpd: { psi: number; xpd: number; phi: number; loss: number | null }[];
  scan: { theta: number; n: number; loss: number }[];
  coax: { f: number; d: number; D: number; er: number; tand: number; sigma: number; alpha: number; z0: number; ac: number; ad: number }[];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/antenna-matrix-d-reference.json', import.meta.url), 'utf8')) as Ref;

const rel = (a: number, b: number): number => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

describe('antenna matrix batch D', () => {
  it('s672SingleFeedPatternDbi reproduces equations (1), (2b), (3), (4a) and (4b) of S.672-4 recommends 1 in mpmath', () => {
    for (const c of ref.s672) {
      const g = rf.s672SingleFeedPatternDbi({
        gmDbi: c.gm,
        halfBeamwidthDeg: c.psib,
        nearSidelobeLevelDb: c.ln,
        offAxisDeg: c.psi,
        edgeFactorA: c.a,
      });
      expect(Math.abs(g - c.g), `${JSON.stringify(c)} got ${g}`).toBeLessThan(1e-9);
    }
  });

  it('s672SingleFeedPatternDbi defaults to the printed Table 1 edge factor a = 2.58', () => {
    const a = rf.s672SingleFeedPatternDbi({ gmDbi: 35, halfBeamwidthDeg: 1.6, nearSidelobeLevelDb: -20, offAxisDeg: 3 });
    const b = rf.s672SingleFeedPatternDbi({ gmDbi: 35, halfBeamwidthDeg: 1.6, nearSidelobeLevelDb: -20, offAxisDeg: 3, edgeFactorA: 2.58 });
    expect(a).toBe(b);
  });

  it('s672SingleFeedPatternDbi matches the S.1528-1 Annex 1 worked example for S.672 (Y = 4.62 deg, 35.1 - 25 log psi to Z = 25.4 deg)', () => {
    const p = { gmDbi: 35, halfBeamwidthDeg: 1.6, nearSidelobeLevelDb: -25 as const, edgeFactorA: 2.887 };
    expect(Math.abs(rf.s672SingleFeedPatternDbi({ ...p, offAxisDeg: 4.62 }) - 10)).toBeLessThan(0.02);
    expect(Math.abs(rf.s672SingleFeedPatternDbi({ ...p, offAxisDeg: 10.1 }) - 10)).toBeLessThan(0.01);
    expect(Math.abs(rf.s672SingleFeedPatternDbi({ ...p, offAxisDeg: 20 }) - (35.1 - 25 * Math.log10(20)))).toBeLessThan(0.05);
    expect(rf.s672SingleFeedPatternDbi({ ...p, offAxisDeg: 25.6 })).toBe(0);
  });

  it('s1528ReferencePatternDbi reproduces the S.1528-1 recommends 1.2 pattern with Table 1 in mpmath', () => {
    for (const c of ref.s1528) {
      const g = rf.s1528ReferencePatternDbi({
        gmDbi: c.gm,
        halfBeamwidthDeg: c.psib,
        nearSidelobeLevelDb: c.ln,
        axisRatio: c.z,
        offAxisDeg: c.psi,
      });
      expect(Math.abs(g - c.g), `${JSON.stringify(c)} got ${g}`).toBeLessThan(1e-9);
    }
  });

  it('s1528MaskPatternDbi reproduces the S.1528-1 recommends 1.3 non-GSO mask in mpmath', () => {
    for (const c of ref.s1528mask) {
      const g = rf.s1528MaskPatternDbi({ gmDbi: c.gm, halfBeamwidthDeg: c.psib, orbit: c.orbit, farSidelobeDbi: c.lf, offAxisDeg: c.psi });
      expect(Math.abs(g - c.g), `${JSON.stringify(c)} got ${g}`).toBeLessThan(1e-9);
    }
  });

  it('s1528MaskPatternDbi matches the S.1528-1 Annex 1 LEO example (35.0 dBi, Y = 2.4 deg, 37.76 - 25 log psi)', () => {
    const p = { gmDbi: 35, halfBeamwidthDeg: 1.6, orbit: 'LEO' as const, farSidelobeDbi: 5 };
    expect(rf.s1528MaskPatternDbi({ ...p, offAxisDeg: 2.4 })).toBeCloseTo(35 - 3 * 2.25, 12);
    // printed middle-region form, 37.76 - 25 log10(psi), with 3 significant decimals
    expect(Math.abs(rf.s1528MaskPatternDbi({ ...p, offAxisDeg: 10 }) - (37.76 - 25))).toBeLessThan(0.01);
    expect(rf.s1528MaskPatternDbi({ ...p, offAxisDeg: 30 })).toBe(5);
  });

  it('s1528MaskPatternDbi matches the S.1528-1 Annex 1 MEO example (Y = 3.2 deg, Z about 20.2 deg)', () => {
    const p = { gmDbi: 35, halfBeamwidthDeg: 1.6, orbit: 'MEO' as const, farSidelobeDbi: 3 };
    expect(rf.s1528MaskPatternDbi({ ...p, offAxisDeg: 3.2 })).toBeCloseTo(35 - 3 * 4, 12);
    expect(rf.s1528MaskPatternDbi({ ...p, offAxisDeg: 20.0 })).toBeGreaterThan(3);
    expect(rf.s1528MaskPatternDbi({ ...p, offAxisDeg: 20.3 })).toBe(3);
  });

  it('s1528TaylorCoefficients reproduces the printed A = 0.95277 and sigma = 1.1692 for SLR 20 dB and 4 sidelobes', () => {
    const c = rf.s1528TaylorCoefficients({ sideLobeRatioDb: 20, sideLobeCount: 4 });
    expect(Math.abs(c.a - 0.95277)).toBeLessThan(5e-6);
    expect(Math.abs(c.sigma - 1.1692)).toBeLessThan(5e-5);
  });

  it('s1528TaylorCoefficients agrees with scipy Bessel zeros and arccosh for four SLR and count pairs', () => {
    for (const t of ref.taylor) {
      const c = rf.s1528TaylorCoefficients({ sideLobeRatioDb: t.slr, sideLobeCount: t.l });
      expect(rel(c.a, t.a)).toBeLessThan(1e-12);
      expect(rel(c.sigma, t.sigma)).toBeLessThan(1e-10);
    }
  });

  it('s1528TaylorPatternDb reproduces the Taylor illumination pattern evaluated with scipy.special.jv', () => {
    for (const t of ref.taylor) {
      for (const v of t.values) {
        const g = rf.s1528TaylorPatternDb({ gmaxDb: 0, sideLobeRatioDb: t.slr, sideLobeCount: t.l, u: v.u });
        expect(Math.abs(g - v.dbRelative), `slr ${t.slr} l ${t.l} u ${v.u} got ${g}`).toBeLessThan(1e-6);
      }
    }
  });

  it('s1528TaylorPatternDb returns Gmax at u = 0 and adds Gmax to the relative level', () => {
    expect(rf.s1528TaylorPatternDb({ gmaxDb: 40, sideLobeRatioDb: 20, sideLobeCount: 4, u: 0 })).toBe(40);
    expect(Math.abs(rf.s1528TaylorPatternDb({ gmaxDb: 40, sideLobeRatioDb: 20, sideLobeCount: 4, u: 1e-6 }) - 40)).toBeLessThan(1e-9);
  });

  it('s1528TaylorArgument equals (pi / lambda) hypot(Lr sin theta cos phi, Lt sin theta sin phi)', () => {
    const lam = 0.025;
    const u = rf.s1528TaylorArgument({ radialSizeM: 0.6, transverseSizeM: 0.3, wavelengthM: lam, thetaDeg: 2, phiDeg: 30 });
    const th = (2 * Math.PI) / 180;
    const ph = (30 * Math.PI) / 180;
    const x = 0.6 * Math.sin(th) * Math.cos(ph);
    const y = 0.3 * Math.sin(th) * Math.sin(ph);
    expect(rel(u, (Math.PI / lam) * Math.sqrt(x * x + y * y))).toBeLessThan(1e-14);
  });

  it('s1428PatternDbi reproduces the S.1428-1 recommends 1 piecewise pattern in mpmath', () => {
    for (const c of ref.s1428) {
      const g = rf.s1428PatternDbi({ diameterOverWavelength: c.dl, offAxisDeg: c.psi });
      expect(Math.abs(g - c.g), `${JSON.stringify(c)} got ${g}`).toBeLessThan(1e-9);
    }
  });

  it('dipoleFieldPattern equals the radiation integral of the sinusoidal current distribution (scipy.integrate.quad)', () => {
    for (const c of ref.dipole) {
      const f = rf.dipoleFieldPattern({ lengthWavelengths: c.L, thetaDeg: c.theta });
      expect(Math.abs(f - c.f), `L ${c.L} theta ${c.theta}`).toBeLessThan(1e-9);
    }
  });

  it('dipoleFieldPattern gives a null on the axis and 1 at broadside for the half-wave dipole (Staelin 11.2.8)', () => {
    expect(rf.dipoleFieldPattern({ lengthWavelengths: 0.5, thetaDeg: 0 })).toBe(0);
    expect(rf.dipoleFieldPattern({ lengthWavelengths: 0.5, thetaDeg: 180 })).toBe(0);
    expect(rf.dipoleFieldPattern({ lengthWavelengths: 0.5, thetaDeg: 90 })).toBeCloseTo(1, 14);
    expect(rf.dipoleFieldPattern({ lengthWavelengths: 0.5, thetaDeg: 30 })).toBeCloseTo(
      Math.cos((Math.PI / 2) * Math.cos((30 * Math.PI) / 180)) / 0.5,
      14,
    );
  });

  it('uniformLinearArrayPowerPattern equals the brute-force phasor sum of N elements', () => {
    for (const c of ref.ula) {
      const p = rf.uniformLinearArrayPowerPattern({ elementCount: c.n, spacingWavelengths: c.d, phaseStepRad: c.delta, thetaDeg: c.theta });
      expect(Math.abs(p - c.p), `${JSON.stringify(c)} got ${p}`).toBeLessThan(1e-10);
    }
  });

  it('uniformLinearArrayLobeAnglesDeg finds the full-strength lobes of a brute-force scan, including Staelin Example 10.4D', () => {
    for (const c of ref.lobes) {
      const got = rf.uniformLinearArrayLobeAnglesDeg({ spacingWavelengths: c.d, phaseStepRad: c.delta });
      expect(got.length).toBe(c.lobes.length);
      for (const [i, g] of got.entries()) expect(Math.abs(g - (c.lobes[i] as number))).toBeLessThan(2e-3);
    }
    const ex = rf.uniformLinearArrayLobeAnglesDeg({ spacingWavelengths: 2, phaseStepRad: 0 });
    expect(ex.map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 60, 90, 120, 180]);
  });

  it('uniformLinearArrayPowerPattern puts the first null of Staelin Example 10.4D near 1 / N rad from the main lobe', () => {
    const n = 100;
    const nullDeg = 90 - (Math.asin(1 / (n * 2)) * 180) / Math.PI;
    expect(rf.uniformLinearArrayPowerPattern({ elementCount: n, spacingWavelengths: 2, phaseStepRad: 0, thetaDeg: nullDeg })).toBeLessThan(
      1e-20,
    );
    expect(Math.abs(90 - nullDeg - (0.5 * (180 / Math.PI) * (1 / n)) / 1)).toBeLessThan(0.01);
  });

  it('uniformLinearArraySteeringPhaseRad puts the main lobe at the commanded scan angle', () => {
    for (const scan of [0, 10, 25, 40, -33]) {
      const d = 0.5;
      const delta = rf.uniformLinearArraySteeringPhaseRad({ spacingWavelengths: d, scanFromBroadsideDeg: scan });
      const lobes = rf.uniformLinearArrayLobeAnglesDeg({ spacingWavelengths: d, phaseStepRad: delta });
      expect(lobes.length).toBe(1);
      expect(Math.abs((lobes[0] as number) - (90 - scan))).toBeLessThan(1e-9);
    }
  });

  it('gratingLobeFreeSpacingLimitWavelengths matches the spacing at which a second lobe appears in a brute-force scan', () => {
    for (const c of ref.grating) {
      expect(Math.abs(rf.gratingLobeFreeSpacingLimitWavelengths(c.scan) - c.limit)).toBeLessThan(1e-14);
      const delta = (d: number): number => rf.uniformLinearArraySteeringPhaseRad({ spacingWavelengths: d, scanFromBroadsideDeg: c.scan });
      expect(rf.uniformLinearArrayLobeAnglesDeg({ spacingWavelengths: 0.995 * c.limit, phaseStepRad: delta(0.995 * c.limit) }).length).toBe(
        c.below,
      );
      expect(rf.uniformLinearArrayLobeAnglesDeg({ spacingWavelengths: 1.005 * c.limit, phaseStepRad: delta(1.005 * c.limit) }).length).toBe(
        c.above,
      );
    }
  });

  it('polarizationEfficiency equals the Jones-vector overlap |e1^H e2|^2 for random ellipse pairs', () => {
    for (const c of ref.pol) {
      const rho = rf.polarizationEfficiency({
        wave: { axialRatio: c.r1, tiltDeg: c.t1, hand: c.h1 },
        antenna: { axialRatio: c.r2, tiltDeg: c.t2, hand: c.h2 },
      });
      expect(Math.abs(rho - c.rho), JSON.stringify(c)).toBeLessThan(1e-12);
    }
  });

  it('polarizationEfficiency handles linear, circular and orthogonal special cases', () => {
    for (const c of ref.polSpecial) {
      const rho = rf.polarizationEfficiency({
        wave: { axialRatio: c.r1 ?? Number.POSITIVE_INFINITY, tiltDeg: c.t1, hand: c.h1 },
        antenna: { axialRatio: c.r2 ?? Number.POSITIVE_INFINITY, tiltDeg: c.t2, hand: c.h2 },
      });
      expect(Math.abs(rho - c.rho), JSON.stringify(c)).toBeLessThan(1e-12);
    }
  });

  it('polarizationEfficiency reproduces cos^2 of the skew for two linear antennas and 1/2 between linear and circular', () => {
    const lin = (t: number) => ({ axialRatio: Number.POSITIVE_INFINITY, tiltDeg: t, hand: 'left' as const });
    expect(rf.polarizationEfficiency({ wave: lin(0), antenna: lin(30) })).toBeCloseTo(Math.cos((30 * Math.PI) / 180) ** 2, 14);
    expect(rf.polarizationEfficiency({ wave: lin(0), antenna: { axialRatio: 1, tiltDeg: 0, hand: 'right' } })).toBeCloseTo(0.5, 14);
  });

  it('polarizationLossDb is minus ten log10 of the efficiency', () => {
    const wave = { axialRatio: 2, tiltDeg: 20, hand: 'left' as const };
    const antenna = { axialRatio: 1.5, tiltDeg: -40, hand: 'right' as const };
    const rho = rf.polarizationEfficiency({ wave, antenna });
    expect(rel(rf.polarizationLossDb({ wave, antenna }), -10 * Math.log10(rho))).toBeLessThan(1e-12);
  });

  it('linearPolarizationCoherentXpdLossDb equals -10 log10 |cos psi + sqrt(L) sin psi e^(j phi)|^2', () => {
    for (const c of ref.xpd) {
      if (c.loss === null) continue;
      const v = rf.linearPolarizationCoherentXpdLossDb({ skewDeg: c.psi, xpdDb: c.xpd, crossPhaseDeg: c.phi });
      expect(Math.abs(v - c.loss), JSON.stringify(c)).toBeLessThan(1e-9);
    }
  });

  it('linearPolarizationXpdLossBoundsDb brackets every coherent phase and its endpoints are phase 0 and 180 degrees', () => {
    for (const psi of [10, 30, 45, 60, 80]) {
      for (const xpd of [10, 25, 40]) {
        const b = rf.linearPolarizationXpdLossBoundsDb({ skewDeg: psi, xpdDb: xpd });
        const l0 = rf.linearPolarizationCoherentXpdLossDb({ skewDeg: psi, xpdDb: xpd, crossPhaseDeg: 0 });
        const l180 = rf.linearPolarizationCoherentXpdLossDb({ skewDeg: psi, xpdDb: xpd, crossPhaseDeg: 180 });
        expect(Math.abs(b.bestDb - l0)).toBeLessThan(1e-12);
        expect(Math.abs(b.worstDb - l180)).toBeLessThan(1e-12);
        for (let phi = 0; phi <= 360; phi += 15) {
          const l = rf.linearPolarizationCoherentXpdLossDb({ skewDeg: psi, xpdDb: xpd, crossPhaseDeg: phi });
          expect(l).toBeGreaterThanOrEqual(b.bestDb - 1e-12);
          expect(l).toBeLessThanOrEqual(b.worstDb + 1e-12);
        }
      }
    }
  });

  it('phasedArrayScanLossDb equals -10 n log10(cos theta) in mpmath for several exponents', () => {
    for (const c of ref.scan) {
      const v = rf.phasedArrayScanLossDb({ scanAngleDeg: c.theta, exponent: c.n });
      expect(rel(v, c.loss) < 1e-12 || Math.abs(v - c.loss) < 1e-14, JSON.stringify(c)).toBe(true);
    }
  });

  it('phasedArrayScanLossDb gives 3.01 dB at 60 degrees for the cosine projected-aperture law', () => {
    expect(rf.phasedArrayScanLossDb({ scanAngleDeg: 60, exponent: 1 })).toBeCloseTo(3.0103, 4);
    expect(rf.phasedArrayScanLossDb({ scanAngleDeg: 90, exponent: 1 })).toBe(Number.POSITIVE_INFINITY);
  });

  it('coaxialLineAttenuation reproduces the RLGC complex-square-root attenuation of mpmath at 40 digits', () => {
    for (const c of ref.coax) {
      const r = rf.coaxialLineAttenuation({
        frequencyHz: c.f,
        innerDiameterM: c.d,
        outerDiameterM: c.D,
        relativePermittivity: c.er,
        lossTangent: c.tand,
        conductivitySPerM: c.sigma,
      });
      expect(rel(r.attenuationNpPerM, c.alpha), JSON.stringify(c)).toBeLessThan(1e-9);
      expect(rel(r.characteristicImpedanceOhm, c.z0)).toBeLessThan(1e-12);
      expect(rel(r.conductorNpPerM, c.ac)).toBeLessThan(1e-12);
      if (c.ad > 0) expect(rel(r.dielectricNpPerM, c.ad)).toBeLessThan(1e-12);
      expect(rel(r.attenuationDbPerM, c.alpha * (20 / Math.LN10))).toBeLessThan(1e-9);
    }
  });

  it('coaxialLineAttenuation gives the 50 ohm of an air line with D / d = 2.30 and a conductor loss that grows as sqrt(f)', () => {
    const base = {
      innerDiameterM: 1e-3,
      outerDiameterM: 1e-3 * Math.LN10,
      relativePermittivity: 1,
      lossTangent: 0,
      conductivitySPerM: 5.8e7,
    };
    const lo = rf.coaxialLineAttenuation({ ...base, frequencyHz: 1e8 });
    const hi = rf.coaxialLineAttenuation({ ...base, frequencyHz: 4e8 });
    expect(Math.abs(lo.characteristicImpedanceOhm - 138.0 * Math.log10(Math.LN10))).toBeLessThan(0.5);
    expect(rel(hi.conductorNpPerM / lo.conductorNpPerM, 2)).toBeLessThan(1e-12);
    expect(lo.dielectricNpPerM).toBe(0);
  });

  it('scaleLineLossDb reproduces the mpmath conductor and dielectric attenuation of one coax at 1 GHz and 10 GHz from its 100 MHz values', () => {
    const dbPerNp = 20 / Math.LN10;
    const c0 = ref.coax[0] as Ref['coax'][number];
    for (const k of [1, 2]) {
      const c = ref.coax[k] as Ref['coax'][number];
      const v = rf.scaleLineLossDb({
        frequencyHz: c.f,
        referenceFrequencyHz: c0.f,
        referenceConductorLossDb: c0.ac * dbPerNp,
        referenceDielectricLossDb: c0.ad * dbPerNp,
      });
      expect(rel(v, (c.ac + c.ad) * dbPerNp)).toBeLessThan(1e-12);
    }
  });

  it('scaleLineLossDb scales the conductor term with sqrt(f) and the dielectric term with f', () => {
    const v = rf.scaleLineLossDb({
      frequencyHz: 400e6,
      referenceFrequencyHz: 100e6,
      referenceConductorLossDb: 1.5,
      referenceDielectricLossDb: 0.25,
    });
    expect(rel(v, 1.5 * 2 + 0.25 * 4)).toBeLessThan(1e-14);
  });

  it('the new antenna functions reject out-of-domain inputs instead of clamping', () => {
    expect(() => rf.s672SingleFeedPatternDbi({ gmDbi: 35, halfBeamwidthDeg: 0, nearSidelobeLevelDb: -20, offAxisDeg: 1 })).toThrow();
    expect(() => rf.s1428PatternDbi({ diameterOverWavelength: 10, offAxisDeg: 1 })).toThrow();
    expect(() => rf.uniformLinearArrayPowerPattern({ elementCount: 0, spacingWavelengths: 0.5, phaseStepRad: 0, thetaDeg: 90 })).toThrow();
    expect(() => rf.phasedArrayScanLossDb({ scanAngleDeg: 91, exponent: 1 })).toThrow();
    expect(() =>
      rf.coaxialLineAttenuation({
        frequencyHz: 1e9,
        innerDiameterM: 3e-3,
        outerDiameterM: 1e-3,
        relativePermittivity: 1,
        lossTangent: 0,
        conductivitySPerM: 5.8e7,
      }),
    ).toThrow();
    expect(() =>
      rf.polarizationEfficiency({
        wave: { axialRatio: 0.5, tiltDeg: 0, hand: 'left' },
        antenna: { axialRatio: 1, tiltDeg: 0, hand: 'left' },
      }),
    ).toThrow();
  });
});
