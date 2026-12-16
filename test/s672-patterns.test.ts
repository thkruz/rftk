import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RftkDomainError, s672EdgeFactorA, s672MultiFeedPatternDbi, s672SingleFeedPatternDbi } from '../src/index';

const ref = JSON.parse(readFileSync(new URL('../validation/reference/s672-patterns-reference.json', import.meta.url), 'utf8')) as {
  s672A: { ln: -20 | -25; z: number; a: number }[];
  s672Single: { gm: number; psib: number; ln: -20 | -25; z: number; psi: number; gain: number }[];
  s672Multi: {
    method: 'classA-delta' | 'classA-S' | 'classB';
    d: number;
    lam: number;
    delta?: number;
    fdp?: number;
    S?: number;
    fd?: number;
    ge: number;
    dpsi: number;
    gain: number;
  }[];
};

// 1e-10 dB absolute: a handful of float64 operations (logs, powers) against 40-digit mpmath; the largest magnitudes are tens of dB.
const TOL = 1e-10;

describe('ITU-R S.672-4 patterns', () => {
  it('Table 1 edge factor a matches 2.58 sqrt(1 - k log z) in 40 digits', () => {
    for (const c of ref.s672A) expect(Math.abs(s672EdgeFactorA(c.ln, c.z) - c.a), JSON.stringify(c)).toBeLessThan(1e-12);
    expect(() => s672EdgeFactorA(-20, 10)).toThrow(RftkDomainError);
    expect(() => s672EdgeFactorA(-25, 0.9)).toThrow(RftkDomainError);
  });
  it('single-feed pattern including axis ratio z above 1 matches the printed equations 1 to 4b in 40 digits', () => {
    for (const c of ref.s672Single) {
      const g = s672SingleFeedPatternDbi({
        gmDbi: c.gm,
        halfBeamwidthDeg: c.psib,
        nearSidelobeLevelDb: c.ln,
        axisRatioZ: c.z,
        offAxisDeg: c.psi,
      });
      expect(Math.abs(g - c.gain), JSON.stringify(c)).toBeLessThan(TOL);
    }
  });
  it('multiple-feed recommends 2.1, 2.2 and 2.3 match the printed equations in 40 digits within 1e-10 dB', () => {
    expect(ref.s672Multi.length).toBeGreaterThan(100);
    for (const c of ref.s672Multi) {
      const common = { edgeGainDbi: c.ge, reflectorDiameterM: c.d, wavelengthM: c.lam, offContourDeg: c.dpsi };
      const g =
        c.method === 'classA-delta'
          ? s672MultiFeedPatternDbi({
              method: c.method,
              scanRatioDelta: c.delta as number,
              focalOverParentDiameter: c.fdp as number,
              ...common,
            })
          : s672MultiFeedPatternDbi({ method: c.method, scanRatioS: c.S as number, focalOverDiameter: c.fd as number, ...common });
      expect(Math.abs(g - c.gain), JSON.stringify(c)).toBeLessThan(TOL);
    }
  });
  it('multiple-feed patterns are continuous at the printed joints (22 dB and 17 dB steps, 2.5 dB at the cosine end)', () => {
    const base = { edgeGainDbi: 30, reflectorDiameterM: 2.5, wavelengthM: 0.075, focalOverDiameter: 1 };
    const dl = base.reflectorDiameterM / base.wavelengthM;
    const psiB = 36 / dl;
    const b = 2.05 + 0.0025 * dl - (7 - 1.25) * 1.65 * dl ** -0.55;
    const c = Math.sqrt(1 + 22 / b) - 1;
    const eps = 1e-9;
    const at = (x: number): number => s672MultiFeedPatternDbi({ ...base, method: 'classA-S', scanRatioS: 7, offContourDeg: x * psiB });
    expect(at(c - eps)).toBeCloseTo(at(c + eps), 6);
    expect(at(c + 4.5 - eps)).toBeCloseTo(at(c + 4.5 + eps), 6);
    const bB = 2.05 + 0.0025 * dl - (3 - 1.25) * 1.65 * dl ** -0.55;
    const cB = Math.sqrt(1 + 17 / bB) - 1;
    const atB = (x: number): number => s672MultiFeedPatternDbi({ ...base, method: 'classB', scanRatioS: 3, offContourDeg: x * psiB });
    expect(atB(cB - eps)).toBeCloseTo(atB(cB + eps), 6);
    // the printed 18.7012 is rounded: 18.7012 log10(cos 1) is -5 to about 1e-5 dB, so the 22 dB joint closes to 1e-4 dB
    expect(Math.abs(atB(cB + 1 - eps) - atB(cB + 1 + eps))).toBeLessThan(1e-4);
  });
  it('rejects scan ratios outside each clause and angles beyond 18 degrees', () => {
    const base = { edgeGainDbi: 30, reflectorDiameterM: 2.5, wavelengthM: 0.075, offContourDeg: 2 };
    expect(() => s672MultiFeedPatternDbi({ ...base, method: 'classA-delta', scanRatioDelta: 4, focalOverParentDiameter: 0.8 })).toThrow(
      RftkDomainError,
    );
    expect(() => s672MultiFeedPatternDbi({ ...base, method: 'classA-S', scanRatioS: 4, focalOverDiameter: 1 })).toThrow(RftkDomainError);
    expect(() => s672MultiFeedPatternDbi({ ...base, method: 'classB', scanRatioS: -1, focalOverDiameter: 1 })).toThrow(RftkDomainError);
    expect(() => s672MultiFeedPatternDbi({ ...base, offContourDeg: 19, method: 'classB', scanRatioS: 1, focalOverDiameter: 1 })).toThrow(
      RftkDomainError,
    );
  });
});
