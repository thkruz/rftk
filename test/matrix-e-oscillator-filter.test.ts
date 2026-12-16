import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  butterworthBandpassGroupDelayS,
  butterworthBandpassPhaseRad,
  phaseNoiseCarrierRetentionFraction,
  phaseNoiseEvmRms,
  phaseNoiseProfileLevelDbcHz,
  phaseNoiseProfileResidualJitterRad2,
  phaseNoiseProfileSsbPowerDbc,
  phaseNoiseSnrExactDb,
  phaseNoiseSnrLimitDb,
  RftkDomainError,
} from '../src';

interface LevelPoint {
  offsetHz: number;
  levelDbcHz: number;
}
interface Json {
  phase: {
    profiles: {
      name: string;
      points: LevelPoint[];
      lowerHz: number;
      upperHz: number;
      ssbPowerDbc: number;
      variance: number;
    }[];
    levels: { points: LevelPoint[]; values: LevelPoint[] };
    evm: { variance: number; evm: number; retention: number; snrDb: number }[];
  };
  filter: {
    order: number;
    centreHz: number;
    bandwidthHz: number;
    frequencyHz: number;
    cos: number;
    sin: number;
    groupDelayS: number;
  }[];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/matrix-e-reference.json', import.meta.url), 'utf8')) as Json;
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('Matrix E phase-noise profile (NIST SP 250-90 definitions, mpmath integration)', () => {
  it('phaseNoiseProfileLevelDbcHz interpolates linearly in dB against log offset, as the mpmath reference', () => {
    const pts = ref.phase.levels.points;
    for (const c of ref.phase.levels.values) {
      expect(Math.abs(phaseNoiseProfileLevelDbcHz({ points: pts, offsetHz: c.offsetHz }) - c.levelDbcHz)).toBeLessThan(1e-10);
    }
    expect(() => phaseNoiseProfileLevelDbcHz({ points: pts, offsetHz: 5 })).toThrow(RftkDomainError);
  });
  it('phaseNoiseProfileSsbPowerDbc matches the 40-digit numerical integral of L(f) for flat and sloped multi-segment profiles', () => {
    for (const c of ref.phase.profiles) {
      const v = phaseNoiseProfileSsbPowerDbc({ points: c.points, lowerHz: c.lowerHz, upperHz: c.upperHz });
      expect(Math.abs(v - c.ssbPowerDbc)).toBeLessThan(1e-9);
    }
  });
  it('phaseNoiseProfileResidualJitterRad2 is 2 x the integral and agrees with the existing plateau model on its own shape', () => {
    for (const c of ref.phase.profiles) {
      const v = phaseNoiseProfileResidualJitterRad2({ points: c.points, lowerHz: c.lowerHz, upperHz: c.upperHz });
      expect(rel(v, c.variance)).toBeLessThan(1e-9);
    }
    // flat -90 dBc/Hz from 100 Hz to 1e5 Hz: 2 L0 (f2 - f1), exact.
    const flat = [
      { offsetHz: 100, levelDbcHz: -90 },
      { offsetHz: 1e5, levelDbcHz: -90 },
    ];
    expect(rel(phaseNoiseProfileResidualJitterRad2({ points: flat, lowerHz: 1e3, upperHz: 5e4 }), 2 * 1e-9 * 49e3)).toBeLessThan(1e-12);
  });
  it('phaseNoiseProfile functions refuse unsorted tables and a band outside the table', () => {
    const pts = [
      { offsetHz: 100, levelDbcHz: -80 },
      { offsetHz: 50, levelDbcHz: -90 },
    ];
    expect(() => phaseNoiseProfileSsbPowerDbc({ points: pts, lowerHz: 60, upperHz: 80 })).toThrow(RftkDomainError);
    const ok = [
      { offsetHz: 100, levelDbcHz: -80 },
      { offsetHz: 1e4, levelDbcHz: -100 },
    ];
    expect(() => phaseNoiseProfileSsbPowerDbc({ points: ok, lowerHz: 10, upperHz: 1e3 })).toThrow(RftkDomainError);
  });
  it('phaseNoiseEvmRms, phaseNoiseCarrierRetentionFraction and phaseNoiseSnrExactDb match quadrature over a Gaussian phase', () => {
    for (const c of ref.phase.evm) {
      expect(rel(phaseNoiseEvmRms(c.variance), c.evm)).toBeLessThan(1e-10);
      expect(rel(phaseNoiseCarrierRetentionFraction(c.variance), c.retention)).toBeLessThan(1e-10);
      expect(Math.abs(phaseNoiseSnrExactDb(c.variance) - c.snrDb)).toBeLessThan(1e-9);
    }
  });
  it('the exact SNR tends to the small-angle -10 log10 sigma^2 as the variance falls and departs from it beyond 0.1 rad^2', () => {
    const p = { plateauDbcHz: -120, cornerHz: 1e4, lowerHz: 100, upperHz: 1e6 };
    const small = phaseNoiseSnrLimitDb(p);
    const var0 = 10 ** (-small / 10);
    expect(Math.abs(phaseNoiseSnrExactDb(var0) - small)).toBeLessThan(1e-5);
    expect(Math.abs(phaseNoiseSnrExactDb(0.5) - -10 * Math.log10(0.5))).toBeGreaterThan(0.3);
    expect(() => phaseNoiseSnrExactDb(0)).toThrow(RftkDomainError);
  });
});

describe('Matrix E Butterworth band-pass phase and group delay (scipy.signal analog zpk)', () => {
  it('butterworthBandpassPhaseRad matches the phase of scipy.signal.freqs_zpk for orders 1 to 6, narrow and wide bands', () => {
    for (const c of ref.filter) {
      const ph = butterworthBandpassPhaseRad({
        frequencyHz: c.frequencyHz,
        centreHz: c.centreHz,
        bandwidthHz: c.bandwidthHz,
        order: c.order,
      });
      expect(Math.abs(Math.cos(ph) - c.cos)).toBeLessThan(1e-11);
      expect(Math.abs(Math.sin(ph) - c.sin)).toBeLessThan(1e-11);
    }
  });
  it('butterworthBandpassGroupDelayS matches the pole-zero sum of the scipy zpk filter', () => {
    for (const c of ref.filter) {
      const tau = butterworthBandpassGroupDelayS({
        frequencyHz: c.frequencyHz,
        centreHz: c.centreHz,
        bandwidthHz: c.bandwidthHz,
        order: c.order,
      });
      expect(rel(tau, c.groupDelayS)).toBeLessThan(1e-9);
    }
  });
  it('a single-pole band-pass has zero phase and a group delay of 1 / (pi B) at its centre (RLC resonator)', () => {
    const p = { frequencyHz: 70e6, centreHz: 70e6, bandwidthHz: 5e6, order: 1 };
    expect(Math.abs(butterworthBandpassPhaseRad(p))).toBeLessThan(1e-12);
    expect(rel(butterworthBandpassGroupDelayS(p), 1 / (Math.PI * 5e6))).toBeLessThan(1e-12);
  });
  it('group delay is the negative frequency derivative of the phase (central difference, 1e-6 relative step)', () => {
    const base = { centreHz: 1e6, bandwidthHz: 1e5, order: 3 };
    const f = 1.03e6;
    const h = f * 1e-6;
    const d =
      (butterworthBandpassPhaseRad({ ...base, frequencyHz: f + h }) - butterworthBandpassPhaseRad({ ...base, frequencyHz: f - h })) /
      (2 * h);
    const tau = butterworthBandpassGroupDelayS({ ...base, frequencyHz: f });
    expect(rel(-d / (2 * Math.PI), tau)).toBeLessThan(1e-7);
  });
  it('butterworthBandpassPhaseRad refuses a non-positive frequency and a bad order', () => {
    expect(() => butterworthBandpassPhaseRad({ frequencyHz: 0, centreHz: 1, bandwidthHz: 1, order: 2 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassGroupDelayS({ frequencyHz: 1, centreHz: 1, bandwidthHz: 1, order: 0 })).toThrow(RftkDomainError);
  });
});
