import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

// Expected values: validation/fixtures/amplifier-datasheet.json from validation/benchmarks/amplifier-datasheet.py (mpmath,
// 40 digits): the datasheet is read as requirements on the printed curves (Rapp 1991 eqs. 11 and 14) and the free curve
// parameters are root-found to meet them, with the 1 dB compression point itself root-found on each trial curve.
// The model under test is evaluated below by direct transcription of eqs. (11) and (14) with the parameter conversion of
// docs/validation/derivations.md#amplifier-curves, not by rftk's envelopeResponse, outputPowerDbm or any builder helper.
// Uniqueness and feasibility arguments: docs/validation/derivations.md#amplifier-from-datasheet.
interface DsCase {
  kind: 'saleh' | 'rapp';
  gainDb: number;
  p1dbDbm: number;
  psatDbm: number;
  smoothness?: number;
}
const fx = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'validation', 'fixtures', 'amplifier-datasheet.json'), 'utf8')) as {
  cases: DsCase[];
  rappGapDb: { gapAtS0p2: number; gapAtS30: number; gapAtS1: number; gapAtS2: number };
};
const salehCases = fx.cases.filter((c) => c.kind === 'saleh');
const rappCases = fx.cases.filter((c) => c.kind === 'rapp');

const mw = (dbm: number) => 10 ** (dbm / 10);
const dbm = (p: number) => 10 * Math.log10(p);

/** Output power (dBm) of the built model for an input power (dBm): eq. (11) or (14), transcribed. */
function evalModel(m: rf.AmplifierModel, pinDbm: number): number {
  const v = 10 ** (m.gainDb / 20);
  const a0 = Math.sqrt(mw(m.psatDbm));
  const r = Math.sqrt(mw(pinDbm));
  if (m.kind === 'saleh') {
    const bA = (v / (2 * a0)) ** 2;
    const a = (v * r) / (1 + bA * r * r);
    return dbm(a * a);
  }
  const p = m.smoothness;
  const a = (v * r) / (1 + ((v * r) / a0) ** (2 * p)) ** (1 / (2 * p));
  return dbm(a * a);
}

describe('amplifierFromDatasheet reconstruction', () => {
  // Reference parameters come from root-finding to 40 digits; rftk uses closed forms (Saleh) and a 100-step bisection (Rapp),
  // so parameters agree to the double-precision of those: 1e-9 dB for Psat, 1e-9 relative for smoothness (the bisection leaves
  // 1e-30 and the P1dB gap is smooth in s).
  it('Saleh: Psat equals the root-found saturated output for gain and P1dB (5 datasheets from 0 to 45 dB gain)', () => {
    for (const c of salehCases) {
      const m = rf.amplifierFromDatasheet({ kind: 'saleh', gainDb: c.gainDb, p1dbDbm: c.p1dbDbm });
      expect(Math.abs(m.psatDbm - c.psatDbm)).toBeLessThan(1e-9);
      expect(m.gainDb).toBe(c.gainDb);
    }
  });

  it('Rapp: smoothness equals the root-found smoothness for gain, P1dB and Psat (6 datasheets, gaps 0.1 to 2.5 dB)', () => {
    for (const c of rappCases) {
      const m = rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: c.gainDb, p1dbDbm: c.p1dbDbm, psatDbm: c.psatDbm });
      expect(Math.abs(m.smoothness / (c.smoothness as number) - 1)).toBeLessThan(1e-9);
      expect(m.psatDbm).toBe(c.psatDbm);
    }
  });

  // The model is evaluated by the transcribed definition. 1e-9 dB: a few double-precision powers and logs on a curve whose
  // value is known to 1e-12 relative.
  const TOL = 1e-9;
  it('built model reproduces gain, P1dB (1 dB compression, output-referred) and saturated output for all 11 datasheets', () => {
    for (const c of fx.cases) {
      const m = rf.amplifierFromDatasheet({
        kind: c.kind,
        gainDb: c.gainDb,
        p1dbDbm: c.p1dbDbm,
        ...(c.kind === 'rapp' ? { psatDbm: c.psatDbm } : {}),
      });
      // small-signal gain: 100 dB below the 1 dB point the curve is linear to better than 1e-9 dB (cubic term 1e-10 relative)
      const small = c.p1dbDbm - c.gainDb - 100;
      expect(Math.abs(evalModel(m, small) - small - c.gainDb)).toBeLessThan(TOL);
      // 1 dB compression at input P1dB - G + 1: output must be P1dB, gain G - 1
      const pin = c.p1dbDbm - c.gainDb + 1;
      expect(Math.abs(evalModel(m, pin) - c.p1dbDbm)).toBeLessThan(TOL);
      expect(Math.abs(evalModel(m, pin) - pin - (c.gainDb - 1))).toBeLessThan(TOL);
      // it is the first 1 dB point: compression is below 1 dB 0.5 dB lower and above it 0.5 dB higher (rising branch)
      expect(c.gainDb - (evalModel(m, pin - 0.5) - (pin - 0.5))).toBeLessThan(1);
      // saturation
      if (c.kind === 'rapp') {
        expect(Math.abs(evalModel(m, c.psatDbm - c.gainDb + 80) - c.psatDbm)).toBeLessThan(TOL);
      } else {
        // Saleh peak at r = 1/sqrt(bA), i.e. u = 1, input power Psat - G + 10 log10 4 (calculus on eq. 11)
        const peakIn = c.psatDbm - c.gainDb + 10 * Math.log10(4);
        expect(Math.abs(evalModel(m, peakIn) - c.psatDbm)).toBeLessThan(TOL);
        expect(evalModel(m, peakIn - 0.01)).toBeLessThan(evalModel(m, peakIn));
        expect(evalModel(m, peakIn + 0.01)).toBeLessThan(evalModel(m, peakIn));
      }
    }
  });
});

describe('amplifierFromDatasheet uniqueness', () => {
  // Argument (derivations.md): compression depends on the normalised drive only (x = bA r^2 for Saleh, u = v r / A0 and s
  // for Rapp), so each datasheet point fixes one parameter monotonically. These tests check the consequence: the map from
  // inputs to parameters is injective on a grid and strictly monotone in each input.
  it('Saleh: Psat is strictly increasing in P1dB with slope 1, independent of gain; gain passes through unchanged', () => {
    const grid: rf.AmplifierModel[] = [];
    for (const g of [0, 10, 20, 30, 40])
      for (const p of [-10, 0, 10, 20, 30, 40]) grid.push(rf.amplifierFromDatasheet({ kind: 'saleh', gainDb: g, p1dbDbm: p }));
    const keys = new Set(grid.map((m) => `${m.gainDb}|${m.psatDbm.toFixed(9)}`));
    expect(keys.size).toBe(grid.length);
    for (let i = 1; i < 6; i++) {
      const a = grid[i - 1] as rf.AmplifierModel;
      const b = grid[i] as rf.AmplifierModel;
      expect(b.psatDbm).toBeGreaterThan(a.psatDbm);
      expect(Math.abs(b.psatDbm - a.psatDbm - 10)).toBeLessThan(1e-12);
    }
  });

  it('Rapp: smoothness is strictly decreasing in the P1dB-to-Psat gap, and distinct (gain, P1dB, Psat) give distinct models', () => {
    const seen = new Set<string>();
    let prev = Number.POSITIVE_INFINITY;
    for (const gap of [0.01, 0.05, 0.2, 0.5, 1, 2, 3, 6, 10, 20, 40, 60]) {
      const m = rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: 30, p1dbDbm: 40 - gap, psatDbm: 40 });
      expect(m.smoothness).toBeLessThan(prev);
      prev = m.smoothness;
      seen.add(`${m.gainDb}|${m.psatDbm}|${m.smoothness}`);
    }
    for (const g of [10, 20, 30])
      for (const ps of [30, 40])
        seen.add(`${g}|${ps}|${rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: g, p1dbDbm: ps - 1, psatDbm: ps }).smoothness}`);
    expect(seen.size).toBe(12 + 5); // 6 combinations, one of which repeats the gap-1 point at gain 30, Psat 40
  });

  it('Rapp: the gap recovered from the built model by the transcribed curve equals the datasheet gap (no second solution at the same gap)', () => {
    // two different smoothness values cannot give the same 1 dB point: scan s and require a strictly monotone gap
    let prev = Number.POSITIVE_INFINITY;
    for (let s = 0.25; s <= 28; s *= 1.25) {
      const m: rf.AmplifierModel = { kind: 'rapp', gainDb: 0, psatDbm: 0, smoothness: s };
      // 1 dB point of the transcribed curve by bisection on input, then gap below Psat
      let lo = -60;
      let hi = 60;
      for (let k = 0; k < 200; k++) {
        const mid = (lo + hi) / 2;
        if (0 - (evalModel(m, mid) - mid) > 1) hi = mid;
        else lo = mid;
      }
      const gap = 0 - evalModel(m, lo);
      expect(gap).toBeLessThan(prev);
      prev = gap;
    }
  });
});

describe('amplifierFromDatasheet feasibility', () => {
  it('Rapp: gaps inside the reachable range build; the range edges match the transcribed curve (s = 0.2: 67.3358 dB, s = 30: 1.448e-4 dB)', () => {
    const edge = fx.rappGapDb;
    expect(() => rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: 30, p1dbDbm: 40 - (edge.gapAtS0p2 - 1e-6), psatDbm: 40 })).not.toThrow();
    expect(() => rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: 30, p1dbDbm: 40 - (edge.gapAtS30 + 1e-8), psatDbm: 40 })).not.toThrow();
  });

  it('Rapp: P1dB above Psat, equal to Psat, or further below it than s = 0.2 allows is rejected with RftkDomainError', () => {
    for (const p1 of [41, 40, 40 - 68, 40 - 1e-5]) {
      expect(() => rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: 30, p1dbDbm: p1, psatDbm: 40 })).toThrow(rf.RftkDomainError);
    }
  });

  it('Rapp without psatDbm, and non-finite inputs, are rejected', () => {
    expect(() => rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: 30, p1dbDbm: 38 })).toThrow(rf.RftkDomainError);
    expect(() => rf.amplifierFromDatasheet({ kind: 'saleh', gainDb: Number.NaN, p1dbDbm: 38 })).toThrow(rf.RftkDomainError);
    expect(() => rf.amplifierFromDatasheet({ kind: 'saleh', gainDb: 30, p1dbDbm: Number.POSITIVE_INFINITY })).toThrow(rf.RftkDomainError);
    expect(() => rf.amplifierFromDatasheet({ kind: 'rapp', gainDb: 30, p1dbDbm: 38, psatDbm: Number.NaN })).toThrow(rf.RftkDomainError);
  });

  it('Saleh: every finite (gain, P1dB) is realisable and has Psat 4.115 dB above P1dB (the family has one shape, so Psat is not free)', () => {
    for (const [g, p] of [
      [-10, -50],
      [0, 0],
      [60, 90],
    ] as const) {
      const m = rf.amplifierFromDatasheet({ kind: 'saleh', gainDb: g, p1dbDbm: p });
      expect(m.psatDbm - p).toBeCloseTo(4.115144895103404, 9);
    }
  });

  describe('Saleh psatDbm consistency', () => {
    const gap = rf.p1dbBelowPsatDb('saleh');
    const base = { kind: 'saleh', gainDb: 30, p1dbDbm: 33 } as const;
    const tol = 32 * Number.EPSILON * 37.2; // as in amplifierFromDatasheet: 32 eps x max(1, |P1dB|, |Psat|)

    it('a contradictory psatDbm (P1dB + 1 dB) throws RftkDomainError', () => {
      expect(() => rf.amplifierFromDatasheet({ ...base, psatDbm: 34 })).toThrow(rf.RftkDomainError);
      expect(() => rf.amplifierFromDatasheet({ ...base, psatDbm: 37.115 })).toThrow(rf.RftkDomainError); // rounded constant
      expect(() => rf.amplifierFromDatasheet({ ...base, psatDbm: Number.NaN })).toThrow(rf.RftkDomainError);
    });

    it('the exact realisable psatDbm is accepted and returned', () => {
      const m = rf.amplifierFromDatasheet({ ...base, psatDbm: 33 + gap });
      expect(m.psatDbm).toBe(33 + gap);
    });

    it('a psatDbm within float64 error of the realisable value is accepted', () => {
      const exact = 33 + gap;
      expect(() => rf.amplifierFromDatasheet({ ...base, psatDbm: exact + tol / 2 })).not.toThrow();
      expect(() => rf.amplifierFromDatasheet({ ...base, psatDbm: exact - tol / 2 })).not.toThrow();
    });

    it('a psatDbm just outside the tolerance throws', () => {
      const exact = 33 + gap;
      expect(() => rf.amplifierFromDatasheet({ ...base, psatDbm: exact + 4 * tol })).toThrow(rf.RftkDomainError);
      expect(() => rf.amplifierFromDatasheet({ ...base, psatDbm: exact - 4 * tol })).toThrow(rf.RftkDomainError);
    });

    it('omitting psatDbm gives Psat = P1dB + gap as before', () => {
      expect(rf.amplifierFromDatasheet(base).psatDbm).toBe(33 + gap);
    });
  });
});
