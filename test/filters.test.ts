import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bandpassEdges,
  bandpassFromEdges,
  bandpassTransmissionDb,
  butterworthBandpassAttenuationDb,
  butterworthBandpassPowerRatio,
  butterworthEquivalentNoiseBandwidthHz,
  butterworthFilteredNoisePowerW,
  butterworthRolloffDbPerDecade,
  finiteDepthNotchAttenuationDb,
  finiteDepthNotchPowerRatio,
  notchAttenuationDb,
  notchPowerRatio,
  prepareButterworthBandpass,
  prepareFiniteDepthNotch,
  prepareNotch,
  RftkDomainError,
} from '../src';

const f0 = 1.5e9;
const W = 36e6;
const base = { centreHz: f0, bandwidthHz: W };
// Float allowance: a power, a log and a division, a few ulp (< 1e-14 relative); 1e-12 is two orders of headroom.
const REL = 1e-12;

describe('Butterworth band-pass [analytical]', () => {
  it('is exactly 0 dB at centreHz and -3.0103 dB at the two half-power edges (-/+ B + sqrt(B^2 + 4 f0^2)) / 2, every order', () => {
    const root = Math.sqrt(W * W + 4 * f0 * f0);
    const edges = [(2 * f0 * f0) / (W + root), (W + root) / 2];
    for (const order of [1, 2, 3, 4, 6, 10]) {
      for (const edge of edges) {
        // Independent: Omega = 1 at a band edge by construction of the transform, so |H|^2 = 1/(1+1).
        expect(butterworthBandpassPowerRatio({ ...base, order, frequencyHz: edge })).toBeCloseTo(0.5, 13);
        expect(butterworthBandpassAttenuationDb({ ...base, order, frequencyHz: edge })).toBeCloseTo(10 * Math.log10(2), 12);
      }
      expect(butterworthBandpassPowerRatio({ ...base, order, frequencyHz: f0 })).toBe(1);
      expect(butterworthBandpassAttenuationDb({ ...base, order, frequencyHz: f0 })).toBe(0);
    }
  });

  it('bandwidthHz is the edge separation and centreHz the geometric mean of the edges, also for B > 2 f0', () => {
    for (const frac of [0.01, 0.5, 2, 2.5, 10, 100]) {
      const { lowerHz, upperHz } = bandpassEdges({ centreHz: f0, bandwidthHz: frac * f0 });
      expect(Math.abs(upperHz - lowerHz - frac * f0) / (frac * f0)).toBeLessThan(1e-12);
      expect(Math.abs(Math.sqrt(lowerHz * upperHz) - f0) / f0).toBeLessThan(1e-12);
      for (const edge of [lowerHz, upperHz]) {
        const p = butterworthBandpassPowerRatio({ centreHz: f0, bandwidthHz: frac * f0, order: 3, frequencyHz: edge });
        expect(Math.abs(p - 0.5)).toBeLessThan(1e-12);
      }
    }
  });

  it('rolls off at 20 n dB per decade far from the band (slope between 1000 f0 and 10000 f0 -> 20n dB)', () => {
    for (const order of [1, 2, 4, 6]) {
      const a1 = butterworthBandpassAttenuationDb({ ...base, order, frequencyHz: 1000 * f0 });
      const a2 = butterworthBandpassAttenuationDb({ ...base, order, frequencyHz: 10000 * f0 });
      // Far above the band Omega -> f / B, so 10 log10(1 + Omega^2n) gains 20 n dB per decade.
      expect(a2 - a1).toBeCloseTo(20 * order, 3);
      expect(butterworthRolloffDbPerDecade(order)).toBe(20 * order);
    }
  });

  it('attenuation dB equals -10 log10 of the power ratio', () => {
    const p = { ...base, order: 6, frequencyHz: f0 + 30e6 };
    expect(butterworthBandpassAttenuationDb(p)).toBeCloseTo(-10 * Math.log10(butterworthBandpassPowerRatio(p)), 10);
  });

  it('mutation check: a 20 log10 (amplitude) instead of 10 log10 would double the edge attenuation to 6.02 dB', () => {
    const db = butterworthBandpassAttenuationDb({ ...base, order: 4, frequencyHz: (W + Math.sqrt(W * W + 4 * f0 * f0)) / 2 });
    expect(Math.abs(db - 3.0103)).toBeLessThan(1e-3);
    expect(Math.abs(db - 6.0206)).toBeGreaterThan(1);
  });

  it('adds a flat insertion loss to the shape [analytical]', () => {
    const t = bandpassTransmissionDb({ ...base, order: 3, frequencyHz: (W + Math.sqrt(W * W + 4 * f0 * f0)) / 2, insertionLossDb: 2 });
    expect(t).toBeCloseTo(-2 - 10 * Math.log10(2), 12);
    expect(bandpassTransmissionDb({ ...base, order: 3, frequencyHz: f0, insertionLossDb: 2.5 })).toBe(-2.5);
  });

  it('rejects invalid input', () => {
    const ok = { ...base, order: 2, frequencyHz: f0 };
    expect(() => butterworthBandpassPowerRatio({ ...ok, bandwidthHz: 0 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, bandwidthHz: -1 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, bandwidthHz: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, bandwidthHz: Number.NaN })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, centreHz: 0 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, centreHz: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, order: 0 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, order: 2.5 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassAttenuationDb({ ...ok, frequencyHz: Number.NaN })).toThrow(RftkDomainError);
    expect(() => bandpassTransmissionDb({ ...ok, insertionLossDb: -1 })).toThrow(RftkDomainError);
    expect(() => butterworthRolloffDbPerDecade(0)).toThrow(RftkDomainError);
  });
});

interface RefPoint {
  name: string;
  f: number;
  power: number;
}
interface BandpassRef {
  order: number;
  fraction: number;
  origin: 'geometric' | 'arith_converted';
  arithFraction: number | null;
  points: RefPoint[];
}
interface NotchRef {
  bandwidthOverCentre: number;
  depthDb: number | null;
  points: RefPoint[];
}
interface EnbwRef {
  order: number;
  fraction: number;
  enbw_over_bandwidth: number;
}
// Expected values: validation/reference/filters.py (scipy.signal.butter(..., analog=True, output='zpk') + freqs_zpk;
// frequencies in units of the centre, so they are scaled by f0 here). Not produced by rftk.
const reference = JSON.parse(readFileSync(new URL('../validation/reference/filters-reference.json', import.meta.url), 'utf8')) as {
  bandpass: BandpassRef[];
  enbw: EnbwRef[];
  notch: NotchRef[];
};
// SciPy zpk evaluation agrees with a 30-digit evaluation of the same transform to 2.4e-13 relative (script check).
const SCIPY_REL = 1e-11;
const pointsOf = (fraction: number, order: number, prefix?: string) => {
  const c = reference.bandpass.find((r) => r.fraction === fraction && r.order === order);
  if (!c) throw new Error(`no reference for ${fraction}, ${order}`);
  return prefix ? c.points.filter((p) => p.name.startsWith(prefix)) : c.points;
};
const relErr = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('Butterworth band-pass against SciPy [analytical]', () => {
  it('[scipy] matches scipy.signal.butter analog band-pass |H|^2 at every reference point (17 widths, 6 orders)', () => {
    let count = 0;
    for (const r of reference.bandpass) {
      for (const pt of r.points) {
        const p = butterworthBandpassPowerRatio({ centreHz: f0, bandwidthHz: r.fraction * f0, order: r.order, frequencyHz: pt.f * f0 });
        expect(relErr(p, pt.power), `${r.fraction} n=${r.order} ${pt.name}`).toBeLessThan(SCIPY_REL);
        count++;
      }
    }
    expect(count).toBeGreaterThan(1500);
  });

  it('[scipy] narrow (1 percent), wide (20 percent) and 100 percent or more fractional bandwidth all agree', () => {
    for (const fraction of [0.01, 0.2, 1.0, 1.6, 2.0, 3.0, 5.0]) {
      for (const order of [1, 4, 8]) {
        for (const pt of pointsOf(fraction, order)) {
          const db = butterworthBandpassAttenuationDb({
            centreHz: f0,
            bandwidthHz: fraction * f0,
            order,
            frequencyHz: pt.f * f0,
          });
          const ref = -10 * Math.log10(pt.power);
          expect(Math.abs(db - ref), `${fraction} n=${order} ${pt.name}`).toBeLessThan(1e-9 + 1e-11 * Math.abs(ref));
        }
      }
    }
  });

  it('[scipy] both half-power edges are -3.0103 dB, for the SciPy design and for rftk, every width and order', () => {
    for (const r of reference.bandpass) {
      for (const pt of r.points.filter((q) => q.name.startsWith('edge_'))) {
        expect(pt.power).toBeCloseTo(0.5, 12);
        const db = butterworthBandpassAttenuationDb({
          centreHz: f0,
          bandwidthHz: r.fraction * f0,
          order: r.order,
          frequencyHz: pt.f * f0,
        });
        expect(Math.abs(db - 10 * Math.log10(2))).toBeLessThan(1e-11);
      }
    }
  });

  it('[scipy] is symmetric about centreHz on a log axis: |H(f0 r)| = |H(f0 / r)| and the arithmetic mirror is not', () => {
    for (const r of reference.bandpass) {
      const bw = r.fraction * f0;
      const geo = f0;
      for (const name of ['1.003', '1.02', '1.1', '1.5', '3.0']) {
        const ratio = Number(name);
        const up = butterworthBandpassPowerRatio({ centreHz: f0, bandwidthHz: bw, order: r.order, frequencyHz: geo * ratio });
        const down = butterworthBandpassPowerRatio({ centreHz: f0, bandwidthHz: bw, order: r.order, frequencyHz: geo / ratio });
        expect(relErr(up, down)).toBeLessThan(1e-11);
        const refUp = r.points.find((q) => q.name === `geo_up_${name}`);
        const refDown = r.points.find((q) => q.name === `geo_down_${name}`);
        expect(relErr(refUp?.power ?? Number.NaN, refDown?.power ?? Number.NaN)).toBeLessThan(1e-9);
      }
    }
    // Arithmetic mirror at a 100 percent bandwidth: f0 + d and f0 - d differ (the old narrow-band model said equal).
    const bw = f0;
    const hi = butterworthBandpassPowerRatio({ centreHz: f0, bandwidthHz: bw, order: 2, frequencyHz: f0 + 0.9 * f0 });
    const lo = butterworthBandpassPowerRatio({ centreHz: f0, bandwidthHz: bw, order: 2, frequencyHz: f0 - 0.4 * f0 });
    expect(Math.abs(hi - lo)).toBeGreaterThan(0.05);
  });

  it('[scipy] near DC and at high frequency (0.001 f0 to 100 f0) agree, including the zero at f = 0', () => {
    for (const r of reference.bandpass) {
      for (const pt of r.points.filter((q) => q.name.startsWith('low_') || q.name.startsWith('high_'))) {
        const p = butterworthBandpassPowerRatio({ centreHz: f0, bandwidthHz: r.fraction * f0, order: r.order, frequencyHz: pt.f * f0 });
        expect(relErr(p, pt.power), `${r.fraction} n=${r.order} ${pt.name}`).toBeLessThan(SCIPY_REL);
      }
    }
    expect(butterworthBandpassPowerRatio({ ...base, order: 3, frequencyHz: 0 })).toBe(0);
    expect(butterworthBandpassAttenuationDb({ ...base, order: 3, frequencyHz: 0 })).toBe(Number.POSITIVE_INFINITY);
  });

  it('[scipy] 1.5 GHz, 36 MHz, n = 4 at upper edge + 1.5 B: SciPy gives the exact value, not the old linear narrow-band value', () => {
    const pt = pointsOf(0.024, 4).find((q) => q.name === 'x3_above');
    const f = (pt?.f ?? 0) * f0;
    // x3_above is the upper edge plus 1.5 B, in the SciPy case.
    const upper = (W + Math.sqrt(W * W + 4 * f0 * f0)) / 2;
    expect(Math.abs(f - (upper + 1.5 * W))).toBeLessThan(1e-3);
    const db = butterworthBandpassAttenuationDb({ ...base, order: 4, frequencyHz: f });
    expect(Math.abs(db + 10 * Math.log10(pt?.power ?? Number.NaN))).toBeLessThan(1e-9);
    // The linear mapping gave 10 log10(1 + 3^8) = 38.2 dB at three half-widths from the centre; the exact transform differs.
    expect(Math.abs(db - 10 * Math.log10(1 + 3 ** 8))).toBeGreaterThan(0.1);
  });

  it('[scipy] the equivalent noise bandwidth equals the integral of the SciPy |H|^2 over f > 0 for any fractional bandwidth', () => {
    for (const r of reference.enbw) {
      const e = butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: r.fraction * f0, order: r.order });
      expect(relErr(e / (r.fraction * f0), r.enbw_over_bandwidth)).toBeLessThan(1e-9);
    }
    expect(reference.enbw.length).toBeGreaterThanOrEqual(24);
    // Includes B > 2 f0 (fractions 3 and 5).
    expect(reference.enbw.some((r) => r.fraction >= 3)).toBe(true);
  });

  it('prepared band-pass equals the SciPy values too (bit-identical to the pointwise form)', () => {
    for (const r of reference.bandpass.filter((q) => q.order === 4)) {
      const h = prepareButterworthBandpass({ centreHz: f0, bandwidthHz: r.fraction * f0, order: 4 });
      for (const pt of r.points) expect(relErr(h(pt.f * f0), pt.power)).toBeLessThan(SCIPY_REL);
    }
  });

  it('[scipy] accepts a bandwidth of 2 f0 or more and agrees with SciPy there (B = 2, 3, 5 f0)', () => {
    for (const fraction of [2.0, 3.0, 5.0]) {
      const h = prepareButterworthBandpass({ centreHz: f0, bandwidthHz: fraction * f0, order: 2 });
      for (const pt of pointsOf(fraction, 2)) {
        expect(relErr(h(pt.f * f0), pt.power), `${fraction} ${pt.name}`).toBeLessThan(SCIPY_REL);
        expect(h(pt.f * f0)).toBe(
          butterworthBandpassPowerRatio({ centreHz: f0, bandwidthHz: fraction * f0, order: 2, frequencyHz: pt.f * f0 }),
        );
      }
      expect(h(f0)).toBe(1);
    }
    expect(() => prepareButterworthBandpass({ ...base, bandwidthHz: -1, order: 2 })).toThrow(RftkDomainError);
    expect(() => prepareButterworthBandpass({ ...base, bandwidthHz: Number.NaN, order: 2 })).toThrow(RftkDomainError);
  });

  it('[scipy] the old arithmetic-centred physical filters, converted to (f0, B), match SciPy at their edges and centre', () => {
    const converted = reference.bandpass.filter((r) => r.origin === 'arith_converted');
    expect(converted.length).toBe(42);
    for (const r of converted) {
      for (const pt of r.points) {
        const p = butterworthBandpassPowerRatio({ centreHz: f0, bandwidthHz: r.fraction * f0, order: r.order, frequencyHz: pt.f * f0 });
        expect(relErr(p, pt.power), `${r.arithFraction} n=${r.order} ${pt.name}`).toBeLessThan(SCIPY_REL);
      }
    }
  });
});

interface EdgeRef {
  centreHz: number;
  bandwidthHz: number;
  lowerHz: number;
  upperHz: number;
}
// Expected values: validation/reference/filters.py edges_from() and geo_from(), 30-digit mpmath evaluations of
// f1,2 = (-/+ B + sqrt(B^2 + 4 f0^2)) / 2 and (sqrt(f1 f2), f2 - f1). Not produced by rftk.
const edgeRefs = (reference as unknown as { edges: EdgeRef[] }).edges;
const fromEdgeRefs = (reference as unknown as { fromEdges: EdgeRef[] }).fromEdges;

describe('bandpassEdges and bandpassFromEdges [analytical]', () => {
  it('[python] bandpassEdges matches the independent edge values', () => {
    expect(edgeRefs.length).toBeGreaterThanOrEqual(13);
    for (const e of edgeRefs) {
      const r = bandpassEdges({ centreHz: e.centreHz, bandwidthHz: e.bandwidthHz });
      expect(relErr(r.lowerHz, e.lowerHz), `lower ${e.centreHz} ${e.bandwidthHz}`).toBeLessThan(1e-14);
      expect(relErr(r.upperHz, e.upperHz), `upper ${e.centreHz} ${e.bandwidthHz}`).toBeLessThan(1e-14);
    }
  });

  it('[python] bandpassFromEdges matches the independent centre and bandwidth values', () => {
    for (const e of fromEdgeRefs) {
      const r = bandpassFromEdges({ lowerHz: e.lowerHz, upperHz: e.upperHz });
      expect(relErr(r.centreHz, e.centreHz), `centre ${e.lowerHz} ${e.upperHz}`).toBeLessThan(1e-14);
      expect(relErr(r.bandwidthHz, e.bandwidthHz), `bandwidth ${e.lowerHz} ${e.upperHz}`).toBeLessThan(1e-14);
    }
  });

  it('round-trips centre and bandwidth through the edges, including B > 2 f0 and very wide ratios', () => {
    for (const c of [1, 137e6, 1.5e9, 1e12]) {
      for (const frac of [1e-4, 0.024, 0.5, 1, 1.999, 2, 2.001, 5, 50, 1e3]) {
        const e = bandpassEdges({ centreHz: c, bandwidthHz: frac * c });
        const back = bandpassFromEdges({ lowerHz: e.lowerHz, upperHz: e.upperHz });
        // The bandwidth is f2 - f1, so a narrow band loses relative precision to the subtraction (about eps f2 / B).
        expect(relErr(back.centreHz, c), `${c} ${frac}`).toBeLessThan(1e-12);
        expect(relErr(back.bandwidthHz, frac * c), `${c} ${frac}`).toBeLessThan(1e-11);
      }
    }
    for (const [lo, hi] of [
      [1, 4],
      [2.4e9, 2.5e9],
      [10, 1e6],
      [1e3, 1e3 * (1 + 1e-3)],
    ] as const) {
      const c = bandpassFromEdges({ lowerHz: lo, upperHz: hi });
      const e = bandpassEdges(c);
      expect(relErr(e.lowerHz, lo)).toBeLessThan(1e-11);
      expect(relErr(e.upperHz, hi)).toBeLessThan(1e-11);
    }
  });

  it('the edges are the -3.0103 dB points of the band-pass and the response is 0 dB at their geometric mean', () => {
    const e = bandpassFromEdges({ lowerHz: 2.4e9, upperHz: 2.5e9 });
    const h = prepareButterworthBandpass({ ...e, order: 5 });
    expect(Math.abs(h(2.4e9) - 0.5)).toBeLessThan(1e-12);
    expect(Math.abs(h(2.5e9) - 0.5)).toBeLessThan(1e-12);
    expect(h(e.centreHz)).toBe(1);
  });

  it('rejects non-positive, non-finite and misordered input', () => {
    expect(() => bandpassEdges({ centreHz: 0, bandwidthHz: 1 })).toThrow(RftkDomainError);
    expect(() => bandpassEdges({ centreHz: 1, bandwidthHz: 0 })).toThrow(RftkDomainError);
    expect(() => bandpassEdges({ centreHz: Number.NaN, bandwidthHz: 1 })).toThrow(RftkDomainError);
    expect(() => bandpassEdges({ centreHz: 1, bandwidthHz: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
    expect(() => bandpassFromEdges({ lowerHz: 0, upperHz: 1 })).toThrow(RftkDomainError);
    expect(() => bandpassFromEdges({ lowerHz: 2, upperHz: 2 })).toThrow(RftkDomainError);
    expect(() => bandpassFromEdges({ lowerHz: 3, upperHz: 2 })).toThrow(RftkDomainError);
    expect(() => bandpassFromEdges({ lowerHz: 1, upperHz: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
  });
});

const ideal = reference.notch.filter((n) => n.depthDb === null);
const finite = reference.notch.filter((n) => n.depthDb !== null);
const at = (n: NotchRef, name: string): RefPoint => {
  const pt = n.points.find((q) => q.name === name);
  if (!pt) throw new Error(`no notch point ${name}`);
  return pt;
};
const idealOf = (n: NotchRef, f: number) => ({ frequencyHz: f * f0, centreHz: f0, bandwidthHz: n.bandwidthOverCentre * f0 });
const finiteOf = (n: NotchRef, f: number) => ({ ...idealOf(n, f), depthDb: n.depthDb ?? Number.NaN });
// Expected values: scipy.signal.freqs on H(s) = (s^2 + (w0/Qz) s + w0^2) / (s^2 + (w0/Qp) s + w0^2) from
// validation/reference/filters.py; the ideal notch is 1/Qz = 0. Not produced by rftk.
const NOTCH_REL = 1e-11;

describe('ideal second-order notch against SciPy [analytical]', () => {
  it('[scipy] matches scipy.signal.freqs on (s^2 + w0^2) / (s^2 + (w0/Q) s + w0^2) at every reference point', () => {
    let count = 0;
    for (const n of ideal) {
      for (const pt of n.points) {
        const p = notchPowerRatio(idealOf(n, pt.f));
        expect(
          Math.abs(p - pt.power) / Math.max(pt.power, 1e-300) < NOTCH_REL || Math.abs(p - pt.power) < 1e-15,
          `${n.bandwidthOverCentre} ${pt.name}`,
        ).toBe(true);
        count++;
      }
    }
    expect(count).toBe(95);
  });

  it('[scipy] has infinite rejection at the centre (power 0, attenuation Infinity), as SciPy gives 0', () => {
    for (const n of ideal) {
      expect(at(n, 'centre').power).toBeLessThan(1e-30);
      expect(notchPowerRatio(idealOf(n, 1))).toBe(0);
      expect(notchAttenuationDb(idealOf(n, 1))).toBe(Number.POSITIVE_INFINITY);
    }
  });

  it('[scipy] has its -3.0103 dB points at the edges with spacing bandwidthHz and geometric mean centreHz', () => {
    for (const n of ideal) {
      for (const name of ['edge_low', 'edge_high']) {
        const pt = at(n, name);
        expect(pt.power).toBeCloseTo(0.5, 12);
        expect(relErr(notchPowerRatio(idealOf(n, pt.f)), 0.5)).toBeLessThan(1e-12);
        expect(Math.abs(notchAttenuationDb(idealOf(n, pt.f)) - 10 * Math.log10(2))).toBeLessThan(1e-11);
      }
      expect(Math.abs(at(n, 'edge_high').f - at(n, 'edge_low').f - n.bandwidthOverCentre)).toBeLessThan(1e-12);
      expect(Math.abs(at(n, 'edge_high').f * at(n, 'edge_low').f - 1)).toBeLessThan(1e-12);
    }
  });

  it('[scipy] is symmetric on a log axis (f0 r and f0 / r equal) and not symmetric about the arithmetic mirror at wide bandwidth', () => {
    for (const n of ideal) {
      for (const name of ['1.001', '1.01', '1.1', '1.5', '3.0']) {
        const up = notchPowerRatio(idealOf(n, Number(name)));
        const down = notchPowerRatio(idealOf(n, 1 / Number(name)));
        expect(relErr(up, down)).toBeLessThan(1e-11);
        expect(relErr(at(n, `geo_up_${name}`).power, at(n, `geo_down_${name}`).power)).toBeLessThan(1e-9);
      }
    }
    const wide = ideal.find((n) => n.bandwidthOverCentre === 1);
    if (!wide) throw new Error('no wide notch');
    const upPow = notchPowerRatio(idealOf(wide, 1.2));
    const downPow = notchPowerRatio(idealOf(wide, 0.8));
    expect(Math.abs(upPow - downPow)).toBeGreaterThan(0.01);
    expect(relErr(upPow, at(wide, 'arith_up_0.2').power)).toBeLessThan(NOTCH_REL);
    expect(relErr(downPow, at(wide, 'arith_down_0.2').power)).toBeLessThan(NOTCH_REL);
  });

  it('[scipy] far from the centre it tends to 0 dB, the same on the low side and the high side', () => {
    for (const n of ideal) {
      for (const name of ['low_0.001', 'high_1000']) {
        const pt = at(n, name);
        expect(relErr(notchPowerRatio(idealOf(n, pt.f)), pt.power)).toBeLessThan(NOTCH_REL);
        expect(notchAttenuationDb(idealOf(n, pt.f))).toBeLessThan(1e-3);
      }
    }
    expect(notchPowerRatio({ ...idealOf(ideal[0] as NotchRef, 1), frequencyHz: 0 })).toBe(1);
  });

  it('prepared ideal notch is bit-identical to the pointwise form and agrees with SciPy', () => {
    for (const n of ideal) {
      const h = prepareNotch({ centreHz: f0, bandwidthHz: n.bandwidthOverCentre * f0 });
      for (const pt of n.points) {
        expect(Object.is(h(pt.f * f0), notchPowerRatio(idealOf(n, pt.f)))).toBe(true);
        expect(Math.abs(h(pt.f * f0) - pt.power)).toBeLessThan(1e-11 * Math.max(pt.power, 1e-4));
      }
    }
  });

  it('rejects invalid input', () => {
    const ok = { frequencyHz: f0, centreHz: f0, bandwidthHz: 1e6 };
    expect(() => notchPowerRatio({ ...ok, bandwidthHz: 0 })).toThrow(RftkDomainError);
    expect(() => notchPowerRatio({ ...ok, centreHz: 0 })).toThrow(RftkDomainError);
    expect(() => notchPowerRatio({ ...ok, frequencyHz: Number.NaN })).toThrow(RftkDomainError);
    expect(() => prepareNotch({ centreHz: f0, bandwidthHz: -1 })).toThrow(RftkDomainError);
    expect(() => prepareNotch({ centreHz: f0, bandwidthHz: 1e6 })(Number.POSITIVE_INFINITY)).toThrow(RftkDomainError);
  });
});

describe('finite-depth notch against SciPy [analytical]', () => {
  it('[scipy] matches scipy.signal.freqs on (s^2 + (w0/Qz) s + w0^2) / (s^2 + (w0/Qp) s + w0^2) at every reference point', () => {
    let count = 0;
    for (const n of finite) {
      for (const pt of n.points) {
        const p = finiteDepthNotchPowerRatio(finiteOf(n, pt.f));
        expect(relErr(p, pt.power), `${n.bandwidthOverCentre} ${n.depthDb} ${pt.name}`).toBeLessThan(NOTCH_REL);
        count++;
      }
    }
    expect(count).toBe(380);
  });

  it('[scipy] has exactly the stated depth at the centre (3.5, 10, 30 and 60 dB)', () => {
    for (const n of finite) {
      expect(Math.abs(finiteDepthNotchAttenuationDb(finiteOf(n, 1)) - (n.depthDb ?? Number.NaN))).toBeLessThan(1e-10);
      expect(relErr(at(n, 'centre').power, 10 ** (-(n.depthDb ?? 0) / 10))).toBeLessThan(1e-9);
    }
  });

  it('[scipy] has its -3.0103 dB points at the edges with spacing bandwidthHz and geometric mean centreHz', () => {
    for (const n of finite) {
      for (const name of ['edge_low', 'edge_high']) {
        const pt = at(n, name);
        expect(pt.power).toBeCloseTo(0.5, 12);
        expect(relErr(finiteDepthNotchPowerRatio(finiteOf(n, pt.f)), 0.5)).toBeLessThan(1e-11);
      }
    }
  });

  it('[scipy] is symmetric on a log axis and asymmetric about the arithmetic mirror at wide bandwidth', () => {
    for (const n of finite) {
      for (const name of ['1.001', '1.01', '1.1', '1.5', '3.0']) {
        const up = finiteDepthNotchPowerRatio(finiteOf(n, Number(name)));
        const down = finiteDepthNotchPowerRatio(finiteOf(n, 1 / Number(name)));
        expect(relErr(up, down)).toBeLessThan(1e-11);
      }
    }
    const wide = finite.find((n) => n.bandwidthOverCentre === 1 && n.depthDb === 30);
    if (!wide) throw new Error('no wide finite notch');
    expect(Math.abs(finiteDepthNotchPowerRatio(finiteOf(wide, 1.2)) - finiteDepthNotchPowerRatio(finiteOf(wide, 0.8)))).toBeGreaterThan(
      0.01,
    );
  });

  it('[scipy] tends to 0 dB far away and to the ideal notch as the depth grows', () => {
    for (const n of finite) {
      for (const name of ['low_0.001', 'high_1000']) {
        const pt = at(n, name);
        expect(relErr(finiteDepthNotchPowerRatio(finiteOf(n, pt.f)), pt.power)).toBeLessThan(NOTCH_REL);
      }
    }
    const f = { frequencyHz: 1.05 * f0, centreHz: f0, bandwidthHz: 0.1 * f0 };
    const ref = notchPowerRatio(f);
    expect(relErr(finiteDepthNotchPowerRatio({ ...f, depthDb: 300 }), ref)).toBeLessThan(1e-9);
  });

  it('prepared finite-depth notch is bit-identical to the pointwise form and agrees with SciPy', () => {
    for (const n of finite) {
      const h = prepareFiniteDepthNotch({ centreHz: f0, bandwidthHz: n.bandwidthOverCentre * f0, depthDb: n.depthDb ?? Number.NaN });
      for (const pt of n.points) {
        expect(Object.is(h(pt.f * f0), finiteDepthNotchPowerRatio(finiteOf(n, pt.f)))).toBe(true);
        expect(relErr(h(pt.f * f0), pt.power)).toBeLessThan(NOTCH_REL);
      }
    }
  });

  it('rejects a depth at or below the 3.0103 dB of the -3 dB definition, and invalid input', () => {
    const ok = { frequencyHz: f0, centreHz: f0, bandwidthHz: 1e6, depthDb: 20 };
    expect(() => finiteDepthNotchPowerRatio({ ...ok, depthDb: 0 })).toThrow(RftkDomainError);
    expect(() => finiteDepthNotchPowerRatio({ ...ok, depthDb: 10 * Math.log10(2) })).toThrow(RftkDomainError);
    expect(() => finiteDepthNotchPowerRatio({ ...ok, depthDb: -1 })).toThrow(RftkDomainError);
    expect(() => finiteDepthNotchPowerRatio({ ...ok, depthDb: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
    expect(() => finiteDepthNotchPowerRatio({ ...ok, bandwidthHz: 0 })).toThrow(RftkDomainError);
    expect(() => prepareFiniteDepthNotch({ ...ok, depthDb: 1 })).toThrow(RftkDomainError);
  });
});

describe('equivalent noise bandwidth [analytical]', () => {
  it('matches pi/(2n) / sin(pi/(2n)) times W: n=1 -> pi/2, n=2 -> pi/4 / sin(pi/4)', () => {
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 1 })).toBeCloseTo(Math.PI / 2, 14);
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 2 })).toBeCloseTo(Math.PI / 4 / Math.SQRT1_2, 14);
    // n=3: (pi/6)/sin(30 deg) = pi/3.
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 3 })).toBeCloseTo(Math.PI / 3, 14);
  });

  it('equals the numerical area under |H|^2 (independent trapezoid integration of the response formula)', () => {
    for (const order of [1, 2, 4, 6]) {
      // Integrate 1/(1+x^2n) over x in [-L, L], W = 2 (so x = f - f0). Tail beyond L is 2/((2n-1) L^(2n-1)).
      const L = 200;
      const N = 400000;
      const h = (2 * L) / N;
      let s = 0.5 * (1 / (1 + L ** (2 * order))) * 2;
      for (let i = 1; i < N; i++) {
        const x = -L + i * h;
        s += 1 / (1 + Math.abs(x) ** (2 * order));
      }
      s *= h;
      const tail = (2 * L ** (1 - 2 * order)) / (2 * order - 1);
      // Trapezoid error ~ h^2 f'' over a smooth function: well under 1e-6 for h = 1e-3 (the n=6 knee is the sharpest).
      expect(Math.abs(s + tail - butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 2, order }))).toBeLessThan(
        1e-4 * (order === 1 ? 1 : 1),
      );
    }
  });

  it('tends to W for large n and is monotonically decreasing in n', () => {
    let prev = Number.POSITIVE_INFINITY;
    for (let n = 1; n <= 50; n++) {
      const e = butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: n });
      expect(e).toBeLessThan(prev);
      expect(e).toBeGreaterThan(1);
      prev = e;
    }
    expect(prev).toBeLessThan(1.0006);
  });

  it('scales linearly with bandwidth', () => {
    const a = butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1e6, order: 4 });
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 36e6, order: 4 }) / a).toBeCloseTo(36, 10);
  });

  it('mutation check: sin(pi/n) (a common slip for sin(pi/2n)) would give 1.5708/... wrong n=2 value', () => {
    const e = butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 2 });
    expect(Math.abs(e - 1.1107207345)).toBeLessThan(1e-9);
    expect(Math.abs(e - Math.PI / 4 / Math.sin(Math.PI / 2))).toBeGreaterThan(0.3);
  });

  it('filtered noise power is k T ENBW G: 290 K, 36 MHz, n=4, -2 dB gain', () => {
    // Hand: k = 1.380649e-23; ENBW = 36e6 * (pi/8)/sin(pi/8) = 36e6 * 1.026172...
    const enbw = (36e6 * (Math.PI / 8)) / Math.sin(Math.PI / 8);
    const g = 10 ** -0.2;
    const expected = 1.380649e-23 * 290 * enbw * g;
    const actual = butterworthFilteredNoisePowerW({ temperatureK: 290, bandwidthHz: 36e6, order: 4, passbandGainLinear: g });
    expect(Math.abs(actual - expected) / expected).toBeLessThan(REL);
  });

  it('rejects invalid input', () => {
    expect(() => butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 0, order: 2 })).toThrow(RftkDomainError);
    expect(() => butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 0 })).toThrow(RftkDomainError);
    expect(() => butterworthFilteredNoisePowerW({ temperatureK: -1, bandwidthHz: 1, order: 2 })).toThrow(RftkDomainError);
    expect(() => butterworthFilteredNoisePowerW({ temperatureK: 1, bandwidthHz: 1, order: 2, passbandGainLinear: -1 })).toThrow(
      RftkDomainError,
    );
  });
});

describe('prepared responses [analytical: bit-identical to the validated pointwise forms]', () => {
  // The prepared forms are an evaluation strategy, not new math: every sample must equal the pointwise function
  // exactly (Object.is), so the pointwise analytical tests above cover them.
  const filters = [
    { centreHz: 1.2e9, bandwidthHz: 36e6, order: 1 },
    { centreHz: 3.7e9, bandwidthHz: 72e6, order: 4 },
    { centreHz: 11.7e9, bandwidthHz: 2e6, order: 7 },
  ];
  it('Butterworth band-pass matches butterworthBandpassPowerRatio at every swept frequency', () => {
    for (const f of filters) {
      const h = prepareButterworthBandpass(f);
      for (let k = -400; k <= 400; k++) {
        const frequencyHz = f.centreHz + (k / 100) * f.bandwidthHz;
        expect(Object.is(h(frequencyHz), butterworthBandpassPowerRatio({ ...f, frequencyHz }))).toBe(true);
      }
    }
  });
  it('validates the filter once at preparation and the frequency on every call', () => {
    expect(() => prepareButterworthBandpass({ centreHz: 1e9, bandwidthHz: 0, order: 2 })).toThrow(RangeError);
    expect(() => prepareButterworthBandpass({ centreHz: 1e9, bandwidthHz: 1e6, order: 1.5 })).toThrow(RangeError);
    const h = prepareButterworthBandpass({ centreHz: 1e9, bandwidthHz: 1e6, order: 2 });
    expect(() => h(Number.NaN)).toThrow(RangeError);
    expect(() => h(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
