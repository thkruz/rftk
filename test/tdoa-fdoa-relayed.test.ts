import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type KinematicState,
  RftkDomainError,
  relayedFdoaHz,
  relayedPathLengthM,
  relayedPathRateMPerS,
  relayedTdoaS,
  SPEED_OF_LIGHT_M_PER_S,
  tdoaS,
} from '../src/index';
import type { EvidenceClass } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('tdoa-fdoa-relayed');
afterAll(() => rec.flush());
function check(id: string, evidence: EvidenceClass, expected: number, actual: number, abs: number, unit: string, source: string): void {
  rec.check({
    caseId: id,
    model: 'PROP-TDOA-FDOA-RELAYED',
    output: id,
    unit,
    sourceId: source,
    edition: 'rftk-relayed@1',
    locator: id,
    inputKey: id,
    evidence,
    expected,
    actual,
    tol: { abs, why: 'double-precision evaluation against a 40-digit or hand-derived reference; abs bound as asserted in the test' },
  });
}
const MP = 'validation/reference/tdoa-fdoa-relayed-reference.json (mpmath, 40 digits)';

type V = [number, number, number];
type Case = {
  pe: V;
  ve: V;
  ps: V;
  vs: V;
  p1: V;
  v1: V;
  p2: V;
  v2: V;
  fUpHz: number;
  fDownHz: number;
  pathPrimaryM: string;
  pathAdjacentM: string;
  tdoaS: string;
  pathRatePrimary: string;
  pathRateAdjacent: string;
  fdoaHz: string;
};
const ref = JSON.parse(readFileSync(new URL('../validation/reference/tdoa-fdoa-relayed-reference.json', import.meta.url), 'utf8')) as {
  cases: Case[];
  cband: Case & { fdoaEqualHz: string };
};
const st = (p: V, v: V): KinematicState => ({ positionM: p, velocityMPerS: v });
const at = (s: KinematicState, t: number): V => [
  s.positionM[0] + s.velocityMPerS[0] * t,
  s.positionM[1] + s.velocityMPerS[1] * t,
  s.positionM[2] + s.velocityMPerS[2] * t,
];
const ZERO: V = [0, 0, 0];

describe('relayed (two-hop) TDOA / FDOA', () => {
  it('path length, TDOA, path rate and FDOA match the 40-digit evaluation with a numerical derivative (24 GEO and LEO relay geometries)', () => {
    for (const [i, c] of ref.cases.entries()) {
      const e = st(c.pe, c.ve);
      const s = st(c.ps, c.vs);
      const a = st(c.p1, c.v1);
      const b = st(c.p2, c.v2);
      const tdoaGot = relayedTdoaS({
        emitterPositionM: c.pe,
        primarySatPositionM: c.p1,
        adjacentSatPositionM: c.p2,
        stationPositionM: c.ps,
      });
      const fdoaGot = relayedFdoaHz({
        uplinkCarrierHz: c.fUpHz,
        downlinkCarrierHz: c.fDownHz,
        emitter: e,
        primarySat: a,
        adjacentSat: b,
        station: s,
      });
      expect(Math.abs(relayedPathLengthM(c.pe, c.p1, c.ps) - Number(c.pathPrimaryM)), `L1 ${i}`).toBeLessThan(1e-7);
      expect(Math.abs(relayedPathLengthM(c.pe, c.p2, c.ps) - Number(c.pathAdjacentM)), `L2 ${i}`).toBeLessThan(1e-7);
      expect(Math.abs(tdoaGot - Number(c.tdoaS)), `tdoa ${i}`).toBeLessThan(1e-15);
      expect(Math.abs(relayedPathRateMPerS(e, a, s) - Number(c.pathRatePrimary)), `rate1 ${i}`).toBeLessThan(1e-9);
      expect(Math.abs(relayedPathRateMPerS(e, b, s) - Number(c.pathRateAdjacent)), `rate2 ${i}`).toBeLessThan(1e-9);
      expect(Math.abs(fdoaGot - Number(c.fdoaHz)), `fdoa ${i}`).toBeLessThan(1e-6);
      check(`REF${i}-PATH-PRIMARY`, 'independent-benchmark', Number(c.pathPrimaryM), relayedPathLengthM(c.pe, c.p1, c.ps), 1e-7, 'm', MP);
      check(`REF${i}-PATH-ADJACENT`, 'independent-benchmark', Number(c.pathAdjacentM), relayedPathLengthM(c.pe, c.p2, c.ps), 1e-7, 'm', MP);
      check(`REF${i}-TDOA`, 'independent-benchmark', Number(c.tdoaS), tdoaGot, 1e-15, 's', MP);
      check(`REF${i}-RATE-PRIMARY`, 'independent-benchmark', Number(c.pathRatePrimary), relayedPathRateMPerS(e, a, s), 1e-9, 'm/s', MP);
      check(`REF${i}-RATE-ADJACENT`, 'independent-benchmark', Number(c.pathRateAdjacent), relayedPathRateMPerS(e, b, s), 1e-9, 'm/s', MP);
      check(`REF${i}-FDOA`, 'independent-benchmark', Number(c.fdoaHz), fdoaGot, 1e-6, 'Hz', MP);
    }
  });
  it('hand 3-4-5 geometry: emitter and station at the origin, relays at (3,4,0) and (5,12,0) Mm give paths 10 and 26 Mm', () => {
    expect(relayedPathLengthM(ZERO, [3e6, 4e6, 0], ZERO)).toBe(10e6);
    expect(relayedPathLengthM(ZERO, [5e6, 12e6, 0], ZERO)).toBe(26e6);
    const t = relayedTdoaS({
      emitterPositionM: ZERO,
      primarySatPositionM: [3e6, 4e6, 0],
      adjacentSatPositionM: [5e6, 12e6, 0],
      stationPositionM: ZERO,
    });
    expect(Math.abs(t - -16e6 / SPEED_OF_LIGHT_M_PER_S)).toBeLessThan(1e-17);
    check('HAND-345-PATH-PRIMARY', 'analytical-limit', 10e6, relayedPathLengthM(ZERO, [3e6, 4e6, 0], ZERO), 0, 'm', 'hand 3-4-5 geometry');
    check(
      'HAND-345-PATH-ADJACENT',
      'analytical-limit',
      26e6,
      relayedPathLengthM(ZERO, [5e6, 12e6, 0], ZERO),
      0,
      'm',
      'hand 3-4-5 geometry',
    );
    check('HAND-345-TDOA', 'analytical-limit', -16e6 / SPEED_OF_LIGHT_M_PER_S, t, 1e-17, 's', 'hand 3-4-5 geometry');
  });
  it('hand FDOA: primary relay closing at 7 km/s on both legs, adjacent relay tangential, 1 GHz carrier gives 14000 f0 / c', () => {
    const got = relayedFdoaHz({
      uplinkCarrierHz: 1e9,
      downlinkCarrierHz: 1e9,
      emitter: st(ZERO, ZERO),
      primarySat: st([1e6, 0, 0], [-7000, 0, 0]),
      adjacentSat: st([0, 1e6, 0], [7000, 0, 0]),
      station: st(ZERO, ZERO),
    });
    expect(Math.abs(got - (14000 * 1e9) / SPEED_OF_LIGHT_M_PER_S)).toBeLessThan(1e-9);
    check('HAND-FDOA', 'analytical-limit', (14000 * 1e9) / SPEED_OF_LIGHT_M_PER_S, got, 1e-9, 'Hz', 'hand derivation');
  });
  it('C-band GEO case (6 GHz up, 3.775 GHz down): FDOA matches the independent two-frequency mpmath value; equal frequencies reduce to the single-carrier result', () => {
    const c = ref.cband;
    const args = { emitter: st(c.pe, c.ve), primarySat: st(c.p1, c.v1), adjacentSat: st(c.p2, c.v2), station: st(c.ps, c.vs) };
    const got = relayedFdoaHz({ uplinkCarrierHz: c.fUpHz, downlinkCarrierHz: c.fDownHz, ...args });
    expect(Math.abs(got - Number(c.fdoaHz))).toBeLessThan(1e-6);
    expect(Math.abs(got - -69.17)).toBeLessThan(0.01);
    check('CBAND-GEO-FDOA', 'independent-benchmark', Number(c.fdoaHz), got, 1e-6, 'Hz', MP);
    const equal = relayedFdoaHz({ uplinkCarrierHz: c.fUpHz, downlinkCarrierHz: c.fUpHz, ...args });
    expect(Math.abs(equal - Number(c.fdoaEqualHz))).toBeLessThan(1e-6);
    check('CBAND-GEO-FDOA-EQUAL-FREQUENCY', 'independent-benchmark', Number(c.fdoaEqualHz), equal, 1e-6, 'Hz', MP);
  });
  it('[regression] limit: when both relays are equally far from the station the relayed TDOA equals the single-hop tdoaS', () => {
    const e: V = [1e6, -2e6, 1e6];
    const p: V = [3e6, 4e6, 0];
    const a: V = [0, 0, 5e6];
    const got = relayedTdoaS({ emitterPositionM: e, primarySatPositionM: p, adjacentSatPositionM: a, stationPositionM: ZERO });
    expect(Math.abs(got - tdoaS(e, p, a))).toBeLessThan(1e-17);
    check('LIMIT-SINGLE-HOP-TDOA', 'cross-edition-regression', tdoaS(e, p, a), got, 1e-17, 's', 'single-hop tdoaS limit');
  });
  it('[regression] FDOA equals -f0 times the central difference of the relayed TDOA over time (equations only, no analytic range rate)', () => {
    const e = st([6.1e6, 1.2e6, 0.6e6], [120, -40, 15]);
    const s = st([5.7e6, 2.2e6, 0.9e6], [0, 0, 0]);
    const p = st([3.5e7, 1.1e7, 2.0e6], [-900, 2500, 300]);
    const a = st([3.4e7, 1.3e7, 2.5e6], [1100, -1800, -200]);
    const f0 = 12e9;
    const h = 1e-2;
    const tdoa = (t: number): number =>
      relayedTdoaS({
        emitterPositionM: at(e, t),
        primarySatPositionM: at(p, t),
        adjacentSatPositionM: at(a, t),
        stationPositionM: at(s, t),
      });
    const numeric = (-f0 * (tdoa(h) - tdoa(-h))) / (2 * h);
    const analytic = relayedFdoaHz({ uplinkCarrierHz: f0, downlinkCarrierHz: f0, emitter: e, primarySat: p, adjacentSat: a, station: s });
    expect(Math.abs(analytic - numeric)).toBeLessThan(1e-3);
    check('FDOA-CENTRAL-DIFFERENCE', 'cross-edition-regression', numeric, analytic, 1e-3, 'Hz', 'central difference of relayed TDOA');
  });
  it('[regression] symmetries: swapping relays flips both signs; a common velocity on every platform leaves FDOA unchanged', () => {
    const e = st([6.1e6, 1.2e6, 0.6e6], [120, -40, 15]);
    const s = st([5.7e6, 2.2e6, 0.9e6], [0, 0, 0]);
    const p = st([3.5e7, 1.1e7, 2.0e6], [-900, 2500, 300]);
    const a = st([3.4e7, 1.3e7, 2.5e6], [1100, -1800, -200]);
    const f0 = 5e9;
    const fwd = relayedFdoaHz({ uplinkCarrierHz: f0, downlinkCarrierHz: f0, emitter: e, primarySat: p, adjacentSat: a, station: s });
    const rev = relayedFdoaHz({ uplinkCarrierHz: f0, downlinkCarrierHz: f0, emitter: e, primarySat: a, adjacentSat: p, station: s });
    expect(rev).toBeCloseTo(-fwd, 9);
    check('SYMMETRY-SWAP-FDOA', 'cross-edition-regression', -fwd, rev, 0.5e-9, 'Hz', 'antisymmetry under relay swap');
    const w: V = [200, -90, 60];
    const sh = (k: KinematicState): KinematicState => ({
      positionM: k.positionM,
      velocityMPerS: [k.velocityMPerS[0] + w[0], k.velocityMPerS[1] + w[1], k.velocityMPerS[2] + w[2]],
    });
    const moved = relayedFdoaHz({
      uplinkCarrierHz: f0,
      downlinkCarrierHz: f0,
      emitter: sh(e),
      primarySat: sh(p),
      adjacentSat: sh(a),
      station: sh(s),
    });
    expect(Math.abs(moved - fwd)).toBeLessThan(1e-6);
    check('SYMMETRY-COMMON-VELOCITY-FDOA', 'cross-edition-regression', fwd, moved, 1e-6, 'Hz', 'Galilean invariance');
    const t1 = relayedTdoaS({
      emitterPositionM: e.positionM,
      primarySatPositionM: p.positionM,
      adjacentSatPositionM: a.positionM,
      stationPositionM: s.positionM,
    });
    const t2 = relayedTdoaS({
      emitterPositionM: e.positionM,
      primarySatPositionM: a.positionM,
      adjacentSatPositionM: p.positionM,
      stationPositionM: s.positionM,
    });
    expect(t2).toBe(-t1);
    check('SYMMETRY-SWAP-TDOA', 'cross-edition-regression', -t1, t2, 0, 's', 'antisymmetry under relay swap');
  });
  it('rejects coincident positions, non-finite components and a non-positive carrier', () => {
    expect(() => relayedPathLengthM([1, 1, 1], [1, 1, 1], ZERO)).toThrow(RftkDomainError);
    expect(() => relayedPathLengthM(ZERO, [1, 0, 0], [1, 0, 0])).toThrow(RftkDomainError);
    expect(() =>
      relayedTdoaS({
        emitterPositionM: [Number.NaN, 0, 0],
        primarySatPositionM: [1, 0, 0],
        adjacentSatPositionM: [2, 0, 0],
        stationPositionM: [0, 5, 0],
      }),
    ).toThrow(RftkDomainError);
    const k = st([1, 2, 3], ZERO);
    const far = st([9e6, 0, 0], ZERO);
    const far2 = st([0, 9e6, 0], ZERO);
    const stn = st([0, 0, 9e6], ZERO);
    expect(() =>
      relayedFdoaHz({ uplinkCarrierHz: 0, downlinkCarrierHz: 1e9, emitter: k, primarySat: far, adjacentSat: far2, station: stn }),
    ).toThrow(RftkDomainError);
    expect(() =>
      relayedFdoaHz({ uplinkCarrierHz: 1e9, downlinkCarrierHz: 0, emitter: k, primarySat: far, adjacentSat: far2, station: stn }),
    ).toThrow(RftkDomainError);
    expect(() =>
      relayedFdoaHz({ uplinkCarrierHz: 1e9, downlinkCarrierHz: 1e9, emitter: k, primarySat: k, adjacentSat: far2, station: far }),
    ).toThrow(RftkDomainError);
  });
});
