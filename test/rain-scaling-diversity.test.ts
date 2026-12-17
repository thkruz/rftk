import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  bivariateNormalUpperTail,
  conditionalRainAttenuationP618,
  conditionalRainDistributionP618,
  conditionalRainExceedanceP618,
  fitLogNormalRainP618,
  inverseQFunction,
  nonGeostationaryExceedancePercentP618,
  P618_DIVERSITY_GAIN_MAX_SEPARATION_KM,
  RftkDomainError,
  rainFrequencyScalingP618,
  siteDiversityGainP618,
  siteDiversityJointProbabilityP618,
} from '../src/index';
import { loadFixture } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';

type Row<K extends string> = { sourceRow: number; column?: string; values: Record<K, number> };
/** Fixture rows typed by the keys the test reads (the loader has already checked that every column is a finite number). */
const rowsOf = <K extends string>(fx: ReturnType<typeof loadFixture>): Row<K>[] => fx.rows as unknown as Row<K>[];

const ref = JSON.parse(readFileSync(new URL('../validation/reference/p618-scaling-diversity-reference.json', import.meta.url), 'utf8')) as {
  invq: { p: number; x: number }[];
  bivariate: { h: number; k: number; rho: number; value: number }[];
  empirical: { f1: number; f2: number; a1: number; a2: number }[];
  conditional: {
    f1: number;
    f2: number;
    mu1: number;
    sigma1: number;
    mu2: number;
    sigma2: number;
    a1: number;
    a2: number;
    prob: number;
    xi: number;
    muGiven1: number;
    sigmaGiven1: number;
    exceed: number;
    attenuation2: number;
  }[];
  gain: {
    d: number;
    A: number;
    f: number;
    theta: number;
    psi: number;
    a: number;
    b: number;
    gd: number;
    gf: number;
    gTheta: number;
    gPsi: number;
    G: number;
  }[];
  joint: {
    d: number;
    prain1: number;
    prain2: number;
    m1: number;
    s1: number;
    m2: number;
    s2: number;
    a1: number;
    a2: number;
    rhoR: number;
    rhoA: number;
    R1: number;
    R2: number;
    Pr: number;
    Pa: number;
    joint: number;
  }[];
  fits: { prain: number; pairs: { percent: number; attenuationDb: number }[]; sigma: number; mu: number }[];
};

/** Largest relative error of got against want (absolute if want is 0). */
const rel = (got: number, want: number): number => Math.abs(got - want) / (want === 0 ? 1 : Math.abs(want));

describe('ITU-R P.618-14 Gaussian helpers (equations 28, 30, 33, 35, 36)', () => {
  it('Q^-1 matches the 40-digit erfinv inverse from 0.1 down to 1e-15 and above 0.5', () => {
    expect(ref.invq.length).toBeGreaterThan(30);
    for (const c of ref.invq) expect(rel(inverseQFunction(c.p), c.x), `p=${c.p}`).toBeLessThan(1e-12);
  });
  it.skipIf(PRIVATE_ABSENT)('Q^-1 reproduces the transformed abscissa Q^-1(P_i/Prain) printed in the SG3 ValEx Freq Scaling sheet', () => {
    const fx = loadFixture('sg3-valex-8.3.0/p618-14-frequency-scaling-fit.json', { P: '%', q1: '1', q2: '1' }, 12);
    const prain = (fx.meta.published as { Prain: number }).Prain;
    for (const r of rowsOf<'P' | 'q1' | 'q2'>(fx)) {
      expect(Math.abs(inverseQFunction(r.values.P / prain) - r.values.q1), `row ${r.sourceRow}`).toBeLessThan(1e-12);
      expect(Math.abs(inverseQFunction(r.values.P / prain) - r.values.q2), `row ${r.sourceRow}`).toBeLessThan(1e-12);
    }
  });
  it('bivariate normal upper-orthant probability matches the conditioning integral at 40 digits (65 cases)', () => {
    expect(ref.bivariate.length).toBe(65);
    for (const c of ref.bivariate) expect(rel(bivariateNormalUpperTail(c.h, c.k, c.rho), c.value), JSON.stringify(c)).toBeLessThan(1e-12);
  });
  it('bivariate normal reduces to Q(h) Q(k) for rho = 0 and to 1/4 + asin(rho)/(2 pi) at h = k = 0', () => {
    expect(bivariateNormalUpperTail(0.3, 1.2, 0)).toBeCloseTo(0.3820885778110474 * 0.11506967022170822, 15);
    for (const rho of [-0.8, -0.2, 0.4, 0.95]) {
      expect(Math.abs(bivariateNormalUpperTail(0, 0, rho) - (0.25 + Math.asin(rho) / (2 * Math.PI)))).toBeLessThan(1e-15);
    }
  });
  it('rejects probabilities outside (0, 1) and |rho| >= 1', () => {
    for (const p of [0, 1, -0.1, 1.2, Number.NaN]) expect(() => inverseQFunction(p)).toThrow(RftkDomainError);
    for (const rho of [1, -1, 1.5]) expect(() => bivariateNormalUpperTail(0, 0, rho)).toThrow(RftkDomainError);
  });
  describe('bivariate normal near-singular correlation (audit item 9)', () => {
    const ns = JSON.parse(
      readFileSync(new URL('../validation/reference/p618-bivariate-nearsingular-reference.json', import.meta.url), 'utf8'),
    ) as { cases: { h: number; k: number; rho: number; value: string; qh: string; qk: string }[] };
    it('matches the 40-digit conditioning integral for |rho| within 1e-6 of 1 (13 cases)', () => {
      expect(ns.cases.length).toBe(13);
      for (const c of ns.cases) {
        expect(rel(bivariateNormalUpperTail(c.h, c.k, c.rho), Number(c.value)), JSON.stringify(c)).toBeLessThan(1e-12);
      }
    });
    it('respects the Frechet upper bound min(Q(h), Q(k)) and is symmetric in (h, k)', () => {
      for (const c of ns.cases) {
        const v = bivariateNormalUpperTail(c.h, c.k, c.rho);
        expect(v, JSON.stringify(c)).toBeLessThanOrEqual(Math.min(Number(c.qh), Number(c.qk)) * (1 + 1e-14));
        expect(v).toBeGreaterThanOrEqual(0);
        expect(Math.abs(bivariateNormalUpperTail(c.k, c.h, c.rho) - v)).toBeLessThanOrEqual(1e-14 * v);
      }
    });
    it('tends to the comonotone limit Q(max(h, k)) as rho -> 1 and to the lower Frechet bound as rho -> -1', () => {
      const qk = Number(ns.cases[0]?.qk);
      expect(rel(bivariateNormalUpperTail(1, 1.00001, 1 - 2 ** -53), qk)).toBeLessThan(1e-9);
      // h + k >= 0: the lower bound max(0, Q(h) + Q(k) - 1) = 0 is approached from above
      expect(bivariateNormalUpperTail(1, 1.00001, -(1 - 2 ** -53))).toBeLessThan(1e-12);
    });
  });
});

describe('ITU-R P.618-14 long-term rain frequency scaling (section 2.2.1.3)', () => {
  it('empirical scaling equations 24 to 26 match the 40-digit transcription (50 cases, 7 to 55 GHz)', () => {
    expect(ref.empirical.length).toBe(50);
    for (const c of ref.empirical) {
      expect(
        rel(rainFrequencyScalingP618({ attenuation1Db: c.a1, frequency1GHz: c.f1, frequency2GHz: c.f2 }), c.a2),
        JSON.stringify(c),
      ).toBeLessThan(1e-12);
    }
  });
  it('empirical scaling returns A1 at equal frequencies, zero at zero attenuation and rejects frequencies outside 7 to 55 GHz', () => {
    expect(rainFrequencyScalingP618({ attenuation1Db: 4, frequency1GHz: 20, frequency2GHz: 20 })).toBeCloseTo(4, 13);
    expect(rainFrequencyScalingP618({ attenuation1Db: 0, frequency1GHz: 20, frequency2GHz: 30 })).toBe(0);
    for (const [f1, f2] of [
      [6.9, 20],
      [20, 55.1],
      [7, 56],
    ]) {
      expect(() => rainFrequencyScalingP618({ attenuation1Db: 1, frequency1GHz: f1 as number, frequency2GHz: f2 as number })).toThrow(
        RftkDomainError,
      );
    }
  });
  it.skipIf(PRIVATE_ABSENT)(
    'log-normal least-squares fit reproduces the mu and sigma printed in the SG3 ValEx Freq Scaling sheet at 20 and 30 GHz',
    () => {
      const fx = loadFixture('sg3-valex-8.3.0/p618-14-frequency-scaling-fit.json', { P: '%', A1: 'dB', A2: 'dB' }, 12);
      const pub = fx.meta.published as Record<string, number>;
      const fit1 = fitLogNormalRainP618({
        rainProbabilityPercent: pub.Prain as number,
        pairs: rowsOf<'P' | 'A1'>(fx).map((r) => ({ percent: r.values.P, attenuationDb: r.values.A1 })),
      });
      const fit2 = fitLogNormalRainP618({
        rainProbabilityPercent: pub.Prain as number,
        pairs: rowsOf<'P2' | 'A2'>(fx).map((r) => ({ percent: r.values.P2, attenuationDb: r.values.A2 })),
      });
      expect(rel(fit1.mu, pub.mu1 as number)).toBeLessThan(1e-10);
      expect(rel(fit1.sigma, pub.sigma1 as number)).toBeLessThan(1e-10);
      expect(rel(fit2.mu, pub.mu2 as number)).toBeLessThan(1e-10);
      expect(rel(fit2.sigma, pub.sigma2 as number)).toBeLessThan(1e-10);
    },
  );
  it('log-normal fit matches the 40-digit least-squares solution on 12 seeded sets and rejects invalid pairs', () => {
    for (const c of ref.fits) {
      const fit = fitLogNormalRainP618({ rainProbabilityPercent: c.prain, pairs: c.pairs });
      expect(rel(fit.sigma, c.sigma)).toBeLessThan(1e-12);
      expect(Math.abs(fit.mu - c.mu)).toBeLessThan(1e-12 * (1 + Math.abs(c.mu)));
    }
    expect(() =>
      fitLogNormalRainP618({
        rainProbabilityPercent: 2,
        pairs: [
          { percent: 3, attenuationDb: 1 },
          { percent: 1, attenuationDb: 2 },
        ],
      }),
    ).toThrow(RftkDomainError);
    expect(() => fitLogNormalRainP618({ rainProbabilityPercent: 2, pairs: [{ percent: 1, attenuationDb: 1 }] })).toThrow(RftkDomainError);
  });
  it('conditional distribution equations 19 to 23 match the 40-digit transcription (40 cases)', () => {
    for (const c of ref.conditional) {
      const base = {
        fit1: { mu: c.mu1, sigma: c.sigma1 },
        fit2: { mu: c.mu2, sigma: c.sigma2 },
        frequency1GHz: c.f1,
        frequency2GHz: c.f2,
        attenuation1Db: c.a1,
      };
      const d = conditionalRainDistributionP618(base);
      expect(rel(d.xi, c.xi)).toBeLessThan(1e-13);
      expect(Math.abs(d.muGiven1 - c.muGiven1)).toBeLessThan(1e-13 * (1 + Math.abs(c.muGiven1)));
      expect(rel(d.sigmaGiven1, c.sigmaGiven1)).toBeLessThan(1e-13);
      expect(rel(conditionalRainExceedanceP618({ ...base, attenuation2Db: c.a2 }), c.exceed), JSON.stringify(c)).toBeLessThan(1e-12);
      expect(rel(conditionalRainAttenuationP618({ ...base, probability: c.prob }), c.attenuation2), JSON.stringify(c)).toBeLessThan(1e-12);
    }
  });
  it.skipIf(PRIVATE_ABSENT)(
    'conditional parameters and worked example match the SG3 ValEx Freq Scaling sheet (xi, sigma2/1, P(A2>5 dB | A1=2.5 dB))',
    () => {
      const fx = loadFixture('sg3-valex-8.3.0/p618-14-frequency-scaling-fit.json', { P: '%' }, 12);
      const pub = fx.meta.published as Record<string, number>;
      const base = {
        fit1: { mu: pub.mu1 as number, sigma: pub.sigma1 as number },
        fit2: { mu: pub.mu2 as number, sigma: pub.sigma2 as number },
        frequency1GHz: pub.f1 as number,
        frequency2GHz: pub.f2 as number,
        attenuation1Db: pub.example_a1 as number,
      };
      const d = conditionalRainDistributionP618(base);
      expect(rel(d.xi, pub.xi as number)).toBeLessThan(1e-12);
      expect(rel(d.sigmaGiven1, pub.sigma21 as number)).toBeLessThan(1e-12);
      expect(
        rel(conditionalRainExceedanceP618({ ...base, attenuation2Db: pub.example_a2 as number }), pub.example_probability as number),
      ).toBeLessThan(1e-10);
    },
  );
  it.skipIf(PRIVATE_ABSENT)('conditional exceedance probability grid (20 x 20) matches the SG3 ValEx Freq Scaling sheet', () => {
    const fx = loadFixture(
      'sg3-valex-8.3.0/p618-14-frequency-scaling-conditional-probability.json',
      { a1: 'dB', a2: 'dB', prob: '1' },
      400,
    );
    const pub = fx.meta.published as Record<string, number>;
    const base = {
      fit1: { mu: pub.mu1 as number, sigma: pub.sigma1 as number },
      fit2: { mu: pub.mu2 as number, sigma: pub.sigma2 as number },
      frequency1GHz: pub.f1 as number,
      frequency2GHz: pub.f2 as number,
    };
    for (const r of rowsOf<'a1' | 'a2' | 'prob'>(fx)) {
      const got = conditionalRainExceedanceP618({ ...base, attenuation1Db: r.values.a1, attenuation2Db: r.values.a2 });
      expect(
        Math.abs(got - r.values.prob) <= 1e-10 * Math.abs(r.values.prob) + 1e-13,
        `row ${r.sourceRow} ${r.column}: ${got} vs ${r.values.prob}`,
      ).toBe(true);
    }
  });
  it.skipIf(PRIVATE_ABSENT)('conditional attenuation grid (20 x 20, P from 0.5 to 0.001) matches the SG3 ValEx Freq Scaling sheet', () => {
    const fx = loadFixture('sg3-valex-8.3.0/p618-14-frequency-scaling-a2-grid.json', { P: '1', a1: 'dB', a2: 'dB' }, 400);
    const pub = fx.meta.published as Record<string, number>;
    const base = {
      fit1: { mu: pub.mu1 as number, sigma: pub.sigma1 as number },
      fit2: { mu: pub.mu2 as number, sigma: pub.sigma2 as number },
      frequency1GHz: pub.f1 as number,
      frequency2GHz: pub.f2 as number,
    };
    for (const r of rowsOf<'a1' | 'P' | 'a2'>(fx)) {
      const got = conditionalRainAttenuationP618({ ...base, attenuation1Db: r.values.a1, probability: r.values.P });
      expect(rel(got, r.values.a2), `row ${r.sourceRow} ${r.column}`).toBeLessThan(1e-10);
    }
  });
  it('conditional scaling requires f2 >= f1 and positive inputs', () => {
    const ok = { fit1: { mu: 0.6, sigma: 1 }, fit2: { mu: 1.3, sigma: 0.95 }, frequency1GHz: 20, frequency2GHz: 30, attenuation1Db: 2 };
    expect(() => conditionalRainDistributionP618({ ...ok, frequency2GHz: 10 })).toThrow(RftkDomainError);
    expect(() => conditionalRainDistributionP618({ ...ok, attenuation1Db: 0 })).toThrow(RftkDomainError);
    expect(() => conditionalRainAttenuationP618({ ...ok, probability: 1 })).toThrow(RftkDomainError);
  });
  describe('conditional rain distribution domain (audit item 6)', () => {
    const fit = { mu: 0, sigma: 1 };
    const at = <T extends object>(f2: number, extra: T = {} as T) => ({
      fit1: fit,
      fit2: fit,
      frequency1GHz: 1,
      frequency2GHz: f2,
      attenuation1Db: 1,
      ...extra,
    });
    it('rejects a correlation above one (frequency ratio above 1 + (1/0.19)^(1/0.57) = 19.42233009155)', () => {
      expect(() => conditionalRainDistributionP618(at(20))).toThrow(RftkDomainError);
      expect(() => conditionalRainExceedanceP618(at(20, { attenuation2Db: 1 }))).toThrow(RftkDomainError);
      expect(() => conditionalRainAttenuationP618(at(20, { probability: 0.5 }))).toThrow(RftkDomainError);
      // xi = 0.99930891092 at ratio 19.4 (mpmath): accepted
      expect(Math.abs(conditionalRainDistributionP618(at(19.4)).xi - 0.9993089109210018)).toBeLessThan(1e-14);
    });
    it('treats equal frequencies as a point mass at exp(mu2|1): exceedance 1 below, 0 at and above, attenuation at the atom', () => {
      // fit1 = fit2 (mu 0, sigma 1), a1 = 1: ln A2 = 0 exactly, so the atom is at A2 = 1 dB (hand derivation of equation 20)
      expect(conditionalRainExceedanceP618(at(1, { attenuation2Db: 0.5 }))).toBe(1);
      expect(conditionalRainExceedanceP618(at(1, { attenuation2Db: 1 }))).toBe(0);
      expect(conditionalRainExceedanceP618(at(1, { attenuation2Db: 2 }))).toBe(0);
      for (const p of [0.01, 0.5, 0.99]) expect(conditionalRainAttenuationP618(at(1, { probability: p }))).toBe(1);
      expect(() => conditionalRainAttenuationP618(at(1, { probability: 1 }))).toThrow(RftkDomainError);
      // distinct fits: mu2|1 = (1.2/0.5) ln(e^0.2) + 0.9 - 1.2 * 0.4 / 0.5 = 0.42 by hand
      const d = {
        fit1: { mu: 0.4, sigma: 0.5 },
        fit2: { mu: 0.9, sigma: 1.2 },
        frequency1GHz: 7,
        frequency2GHz: 7,
        attenuation1Db: Math.exp(0.2),
      };
      expect(conditionalRainExceedanceP618({ ...d, attenuation2Db: Math.exp(0.41) })).toBe(1);
      expect(conditionalRainExceedanceP618({ ...d, attenuation2Db: Math.exp(0.43) })).toBe(0);
      expect(Math.abs(Math.log(conditionalRainAttenuationP618({ ...d, probability: 0.3 })) - 0.42)).toBeLessThan(1e-15);
    });
  });
});

describe('ITU-R P.618-14 site diversity (section 2.2.4)', () => {
  it.skipIf(PRIVATE_ABSENT)('diversity gain equations 37 to 41 match the 21 rows of the SG3 ValEx SD-Gain sheet', () => {
    const fx = loadFixture(
      'sg3-valex-8.3.0/p618-14-site-diversity-gain.json',
      { d: 'km', A: 'dB', f: 'GHz', theta: 'deg', psi: 'deg', G: 'dB' },
      21,
    );
    for (const r of rowsOf<'d' | 'A' | 'f' | 'theta' | 'psi' | 'a' | 'b' | 'Gd' | 'Gf' | 'Gtheta' | 'Gpsi' | 'G'>(fx)) {
      const g = siteDiversityGainP618({
        separationKm: r.values.d,
        attenuationDb: r.values.A,
        frequencyGHz: r.values.f,
        elevationDeg: r.values.theta,
        baselineAngleDeg: r.values.psi,
      });
      const e = `row ${r.sourceRow}`;
      expect(rel(g.a, r.values.a), e).toBeLessThan(1e-10);
      expect(rel(g.b, r.values.b), e).toBeLessThan(1e-10);
      expect(rel(g.gd, r.values.Gd), e).toBeLessThan(1e-10);
      expect(rel(g.gf, r.values.Gf), e).toBeLessThan(1e-10);
      expect(rel(g.gTheta, r.values.Gtheta), e).toBeLessThan(1e-10);
      expect(rel(g.gPsi, r.values.Gpsi), e).toBeLessThan(1e-10);
      expect(rel(g.gainDb, r.values.G), e).toBeLessThan(1e-10);
    }
  });
  it('diversity gain matches the 40-digit transcription (40 seeded cases) and rejects separations over 20 km', () => {
    for (const c of ref.gain) {
      const g = siteDiversityGainP618({
        separationKm: c.d,
        attenuationDb: c.A,
        frequencyGHz: c.f,
        elevationDeg: c.theta,
        baselineAngleDeg: c.psi,
      });
      expect(rel(g.gainDb, c.G), JSON.stringify(c)).toBeLessThan(1e-12);
      expect(Math.abs(g.a - c.a)).toBeLessThan(1e-13 * (1 + Math.abs(c.a)));
      expect(rel(g.gd, c.gd)).toBeLessThan(1e-11);
    }
    expect(P618_DIVERSITY_GAIN_MAX_SEPARATION_KM).toBe(20);
    expect(() =>
      siteDiversityGainP618({ separationKm: 20.5, attenuationDb: 5, frequencyGHz: 14, elevationDeg: 30, baselineAngleDeg: 0 }),
    ).toThrow(RftkDomainError);
    expect(() =>
      siteDiversityGainP618({ separationKm: 5, attenuationDb: 5, frequencyGHz: 14, elevationDeg: 30, baselineAngleDeg: 91 }),
    ).toThrow(RftkDomainError);
  });
  it.skipIf(PRIVATE_ABSENT)('joint outage probability equations 27 to 33 match the 12 rows of the SG3 ValEx SD-JP sheet', () => {
    const fx = loadFixture('sg3-valex-8.3.0/p618-14-site-diversity-joint-probability.json', { a1: 'dB', a2: 'dB', Pjoint: '%' }, 12);
    for (const r of rowsOf<
      'd' | 'Prain1' | 'Prain2' | 'm1' | 'm2' | 'sigma1' | 'sigma2' | 'a1' | 'a2' | 'rhoR' | 'rhoA' | 'R1' | 'R2' | 'Pr' | 'Pa' | 'Pjoint'
    >(fx)) {
      const v = r.values;
      const out = siteDiversityJointProbabilityP618({
        separationKm: v.d,
        rainProbability1Percent: v.Prain1,
        rainProbability2Percent: v.Prain2,
        fit1: { mu: v.m1, sigma: v.sigma1 },
        fit2: { mu: v.m2, sigma: v.sigma2 },
        threshold1Db: v.a1,
        threshold2Db: v.a2,
      });
      const e = `row ${r.sourceRow}`;
      expect(rel(out.rhoR, v.rhoR), e).toBeLessThan(1e-12);
      expect(rel(out.rhoA, v.rhoA), e).toBeLessThan(1e-12);
      expect(rel(out.r1, v.R1), e).toBeLessThan(1e-10);
      expect(rel(out.r2, v.R2), e).toBeLessThan(1e-10);
      expect(rel(out.pr, v.Pr), e).toBeLessThan(1e-10);
      expect(rel(out.pa, v.Pa), e).toBeLessThan(1e-10);
      expect(rel(out.jointPercent, v.Pjoint), e).toBeLessThan(1e-10);
    }
  });
  it('joint outage probability matches the 40-digit transcription (30 seeded cases, 0 to 400 km) and rejects invalid inputs', () => {
    for (const c of ref.joint) {
      const out = siteDiversityJointProbabilityP618({
        separationKm: c.d,
        rainProbability1Percent: c.prain1,
        rainProbability2Percent: c.prain2,
        fit1: { mu: c.m1, sigma: c.s1 },
        fit2: { mu: c.m2, sigma: c.s2 },
        threshold1Db: c.a1,
        threshold2Db: c.a2,
      });
      expect(rel(out.rhoR, c.rhoR)).toBeLessThan(1e-13);
      expect(rel(out.rhoA, c.rhoA)).toBeLessThan(1e-13);
      expect(rel(out.pr, c.Pr), JSON.stringify(c)).toBeLessThan(1e-12);
      expect(rel(out.pa, c.Pa), JSON.stringify(c)).toBeLessThan(1e-12);
      expect(rel(out.jointPercent, c.joint), JSON.stringify(c)).toBeLessThan(1e-12);
    }
    const ok = {
      separationKm: 10,
      rainProbability1Percent: 3,
      rainProbability2Percent: 3,
      fit1: { mu: 0.5, sigma: 1 },
      fit2: { mu: 0.5, sigma: 1 },
      threshold1Db: 5,
      threshold2Db: 5,
    };
    expect(() => siteDiversityJointProbabilityP618({ ...ok, rainProbability1Percent: 0 })).toThrow(RftkDomainError);
    expect(() => siteDiversityJointProbabilityP618({ ...ok, separationKm: -1 })).toThrow(RftkDomainError);
    expect(() => siteDiversityJointProbabilityP618({ ...ok, threshold2Db: 0 })).toThrow(RftkDomainError);
  });
  it('zero separation (rho = 1, a singular correlation) is rejected rather than approximated', () => {
    const ok = {
      separationKm: 0,
      rainProbability1Percent: 3,
      rainProbability2Percent: 3,
      fit1: { mu: 0.5, sigma: 1 },
      fit2: { mu: 0.5, sigma: 1 },
      threshold1Db: 5,
      threshold2Db: 5,
    };
    // rho_r(0) = rho_a(0) = 1: the bivariate density is singular, so the function throws.
    expect(() => siteDiversityJointProbabilityP618(ok)).toThrow(RftkDomainError);
  });
});

describe('ITU-R P.618-14 non-geostationary exceedance (section 8)', () => {
  it.skipIf(PRIVATE_ABSENT)(
    'summing visibility x exceedance / 100 over the 85 increments reproduces the SG3 ValEx non-GSO total (cell S25)',
    () => {
      const fx = loadFixture('sg3-valex-8.3.0/p618-14-non-gso-exceedance.json', { el: 'deg', visible: '%', exceed: '%', product: '%' }, 85);
      const total = nonGeostationaryExceedancePercentP618(
        rowsOf<'visible' | 'exceed' | 'product'>(fx).map((r) => ({ visiblePercent: r.values.visible, exceedancePercent: r.values.exceed })),
      );
      expect(rel(total, fx.meta.totalExceedancePercent as number)).toBeLessThan(1e-12);
      for (const r of rowsOf<'visible' | 'exceed' | 'product'>(fx))
        expect(
          rel(
            nonGeostationaryExceedancePercentP618([{ visiblePercent: r.values.visible, exceedancePercent: r.values.exceed }]),
            r.values.product,
          ),
        ).toBeLessThan(1e-12);
    },
  );
  it('hand values: two increments of 40 % and 20 % visibility with 10 % and 50 % exceedance give 4 + 10 = 14 percent', () => {
    expect(
      nonGeostationaryExceedancePercentP618([
        { visiblePercent: 40, exceedancePercent: 10 },
        { visiblePercent: 20, exceedancePercent: 50 },
      ]),
    ).toBeCloseTo(14, 13);
    expect(() => nonGeostationaryExceedancePercentP618([])).toThrow(RftkDomainError);
    expect(() => nonGeostationaryExceedancePercentP618([{ visiblePercent: 101, exceedancePercent: 1 }])).toThrow(RftkDomainError);
  });
});
