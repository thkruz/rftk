import { describe, expect, it } from 'vitest';
import {
  applyMatchedTone,
  applyTwoTones,
  cascadeTraces,
  createNetworkTrace,
  insertionLoss,
  insertionLossAt,
  readTouchstone,
  reflectionView,
  reflectionViewAt,
  twoPortSAt,
} from '../src';
import { c, expectComplexClose, fixture, forwardOnly, pair, REF, twoPort } from './helpers';

// Expected values: validation/reference/network-touchstone.py (NumPy, own Touchstone parser and S-parameter formulas).
const A = REF.analytic;
const CH = ['s11', 's21', 's12', 's22'] as const;

describe('Touchstone fixtures against the independent parser', () => {
  for (const [name, ref] of Object.entries(REF.fixtures)) {
    it(`reads ${name} to the reference values`, () => {
      const t = readTouchstone(fixture(name), ref.ports);
      expect(t.referenceOhms).toBe(ref.referenceOhms);
      expect([...t.frequenciesHz]).toEqual(ref.frequenciesHz);
      for (const ch of Object.keys(ref.channels)) {
        (ref.channels[ch] as [number, number][]).forEach((p, i) => {
          expectComplexClose((t.channels as any)[ch][i], p);
        });
      }
      expect(t.presentChannels.length).toBe(Object.keys(ref.channels).length);
    });
  }

  it('RI, MA and DB forms of the same network parse to the same complex values', () => {
    const ri = readTouchstone(fixture('asym-ri.s2p'), 2);
    for (const f of ['asym-ma.s2p', 'asym-db.s2p']) {
      const t = readTouchstone(fixture(f), 2);
      for (const ch of CH)
        (t.channels[ch] as any[]).forEach((v, i) => {
          expectComplexClose(v, (ri.channels[ch] as any[])[i], 1e-12);
        });
    }
  });

  it('reads the fixture in MHz as Hz and keeps the asymmetric channels apart', () => {
    const t = readTouchstone(fixture('asym-ri.s2p'), 2);
    expect([...t.frequenciesHz]).toEqual([1e7, 2e7, 3e7]);
    const ref = REF.analytic.asym;
    expectComplexClose(t.channels.s21?.[0] as any, ref.s21[0]);
    expectComplexClose(t.channels.s12?.[0] as any, ref.s12[0]);
    expect(Math.abs((t.channels.s12?.[0]?.re ?? 0) - (t.channels.s21?.[0]?.re ?? 0))).toBeGreaterThan(0.1);
    expectComplexClose(t.channels.s22?.[2] as any, ref.s22[2]);
    expectComplexClose(t.channels.s11?.[2] as any, ref.s11[2]);
  });
});

describe('analytical one-port and two-port cases', () => {
  const oneport = ['open', 'short', 'match', 'gamma_0p3_0p4', 'gamma_75_ohm_load'] as const;
  for (const name of oneport) {
    it(`reflection views of ${name}`, () => {
      const r = A[name];
      const v = reflectionView(pair(r.s11), 50);
      expect(v.magnitude).toBeCloseTo(r.magnitude, 14);
      if (r.returnLossDb === null) expect(v.returnLoss.kind).toBe('matched');
      else expect((v.returnLoss as any).db).toBeCloseTo(Math.abs(r.returnLossDb) === 0 ? 0 : r.returnLossDb, 12);
      if (r.swr === null) expect(v.swr.kind).toBe('infinite');
      else expect((v.swr as any).swr).toBeCloseTo(r.swr, 12);
      if (r.impedance === null) expect(v.impedance.kind).toBe('open');
      else expectComplexClose((v.impedance as any).ohms, r.impedance, 1e-12, 1e-12);
    });
  }
  it('open is infinite SWR, short is infinite SWR with zero ohm, match is SWR 1 and 50 ohm', () => {
    expect(reflectionView(c(1), 50).swr.kind).toBe('infinite');
    expect(reflectionView(c(-1), 50).swr.kind).toBe('infinite');
    expect(reflectionView(c(-1), 50).impedance).toEqual({ kind: 'value', ohms: { re: 0, im: 0 } });
    expect(reflectionView(c(0), 50).swr).toEqual({ kind: 'value', swr: 1 });
    expect((reflectionView(c(0), 50).impedance as any).ohms.re).toBe(50);
  });
  it('uses the stated reference impedance', () => {
    const r = A.z0_75;
    expectComplexClose((reflectionView(pair(r.s11), 75).impedance as any).ohms, r.impedance, 1e-12, 1e-12);
  });
  it('asymmetric network views at each sample', () => {
    const t = readTouchstone(fixture('asym-ri.s2p'), 2);
    A.asym.frequenciesHz.forEach((f: number, i: number) => {
      const v = reflectionViewAt(t, f);
      expect((v.swr as any).swr).toBeCloseTo(A.asym.views[i].swr, 10);
      expect((v.returnLoss as any).db).toBeCloseTo(A.asym.views[i].returnLossDb, 10);
      expectComplexClose((v.impedance as any).ohms, A.asym.views[i].impedance, 1e-11, 1e-11);
      expect((insertionLossAt(t, f) as any).db).toBeCloseTo(A.asym.insertionLossDb[i], 11);
    });
  });
  for (const L of [10, 30]) {
    it(`matched ${L} dB pad`, () => {
      const p = A[`pad_${L}`];
      const t = twoPort([1e6, 2e6], { s11: pair(p.s11), s21: pair(p.s21), s12: pair(p.s12), s22: pair(p.s22) });
      expect((insertionLossAt(t, 2e6) as any).db).toBeCloseTo(L, 12);
      expect(applyMatchedTone(t, { frequencyHz: 1e6, inputDbm: -20 })).toMatchObject({ kind: 'value' });
      expect((applyMatchedTone(t, { frequencyHz: 1e6, inputDbm: -20 }) as any).outputDbm).toBeCloseTo(-20 - L, 12);
    });
  }
  it('ideal through has 0 dB insertion loss and passes the level unchanged', () => {
    const t = twoPort([1e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) });
    expect(insertionLossAt(t, 1e6)).toEqual({ kind: 'value', db: -0 });
    expect((applyMatchedTone(t, { frequencyHz: 1e6, inputDbm: -17.5 }) as any).outputDbm).toBe(-17.5);
  });
  it('series impedance two-port', () => {
    const r = A.series_z;
    const t = twoPort([5e6], { s11: pair(r.s11), s21: pair(r.s21), s12: pair(r.s12), s22: pair(r.s22) });
    expect((insertionLossAt(t, 5e6) as any).db).toBeCloseTo(r.insertionLossDb, 12);
  });
});

describe('worked two-tone example', () => {
  it('wanted tone 2 dB weaker, ratio improves by 30 dB', () => {
    const w = A.two_tone;
    const t = createNetworkTrace({
      frequenciesHz: [10e6, 20e6],
      referenceOhms: 50,
      portCount: 2,
      presentChannels: ['s11', 's21'],
      channels: { s11: [c(0), c(0)], s21: [pair(w.wantedS21), pair(w.interfererS21)] },
    });
    const r = applyTwoTones(t, { wantedHz: 10e6, wantedDbm: -30, interfererHz: 20e6, interfererDbm: -30 });
    expect((r.wanted as any).outputDbm).toBeCloseTo(w.wantedOutDbm, 11);
    expect((r.interferer as any).outputDbm).toBeCloseTo(w.interfererOutDbm, 11);
    expect((r.wanted as any).gainDb).toBeCloseTo(-2, 11);
    expect((r.wanted as any).outputDbm).toBeLessThan(-30);
    expect(r.wantedToInterfererRatioChange.kind).toBe('value');
    expect((r.wantedToInterfererRatioChange as any).db).toBeCloseTo(w.ratioChangeDb, 11);
  });
});

describe('bridge and cascade against the NumPy ABCD product', () => {
  const asym = readTouchstone(fixture('asym-ri.s2p'), 2, { measuredChannels: ['s11', 's21', 's12', 's22'] });
  it('twoPortSAt returns the four channels unswapped', () => {
    const s = twoPortSAt(asym, 2e7);
    expectComplexClose(s.s11, A.asym.s11[1]);
    expectComplexClose(s.s21, A.asym.s21[1]);
    expectComplexClose(s.s12, A.asym.s12[1]);
    expectComplexClose(s.s22, A.asym.s22[1]);
  });
  it('cascade of the asymmetric trace with a series impedance', () => {
    const z = A.series_z;
    const second = twoPort([1e7, 2e7, 3e7], { s11: pair(z.s11), s21: pair(z.s21), s12: pair(z.s12), s22: pair(z.s22) });
    const out = cascadeTraces(asym, second);
    A.cascade_asym_then_series_z.forEach((e: any, i: number) => {
      for (const ch of CH) expectComplexClose((out.channels[ch] as any)[i], e[ch], 1e-11, 1e-13);
    });
  });
  it('is a documented unit: forward-only still has a single-channel insertion loss', () => {
    expect(insertionLoss(c(0.5)).kind).toBe('value');
    expect(forwardOnly([1e6], c(0), c(0.5)).presentChannels).toEqual(['s11', 's21']);
  });
});
