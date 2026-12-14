import { describe, expect, it } from 'vitest';
import {
  carrierToNoisePlusInterference,
  carrierToNoisePlusInterferenceDb,
  eirpDbw,
  interferencePowerInBandW,
  intermodCarrierToNoiseDensityDbHz,
  linkCarrierToNoiseDensityDbHz,
  RftkDomainError,
  spectralOverlapHz,
  transparentTransponderCn0DbHz,
} from '../src';

const K = 1.380649e-23; // J/K, exact SI value, restated here so the hand calc does not use rftk constants
const lin = (db: number) => 10 ** (db / 10);
const db = (r: number) => 10 * Math.log10(r);

describe('interference in band (analytical)', () => {
  const rx = { centerHz: 100e6, bandwidthHz: 1e6 };

  it('analytical: half-overlap of a flat spectrum loses 10 log10(1/2) = -3.0103 dB', () => {
    // Interferer 1 MHz wide centred on the receiver's upper edge: exactly half of its width is inside.
    const p = interferencePowerInBandW({
      interfererPowerW: 1e-3,
      interferer: { centerHz: 100.5e6, bandwidthHz: 1e6 },
      receiver: rx,
    });
    const lossDb = db(p / 1e-3);
    // Expected -3.010299956639812 = 10 log10(0.5). Tolerance 1e-9 dB: double rounding of one division and one log.
    expect(Math.abs(lossDb - -3.010299956639812)).toBeLessThan(1e-9);
  });

  it('analytical: full overlap passes all power, no overlap passes none, containing receiver takes the width ratio', () => {
    const i = (centerHz: number, bandwidthHz: number) =>
      interferencePowerInBandW({ interfererPowerW: 2, interferer: { centerHz, bandwidthHz }, receiver: rx });
    expect(i(100e6, 0.5e6)).toBeCloseTo(2, 12); // narrower interferer wholly inside
    expect(i(102e6, 1e6)).toBe(0); // 2 MHz away, disjoint
    expect(i(100e6, 4e6)).toBeCloseTo(2 * 0.25, 12); // wide interferer: 1 MHz of 4 MHz
    expect(i(101e6, 1e6)).toBe(0); // touching edges share zero width
  });

  it('analytical: a zero-bandwidth line counts fully inside the passband (edges included), not at all outside', () => {
    const line = (centerHz: number) =>
      interferencePowerInBandW({ interfererPowerW: 3, interferer: { centerHz, bandwidthHz: 0 }, receiver: rx });
    expect(line(100e6)).toBe(3);
    expect(line(100.5e6)).toBe(3);
    expect(line(100.5001e6)).toBe(0);
  });

  it('analytical: overlap width is symmetric and equals the interval intersection', () => {
    const a = { centerHz: 10e6, bandwidthHz: 4e6 }; // 8..12
    const b = { centerHz: 13e6, bandwidthHz: 6e6 }; // 10..16
    expect(spectralOverlapHz(a, b)).toBe(2e6);
    expect(spectralOverlapHz(b, a)).toBe(2e6);
  });

  it('rejects invalid input', () => {
    expect(() => spectralOverlapHz({ centerHz: 1, bandwidthHz: -1 }, rx)).toThrow(RftkDomainError);
    expect(() => spectralOverlapHz({ centerHz: Number.NaN, bandwidthHz: 1 }, rx)).toThrow(RftkDomainError);
    expect(() => interferencePowerInBandW({ interfererPowerW: -1, interferer: rx, receiver: rx })).toThrow(RftkDomainError);
  });

  it('mutation: a 20 log10 overlap (voltage instead of power) would give -6.02 dB, so the -3.01 test fails it', () => {
    const wrong = 20 * Math.log10(0.5);
    expect(Math.abs(wrong - -3.010299956639812)).toBeGreaterThan(2.9);
  });
});

describe('C/(N+I) (analytical)', () => {
  it('analytical: linear hand calc, C = 1e-12 W, N = 2e-14 W, I = 3e-14 W + 5e-14 W -> C/(N+I) = 10', () => {
    // N + I = 2e-14 + 3e-14 + 5e-14 = 1e-13, C/(N+I) = 1e-12 / 1e-13 = 10 exactly (10 dB).
    const r = carrierToNoisePlusInterference({ carrierW: 1e-12, noiseW: 2e-14, interferenceW: [3e-14, 5e-14] });
    expect(r).toBeCloseTo(10, 9);
    expect(carrierToNoisePlusInterferenceDb({ carrierW: 1e-12, noiseW: 2e-14, interferenceW: [3e-14, 5e-14] })).toBeCloseTo(10, 9);
  });

  it('analytical: no interference reduces to C/N; equal noise and interference costs 3.01 dB', () => {
    const cn = carrierToNoisePlusInterferenceDb({ carrierW: 1e-12, noiseW: 1e-14 });
    expect(cn).toBeCloseTo(20, 9);
    const withEqualI = carrierToNoisePlusInterferenceDb({ carrierW: 1e-12, noiseW: 1e-14, interferenceW: [1e-14] });
    expect(cn - withEqualI).toBeCloseTo(3.010299956639812, 9);
  });

  it('rejects zero denominators, negative powers and non-positive carrier in dB', () => {
    expect(() => carrierToNoisePlusInterference({ carrierW: 1, noiseW: 0 })).toThrow(RftkDomainError);
    expect(() => carrierToNoisePlusInterference({ carrierW: 1, noiseW: 1, interferenceW: [-1] })).toThrow(RftkDomainError);
    expect(() => carrierToNoisePlusInterferenceDb({ carrierW: 0, noiseW: 1 })).toThrow(RftkDomainError);
  });

  it('mutation: dBm/dBW slip. 1 mW carrier over 1 mW noise is 0 dB; treating one in dBW would shift by 30 dB', () => {
    expect(carrierToNoisePlusInterferenceDb({ carrierW: 1e-3, noiseW: 1e-3 })).toBeCloseTo(0, 12);
  });
});

describe('transparent transponder link: GEO C-band hand calculation (analytical)', () => {
  // Uplink 6.175 GHz, downlink 3.95 GHz, d = 35 786 km (sub-satellite point). All solved in linear units.
  const c = 299_792_458;
  const d = 35_786e3;
  const fspl = (f: number) => ((4 * Math.PI * d * f) / c) ** 2; // linear
  const upEirpW = (100 * lin(45)) / lin(1); // 100 W, 45 dBi dish, 1 dB feed loss
  const satGt = lin(-5); // 1/K
  const upCn0 = (upEirpW * satGt) / (fspl(6.175e9) * lin(0.5) * K); // 0.5 dB rain/pointing
  const downEirpW = lin(36);
  const earthGt = lin(30);
  const downCn0 = (downEirpW * earthGt) / (fspl(3.95e9) * lin(0.3) * K);
  const imCn0 = lin(85);
  const total = 1 / (1 / upCn0 + 1 / downCn0 + 1 / imCn0);

  it('analytical: EIRP = 20 dBW + 45 dBi - 1 dB = 64 dBW', () => {
    expect(eirpDbw({ txPowerDbw: 20, antennaGainDbi: 45, lossesDb: 1 })).toBeCloseTo(db(upEirpW), 9);
    expect(eirpDbw({ txPowerDbw: 20, antennaGainDbi: 45, lossesDb: 1 })).toBe(64);
    expect(eirpDbw({ txPowerDbw: 20, antennaGainDbi: 45 })).toBe(65);
  });

  it('analytical: one-hop C/N0 equals EIRP G/T / (L k) in linear units', () => {
    // Tolerance 1e-9 dB: the dB chain and the linear chain differ only by double rounding (~1e-13 dB).
    const pathUp = db(fspl(6.175e9));
    const up = linkCarrierToNoiseDensityDbHz({ eirpDbw: 64, pathLossDb: pathUp, otherLossesDb: 0.5, gOverTDbPerK: -5 });
    expect(Math.abs(up - db(upCn0))).toBeLessThan(1e-9);
    const down = linkCarrierToNoiseDensityDbHz({
      eirpDbw: 36,
      pathLossDb: db(fspl(3.95e9)),
      otherLossesDb: 0.3,
      gOverTDbPerK: 30,
    });
    expect(Math.abs(down - db(downCn0))).toBeLessThan(1e-9);
    // Sanity on magnitude: a 36 dBW GEO C-band beam into a G/T 30 dB/K station is about 98.8 dB-Hz (36 + 30 - 195.5 - 0.3 + 228.6).
    expect(down).toBeGreaterThan(98.5);
    expect(down).toBeLessThan(99.1);
  });

  it('analytical: end-to-end C/N0 is the harmonic combination of uplink, intermod and downlink', () => {
    const r = transparentTransponderCn0DbHz({
      uplinkCn0DbHz: db(upCn0),
      downlinkCn0DbHz: db(downCn0),
      intermodCn0DbHz: 85,
    });
    expect(Math.abs(r - db(total))).toBeLessThan(1e-9);
    expect(r).toBeLessThan(Math.min(db(upCn0), db(downCn0), 85));
  });

  it('analytical: equal uplink and downlink C/N0 with no intermod lose exactly 3.0103 dB; Infinity is no impairment', () => {
    expect(transparentTransponderCn0DbHz({ uplinkCn0DbHz: 80, downlinkCn0DbHz: 80 })).toBeCloseTo(80 - 3.010299956639812, 9);
    expect(
      transparentTransponderCn0DbHz({ uplinkCn0DbHz: 80, downlinkCn0DbHz: 90, intermodCn0DbHz: Number.POSITIVE_INFINITY }),
    ).toBeCloseTo(db(1 / (1 / lin(80) + 1 / lin(90))), 9);
  });

  it('analytical: intermod C/N0 spreads the IM power over the bandwidth', () => {
    // Carrier 30 dBW, IM total 10 dBW over 36 MHz: IM density = 10 - 75.563 = -65.563 dBW/Hz, C/N0 = 95.563 dB-Hz.
    const r = intermodCarrierToNoiseDensityDbHz({ carrierEirpDbw: 30, intermodEirpDbw: 10, bandwidthHz: 36e6 });
    expect(Math.abs(r - (20 + 10 * Math.log10(36e6)))).toBeLessThan(1e-9);
  });

  it('rejects invalid input', () => {
    expect(() => eirpDbw({ txPowerDbw: 20, antennaGainDbi: 45, lossesDb: -1 })).toThrow(RftkDomainError);
    expect(() => eirpDbw({ txPowerDbw: Number.NaN, antennaGainDbi: 45 })).toThrow(RftkDomainError);
    expect(() => linkCarrierToNoiseDensityDbHz({ eirpDbw: 1, pathLossDb: -1, gOverTDbPerK: 0 })).toThrow(RftkDomainError);
    expect(() => intermodCarrierToNoiseDensityDbHz({ carrierEirpDbw: 1, intermodEirpDbw: 1, bandwidthHz: 0 })).toThrow(RftkDomainError);
    expect(() => transparentTransponderCn0DbHz({ uplinkCn0DbHz: Number.NaN, downlinkCn0DbHz: 80 })).toThrow(RftkDomainError);
  });

  it('mutation: dBW vs dBm. Reading the 64 dBW EIRP as dBm would drop C/N0 by 30 dB, far outside the 1e-9 dB hand-calc tolerance', () => {
    const good = linkCarrierToNoiseDensityDbHz({ eirpDbw: 64, pathLossDb: 200, gOverTDbPerK: -5 });
    const wrong = linkCarrierToNoiseDensityDbHz({ eirpDbw: 64 - 30, pathLossDb: 200, gOverTDbPerK: -5 });
    expect(good - wrong).toBeCloseTo(30, 9);
    expect(Math.abs(wrong - db(upCn0))).toBeGreaterThan(20);
  });

  it('mutation: k term. +228.599 dB-Hz constant, not +198.6 (dBm) or 10 vs 20 log of k', () => {
    const r = linkCarrierToNoiseDensityDbHz({ eirpDbw: 0, pathLossDb: 0, gOverTDbPerK: 0 });
    expect(r).toBeCloseTo(228.5991, 3); // 10 log10(1/1.380649e-23) = 228.59917 dB-Hz
  });
});
