import { afterAll, describe, expect, it } from 'vitest';
import { RftkDomainError, SCINTILLATION_TURBULENCE_HEIGHT_M, scintillationFadeP618, scintillationPercentFactor } from '../src';
import { conflictingExpectations, loadFixture, type Tolerance } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('scintillation');
afterAll(() => rec.flush());

// Workbook values are doubles computed by Excel from the same closed-form equations. The chain is ~25 operations
// including pow with fractional exponents, atan and sin; reordering gives a few ulp each, well under 1e-12
// relative. 1e-10 relative leaves two orders of headroom; a wrong coefficient or step exceeds it by orders.
const DOUBLE_REPRO: Tolerance = { abs: 1e-12, rel: 1e-10, why: 'double-precision reproduction of closed-form SG3 workbook formulas' };

describe.skipIf(PRIVATE_ABSENT)('published: P.618-14 section 2.4.1 against SG3 ValEx rev 8.3.0 (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p618-14-scintillation.json',
    { f: 'GHz', el: 'deg', D: 'm', eta: '1', p: '%', Nwet: '1', sigmaRef: 'dB', L: 'm', x: '1', gx: '1', sigma: 'dB', As: 'dB' },
    48,
  );

  it('sheet A_Scint cell R21 (London, 14.25 GHz, p = 1 %)', () => {
    const row = fx.rows.find((r) => r.sourceRow === 21);
    const v = row!.values as Record<string, number>;
    const r = scintillationFadeP618({
      frequencyGHz: v.f!,
      elevationDeg: v.el!,
      antennaDiameterM: v.D!,
      antennaEfficiency: v.eta!,
      nWet: v.Nwet!,
      percent: v.p!,
    });
    expect(Math.abs(r.fadeDepthDb - v.As!)).toBeLessThan(1e-9);
  });

  it('fixture has no conflicting expectations', () => {
    expect(conflictingExpectations(fx)).toEqual([]);
  });

  it.each(fx.rows.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const r = scintillationFadeP618({
      frequencyGHz: v.f!,
      elevationDeg: v.el!,
      antennaDiameterM: v.D!,
      antennaEfficiency: v.eta!,
      nWet: v.Nwet!,
      percent: v.p!,
    });
    rec.checkRow(fx, row, 'sigmaRef', r.sigmaRefDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'L', r.effectivePathLengthM, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'x', r.x, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'gx', r.antennaAveragingFactor, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'sigma', r.sigmaDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'As', r.fadeDepthDb, DOUBLE_REPRO);
  });
});

describe('scintillation: analytical checks, domain and mutations', () => {
  const base = { frequencyGHz: 12, elevationDeg: 30, antennaDiameterM: 1.2, antennaEfficiency: 0.5, nWet: 60, percent: 1 };

  it('analytical: a(1 %) = 3.0 exactly (log p = 0) and a(0.01 %) hand value', () => {
    expect(scintillationPercentFactor(1)).toBe(3);
    // log p = -2: -0.061(-8) + 0.072(4) - 1.71(-2) + 3 = 0.488 + 0.288 + 3.42 + 3 = 7.196
    expect(scintillationPercentFactor(0.01)).toBeCloseTo(7.196, 12);
  });

  it('analytical: sigma_ref = 3.6e-3 + 1e-4 Nwet, and L at 90 deg elevation = 2000/(sqrt(1 + 2.35e-4) + 1)', () => {
    const r = scintillationFadeP618({ ...base, elevationDeg: 90 });
    expect(r.sigmaRefDb).toBeCloseTo(0.0096, 12);
    expect(r.effectivePathLengthM).toBeCloseTo(2000 / (Math.sqrt(1.000235) + 1), 9);
  });

  it('analytical: fade depth is a(p) x sigma, and grows with frequency, falls with antenna size', () => {
    const r = scintillationFadeP618(base);
    expect(r.fadeDepthDb).toBeCloseTo(r.percentFactor * r.sigmaDb, 12);
    expect(scintillationFadeP618({ ...base, frequencyGHz: 18 }).fadeDepthDb).toBeGreaterThan(r.fadeDepthDb);
    expect(scintillationFadeP618({ ...base, antennaDiameterM: 5 }).fadeDepthDb).toBeLessThan(r.fadeDepthDb);
    expect(scintillationFadeP618({ ...base, elevationDeg: 6 }).fadeDepthDb).toBeGreaterThan(r.fadeDepthDb);
  });

  it('enforces the P.618 domain: 4-55 GHz, 5-90 deg, 0.01-50 %', () => {
    for (const bad of [
      { frequencyGHz: 3.99 },
      { frequencyGHz: 55.01 },
      { elevationDeg: 4.99 },
      { elevationDeg: 90.01 },
      { percent: 0.009 },
      { percent: 50.1 },
      { antennaDiameterM: 0 },
      { antennaEfficiency: 0 },
      { antennaEfficiency: 1.1 },
      { nWet: -1 },
      { frequencyGHz: Number.NaN },
    ]) {
      expect(() => scintillationFadeP618({ ...base, ...bad })).toThrow(RftkDomainError);
    }
    expect(() => scintillationFadeP618({ ...base, frequencyGHz: 4, elevationDeg: 5, percent: 0.01 })).not.toThrow();
    expect(() => scintillationFadeP618({ ...base, frequencyGHz: 55, elevationDeg: 90, percent: 50 })).not.toThrow();
  });

  it('mutation: degrees treated as radians would change the fixture result by orders of magnitude', () => {
    // sin(31.08 rad) = -0.1 ... vs sin(31.08 deg) = 0.516; the workbook row tests above would fail the mutated code.
    expect(Math.abs(Math.sin(31.076991235657) - Math.sin((31.076991235657 * Math.PI) / 180))).toBeGreaterThan(0.5);
  });

  it('mutation: dropping the sin^1.2 elevation divisor changes the 5 deg result by a factor of 1/sin(5 deg)^1.2 = 14.5', () => {
    const r = scintillationFadeP618({ ...base, elevationDeg: 5 });
    const noDivisor = r.sigmaRefDb * 12 ** (7 / 12) * r.antennaAveragingFactor;
    expect(r.sigmaDb / noDivisor).toBeCloseTo(1 / Math.sin((5 * Math.PI) / 180) ** 1.2, 9);
  });
});

describe('scintillation: P.618-14 section 2.4.1 domain 4-55 GHz and zero fade for x >= 7', () => {
  // The SG3 ValEx workbook (8.3.0 and 8.3.1) has A_Scint rows at 14.25 and 20 GHz only, so no workbook row exists
  // above 20 GHz. Expected values below come from an independent Python transcription of eq 42-49 (not rftk), run
  // by hand: validation/benchmarks/p618-scintillation.py. Chain of ~25 operations in doubles: rel 1e-9 is ample.
  const cases = [
    {
      name: '30 GHz',
      args: { frequencyGHz: 30, elevationDeg: 35, antennaDiameterM: 1.2, antennaEfficiency: 0.5, nWet: 60, percent: 1 },
      x: 0.015117584938345582,
      g: 0.9417846571501249,
      a: 0.38431612104501445,
    },
    {
      name: '50 GHz',
      args: { frequencyGHz: 50, elevationDeg: 20, antennaDiameterM: 0.6, antennaEfficiency: 0.65, nWet: 45, percent: 0.1 },
      x: 0.004884446190705923,
      g: 0.9738871761218857,
      a: 1.3561631811332147,
    },
    {
      name: '55 GHz upper edge',
      args: { frequencyGHz: 55, elevationDeg: 5, antennaDiameterM: 1, antennaEfficiency: 0.5, nWet: 60, percent: 0.01 },
      x: 0.0029465183172505305,
      g: 0.9818754484814712,
      a: 13.130315068876973,
    },
  ];
  const check = (c: (typeof cases)[number]) => {
    const r = scintillationFadeP618(c.args);
    expect(Math.abs(r.x - c.x) / c.x).toBeLessThan(1e-9);
    expect(Math.abs(r.antennaAveragingFactor - c.g) / c.g).toBeLessThan(1e-9);
    expect(Math.abs(r.fadeDepthDb - c.a) / c.a).toBeLessThan(1e-9);
  };
  it('P.618-14 eq 42-49 analytical, 30 GHz', () => check(cases[0]!));
  it('P.618-14 eq 42-49 analytical, 50 GHz', () => check(cases[1]!));
  it('P.618-14 eq 42-49 analytical, 55 GHz upper edge', () => check(cases[2]!));

  it('accepts 55 GHz and rejects above 55 GHz (P.618-14 section 2.4.1: 4 GHz <= f <= 55 GHz)', () => {
    const base = { frequencyGHz: 12, elevationDeg: 30, antennaDiameterM: 1.2, antennaEfficiency: 0.5, nWet: 60, percent: 1 };
    expect(() => scintillationFadeP618({ ...base, frequencyGHz: 55 })).not.toThrow();
    expect(() => scintillationFadeP618({ ...base, frequencyGHz: 55.01 })).toThrow(RftkDomainError);
  });

  it('step 6: x >= 7 gives zero fade depth for any time percentage instead of throwing', () => {
    // 50 GHz, 90 deg, D = 11 m, eta 1: x = 7.38143360827701 and the sqrt argument is -0.0017655 (independent script).
    const args = { frequencyGHz: 50, elevationDeg: 90, antennaDiameterM: 11, antennaEfficiency: 1, nWet: 60 };
    for (const percent of [0.01, 1, 50]) {
      const r = scintillationFadeP618({ ...args, percent });
      expect(r.x).toBeGreaterThanOrEqual(7);
      expect(r.fadeDepthDb).toBe(0);
      expect(r.sigmaDb).toBe(0);
      expect(r.antennaAveragingFactor).toBe(0);
    }
  });

  it('step 6: x >= 7 inside the old 4-20 GHz range also gives zero fade depth', () => {
    // 20 GHz, 90 deg, D = 20 m, eta 1: L = 2000/(sqrt(1 + 2.35e-4) + 1) = 999.94 m, x = 1.22 * 400 * 20 / L = 9.76.
    const r = scintillationFadeP618({
      frequencyGHz: 20,
      elevationDeg: 90,
      antennaDiameterM: 20,
      antennaEfficiency: 1,
      nWet: 60,
      percent: 1,
    });
    expect(r.x).toBeGreaterThan(9.7);
    expect(r.fadeDepthDb).toBe(0);
  });

  // Boundary of step 6 (threshold x >= 7.0). Reference: validation/benchmarks/p618-scintillation.py (not rftk).
  // 20 GHz, 90 deg, eta 1, p 1 %, Nwet 60; D solved from x = 1.22 D^2 f / L, L = 2000 / (sqrt(1 + 2.35e-4) + 1).
  // The rounded coefficients leave the radicand positive at x = 7.000 (+6.05e-6) and 7.001 (+1.24e-6); the stated
  // threshold, not the radicand sign, decides.
  const edge = (D: number) =>
    scintillationFadeP618({ frequencyGHz: 20, elevationDeg: 90, antennaDiameterM: D, antennaEfficiency: 1, nWet: 60, percent: 1 });

  it('step 6 boundary: x = 6.99 is below the threshold and gives the equation value', () => {
    const r = edge(16.925087337530137);
    expect(r.x).toBeCloseTo(6.99, 12);
    const g = 0.007360796255118136;
    const fade = 0.0012168903541968452;
    expect(Math.abs(r.antennaAveragingFactor - g) / g).toBeLessThan(1e-9);
    expect(Math.abs(r.fadeDepthDb - fade) / fade).toBeLessThan(1e-9);
  });

  it('step 6 boundary: x = 7 exactly gives zero fade although the radicand is +6.05e-6', () => {
    const r = edge(16.93718965394072);
    expect(r.x).toBe(7);
    expect(r.antennaAveragingFactor).toBe(0);
    expect(r.fadeDepthDb).toBe(0);
  });

  it('step 6 boundary: x = 7.001 gives zero fade although the radicand is +1.24e-6', () => {
    const r = edge(16.938399409997686);
    expect(r.x).toBeCloseTo(7.001, 12);
    expect(r.antennaAveragingFactor).toBe(0);
    expect(r.fadeDepthDb).toBe(0);
  });

  it('step 6 boundary: x = 7.01 gives zero fade (radicand -4.2e-5)', () => {
    const r = edge(16.949283328922501);
    expect(r.x).toBeCloseTo(7.01, 12);
    expect(r.antennaAveragingFactor).toBe(0);
    expect(r.fadeDepthDb).toBe(0);
  });
});

describe('published: P.618-14 section 2.4.1 step 4 turbulent layer height', () => {
  it('SCINTILLATION_TURBULENCE_HEIGHT_M is 1000 m, the hL stated after eq 43 (P.618-14 section 2.4.1 step 4)', () => {
    expect(SCINTILLATION_TURBULENCE_HEIGHT_M).toBe(1000);
  });
});
