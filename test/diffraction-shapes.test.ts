import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cascadedCylinderCorrectionFactor,
  cascadedCylinderDiffractionLoss,
  cylinderParameters,
  doubleKnifeEdgeDominantLoss,
  doubleKnifeEdgeSimilarLoss,
  knifeEdgeLossDb,
  knifeEdgeNu,
  obstacleRadiusOfCurvature,
  RftkDomainError,
  roundedObstacleDiffractionLoss,
  slantPathDiffractionLoss,
  slantPathEffectivePlaneEarthLossApproxDb,
  slantPathEffectivePlaneEarthLossDb,
  subPathDiffractionLoss,
} from '../src/index';

type Pt = [number, number];
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p526-shapes-reference.json', import.meta.url), 'utf8')) as {
  rounded: { h: number; d1: number; d2: number; lam: number; R: number; nu: number; J: number; T: number; loss: number }[];
  similar: {
    a: number;
    b: number;
    c: number;
    h1: number;
    h2: number;
    lam: number;
    h1p: number;
    h2p: number;
    L1: number;
    L2: number;
    Lc: number;
    loss: number;
  }[];
  dominant: {
    a: number;
    b: number;
    c: number;
    h1: number;
    h2: number;
    lam: number;
    main: 1 | 2;
    L1: number;
    L2: number;
    Tc: number;
    loss: number;
  }[];
  radius: { x: number[]; y: number[]; r: number };
  cyl: {
    corr: { cyl: [number, number][]; cn: number }[];
    params: {
      w: Pt;
      x: Pt;
      y: Pt;
      z: Pt;
      p: Pt;
      q: Pt;
      single: boolean;
      ae: number;
      lam: number;
      theta: number;
      dwv: number;
      hv: number;
      s1: number;
      s2: number;
      h: number;
      R: number;
    }[];
    sub: { profile: Pt[]; p: number; q: number; ae: number; lam: number; loss: number }[];
    total: { cyl: [number, number][]; lp: number[]; wx: number; yz: number[]; total: number };
  };
  slant: {
    h: number;
    d1: number;
    d2: number | null;
    a1: number;
    a2: number;
    d: number;
    lam: number;
    nu: number;
    Le: number;
    kb: number;
    loss: number;
  }[];
  le68: { a1: number; h: number; lam: number; Le: number }[];
};
const pt = (p: Pt) => ({ d: p[0], h: p[1] });

describe('ITU-R P.526-16 rounded obstacle (section 4.2)', () => {
  it('equations 32 to 36 match the independent evaluation of the printed formulas', () => {
    for (const r of ref.rounded) {
      const o = roundedObstacleDiffractionLoss({ height: r.h, distance1: r.d1, distance2: r.d2, wavelength: r.lam, radius: r.R });
      expect(o.nu).toBeCloseTo(r.nu, 9);
      expect(Math.abs(o.curvatureDb - r.T)).toBeLessThan(1e-9);
      expect(Math.abs(o.lossDb - r.loss)).toBeLessThan(1e-9);
    }
  });
  it('a zero radius gives the knife-edge loss', () => {
    const nu = knifeEdgeNu({ heightM: 12, distance1M: 3000, distance2M: 5000, wavelengthM: 0.2 });
    expect(roundedObstacleDiffractionLoss({ height: 12, distance1: 3000, distance2: 5000, wavelength: 0.2, radius: 0 }).lossDb).toBe(
      knifeEdgeLossDb(nu),
    );
  });
  it('equation 38 median radius matches the independent mean of x^2 / 2y', () => {
    expect(Math.abs(obstacleRadiusOfCurvature(ref.radius.x, ref.radius.y) - ref.radius.r)).toBeLessThan(1e-12);
  });
  it('rejects a negative radius and non-positive drops', () => {
    expect(() => roundedObstacleDiffractionLoss({ height: 1, distance1: 1, distance2: 1, wavelength: 1, radius: -1 })).toThrow(
      RftkDomainError,
    );
    expect(() => obstacleRadiusOfCurvature([1], [0])).toThrow(RftkDomainError);
  });
});

describe('ITU-R P.526-16 double isolated edges (section 4.3)', () => {
  it('equations 39 and 40 match the independent evaluation', () => {
    for (const r of ref.similar) {
      const o = doubleKnifeEdgeSimilarLoss({ a: r.a, b: r.b, c: r.c, h1: r.h1, h2: r.h2, wavelength: r.lam });
      expect(Math.abs(o.h1Prime - r.h1p)).toBeLessThan(1e-9);
      expect(Math.abs(o.lcDb - r.Lc)).toBeLessThan(1e-12);
      expect(Math.abs(o.lossDb - r.loss)).toBeLessThan(1e-9);
    }
  });
  it('equations 41 to 43 match the independent evaluation, including the mirrored main edge', () => {
    for (const r of ref.dominant) {
      const o = doubleKnifeEdgeDominantLoss({ a: r.a, b: r.b, c: r.c, h1: r.h1, h2: r.h2, wavelength: r.lam });
      expect(o.mainEdge).toBe(r.main);
      expect(Math.abs(o.tcDb - r.Tc)).toBeLessThan(1e-9);
      expect(Math.abs(o.lossDb - r.loss)).toBeLessThan(1e-9);
    }
    expect(ref.dominant.some((r) => r.main === 2) && ref.dominant.some((r) => r.main === 1)).toBe(true);
  });
  it('rejects non-positive spacing and non-positive edge heights', () => {
    expect(() => doubleKnifeEdgeSimilarLoss({ a: 0, b: 1, c: 1, h1: 1, h2: 1, wavelength: 1 })).toThrow(RftkDomainError);
    expect(() => doubleKnifeEdgeDominantLoss({ a: 1, b: 1, c: 1, h1: -1, h2: 1, wavelength: 1 })).toThrow(RftkDomainError);
  });
});

describe('ITU-R P.526-16 cascaded cylinders (section 4.4, Attachments 1 and 2)', () => {
  it('equations 46 to 48 match the independent evaluation and a single cylinder gives 1', () => {
    for (const r of ref.cyl.corr) {
      expect(Math.abs(cascadedCylinderCorrectionFactor(r.cyl.map(([s1, s2]) => ({ s1, s2 }))) - r.cn)).toBeLessThan(1e-12);
    }
    expect(cascadedCylinderCorrectionFactor([{ s1: 7, s2: 9 }])).toBeCloseTo(1, 14);
  });
  it('two cylinders over consecutive spans 2, 3 and 5 give sqrt(3 (2+3+5) / ((2+3)(3+5))) = sqrt(0.75), in either direction (owner-approved reading of equation 47)', () => {
    const expected = Math.sqrt(0.75);
    expect(
      cascadedCylinderCorrectionFactor([
        { s1: 2, s2: 3 },
        { s1: 3, s2: 5 },
      ]),
    ).toBeCloseTo(expected, 14);
    expect(
      cascadedCylinderCorrectionFactor([
        { s1: 5, s2: 3 },
        { s1: 3, s2: 2 },
      ]),
    ).toBeCloseTo(expected, 14);
  });
  it('equations 107 to 123 match the independent evaluation', () => {
    for (const r of ref.cyl.params) {
      const o = cylinderParameters(
        { w: pt(r.w), x: pt(r.x), y: pt(r.y), z: pt(r.z), p: pt(r.p), q: pt(r.q), singlePoint: r.single },
        r.ae,
        r.lam,
      );
      expect(Math.abs(o.thetaRad - r.theta)).toBeLessThan(1e-12);
      expect(Math.abs(o.s1 - r.s1)).toBeLessThan(1e-6);
      expect(Math.abs(o.s2 - r.s2)).toBeLessThan(1e-6);
      expect(Math.abs(o.h - r.h)).toBeLessThan(1e-9);
      expect(Math.abs(o.radius / r.R - 1)).toBeLessThan(1e-9);
    }
  });
  it('equations 124 to 129 sub-path loss match the independent evaluation', () => {
    for (const r of ref.cyl.sub) {
      const o = subPathDiffractionLoss({
        profile: r.profile.map(pt),
        pIndex: r.p,
        qIndex: r.q,
        effectiveEarthRadius: r.ae,
        wavelength: r.lam,
      });
      expect(Math.abs(o - r.loss)).toBeLessThan(1e-9);
    }
  });
  it('equation 45 sums the terms and subtracts 20 log10 C_N', () => {
    const t = ref.cyl.total;
    const o = cascadedCylinderDiffractionLoss({
      cylinders: t.cyl.map(([s1, s2]) => ({ s1, s2 })),
      cylinderLossesDb: t.lp,
      subPathWxDb: t.wx,
      subPathYzDb: t.yz,
    });
    expect(Math.abs(o - t.total)).toBeLessThan(1e-10);
  });
  it('rejects mismatched cylinder lists and bad sub-path indices', () => {
    expect(() =>
      cascadedCylinderDiffractionLoss({ cylinders: [{ s1: 1, s2: 1 }], cylinderLossesDb: [], subPathWxDb: 0, subPathYzDb: [0] }),
    ).toThrow(RftkDomainError);
    const prof = ref.cyl.sub[0]?.profile.map(pt) ?? [];
    expect(() => subPathDiffractionLoss({ profile: prof, pIndex: 0, qIndex: 2, effectiveEarthRadius: 8.5e6, wavelength: 0.3 })).toThrow(
      RftkDomainError,
    );
  });
});

describe('ITU-R P.526-16 Earth-space slant path (section 4.6)', () => {
  it('equations 67 and 68 match the independent evaluation', () => {
    for (const r of ref.slant) {
      const o = slantPathEffectivePlaneEarthLossDb({ alpha1Rad: r.a1, alpha2Rad: r.a2, pathLength: r.d, wavelength: r.lam });
      expect(Math.abs(o / r.Le - 1)).toBeLessThan(1e-9);
    }
    for (const r of ref.le68) {
      expect(
        Math.abs(slantPathEffectivePlaneEarthLossApproxDb({ alpha1Rad: r.a1, height: r.h, wavelength: r.lam }) / r.Le - 1),
      ).toBeLessThan(1e-9);
    }
  });
  it('equations 69 and 70 blend and the nu <= -0.78 zero rule match the independent evaluation (Le up to 96 dB)', () => {
    for (const r of ref.slant.filter((s) => s.kb <= 1)) {
      const o = slantPathDiffractionLoss({
        height: r.h,
        distance1: r.d1,
        ...(r.d2 === null ? {} : { distance2: r.d2 }),
        alpha1Rad: r.a1,
        alpha2Rad: r.a2,
        pathLength: r.d,
        wavelength: r.lam,
      });
      expect(Math.abs(o.kb - r.kb)).toBeLessThan(1e-12);
      expect(Math.abs(o.lossDb - r.loss)).toBeLessThan(1e-9);
    }
    expect(ref.slant.some((s) => s.loss === 0 && s.kb <= 1)).toBe(true);
  });
  it('equation 70 is implemented as printed up to Le = 96 dB and throws a RangeError above it (no clamp)', () => {
    // Le = 40 log10(sqrt(x+1) + sqrt(x)); Le = 96 dB at sqrt(x+1) + sqrt(x) = T = 10^2.4, i.e. x = ((T - 1/T) / 2)^2, x = pi a1 a2 d / lambda.
    const t = 10 ** 2.4;
    const x96 = ((t - 1 / t) / 2) ** 2;
    const at = (scale: number) =>
      slantPathDiffractionLoss({ height: 1, distance1: 1, alpha1Rad: 1, alpha2Rad: 1, pathLength: (x96 * scale) / Math.PI, wavelength: 1 });
    const below = at(1 - 1e-9);
    expect(below.kb).toBeCloseTo(1, 7);
    expect(below.kb).toBeLessThanOrEqual(1);
    expect(() => at(1 + 1e-9)).toThrow(RangeError);
  });
  it('rejects non-positive angles', () => {
    expect(() => slantPathEffectivePlaneEarthLossDb({ alpha1Rad: 0, alpha2Rad: 1, pathLength: 1, wavelength: 1 })).toThrow(RftkDomainError);
  });
});
