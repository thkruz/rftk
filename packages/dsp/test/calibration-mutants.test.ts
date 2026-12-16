// Calibration validation and validity evaluation: every rejection with its exact message, and every boundary of the validity window.

import type { CalibrationInfo } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { evaluateCalibration, validateCalibration } from '../src/index.js';

const good = (): Extract<CalibrationInfo, { state: 'calibrated' }> =>
  ({
    state: 'calibrated',
    offsetDb: -3,
    provenance: {
      method: 'signal generator',
      referencePlane: 'antenna port',
      uncertaintyDb: 0.5,
      coverageFactor: 2,
      performedUtc: '2026-01-01T00:00:00Z',
    },
    validity: { hardware: { gainDb: 10 }, centerFrequencyHz: { min: 100, max: 200 }, sampleRateHz: { min: 1000, max: 2000 } },
  }) as never;
const msg = (c: unknown): string => {
  try {
    validateCalibration(c as CalibrationInfo);
  } catch (e) {
    expect((e as { code: string }).code).toBe('InvalidParameter');
    return (e as Error).message.replace(/^InvalidParameter: /, '');
  }
  return 'no error';
};
type Mut = (c: Record<string, unknown>) => void;
const mutated = (f: Mut): unknown => {
  const c = good() as unknown as Record<string, unknown>;
  f(c);
  return c;
};

describe('validateCalibration', () => {
  it('accepts a good record and returns it unchanged', () => {
    const g = good();
    expect(validateCalibration(g)).toBe(g);
    const withExpiry = mutated((c) => (c.provenance.expiresUtc = '2030-01-01T00:00:00Z'));
    expect(validateCalibration(withExpiry as CalibrationInfo)).toBe(withExpiry);
    const noRate = mutated((c) => delete c.validity.sampleRateHz);
    expect(validateCalibration(noRate as CalibrationInfo)).toBe(noRate);
    expect(validateCalibration({ state: 'uncalibrated' })).toEqual({ state: 'uncalibrated' });
    expect(validateCalibration({ state: 'nominal', note: 'datasheet' } as never)).toEqual({ state: 'nominal', note: 'datasheet' });
    // equal min and max, zero uncertainty and a zero offset are legal
    expect(msg(mutated((c) => (c.validity.centerFrequencyHz = { min: 5, max: 5 })))).toBe('no error');
    expect(msg(mutated((c) => (c.provenance.uncertaintyDb = 0)))).toBe('no error');
    expect(msg(mutated((c) => (c.offsetDb = 0)))).toBe('no error');
  });
  it('rejects every malformed record with a specific message', () => {
    expect(msg(null)).toBe('calibration: record must be an object');
    expect(msg(undefined)).toBe('calibration: record must be an object');
    expect(msg('x')).toBe('calibration: record must be an object');
    expect(msg(5)).toBe('calibration: record must be an object');
    expect(msg({ state: 'bogus' })).toBe("calibration: unknown state 'bogus'");
    expect(msg({})).toBe("calibration: unknown state 'undefined'");
    expect(msg({ state: 'nominal' })).toBe('calibration: a nominal record needs a note');
    expect(msg({ state: 'nominal', note: '' })).toBe('calibration: a nominal record needs a note');
    expect(msg({ state: 'nominal', note: 3 })).toBe('calibration: a nominal record needs a note');
    for (const v of [undefined, '1', Number.NaN, Number.POSITIVE_INFINITY])
      expect(msg(mutated((c) => (c.offsetDb = v)))).toBe('calibration: offsetDb must be finite');
    const prov = 'calibration: provenance needs method and referencePlane';
    expect(msg(mutated((c) => delete c.provenance))).toBe(prov);
    expect(msg(mutated((c) => (c.provenance = null)))).toBe(prov);
    expect(msg(mutated((c) => (c.provenance.method = 1)))).toBe(prov);
    expect(msg(mutated((c) => delete c.provenance.method))).toBe(prov);
    expect(msg(mutated((c) => (c.provenance.referencePlane = 1)))).toBe(prov);
    expect(msg(mutated((c) => (c.provenance.referencePlane = '')))).toBe(prov);
    const unc = 'calibration: provenance.uncertaintyDb must be finite and >= 0';
    for (const v of [-0.1, Number.NaN, '1', undefined, Number.POSITIVE_INFINITY])
      expect(msg(mutated((c) => (c.provenance.uncertaintyDb = v)))).toBe(unc);
    for (const v of [1, 3, undefined, '2'])
      expect(msg(mutated((c) => (c.provenance.coverageFactor = v)))).toBe('calibration: provenance.coverageFactor must be 2');
    const perf = 'calibration: provenance.performedUtc must be an ISO date';
    for (const v of ['not a date', 5, undefined]) expect(msg(mutated((c) => (c.provenance.performedUtc = v)))).toBe(perf);
    expect(msg(mutated((c) => (c.provenance.expiresUtc = 'nope')))).toBe('calibration: provenance.expiresUtc must be an ISO date');
    const val = 'calibration: validity needs hardware settings';
    expect(msg(mutated((c) => delete c.validity))).toBe(val);
    expect(msg(mutated((c) => (c.validity.hardware = null)))).toBe(val);
    expect(msg(mutated((c) => (c.validity.hardware = 'x')))).toBe(val);
    expect(msg(mutated((c) => delete c.validity.hardware))).toBe(val);
  });
  it('rejects bad frequency and sample-rate ranges with the range name', () => {
    const f = 'calibration: validity.centerFrequencyHz needs finite min <= max';
    const s = 'calibration: validity.sampleRateHz needs finite min <= max';
    for (const r of [
      undefined,
      null,
      { min: 2, max: 1 },
      { min: Number.NaN, max: 1 },
      { min: 1, max: Number.POSITIVE_INFINITY },
      { min: '1', max: 2 },
      { max: 2 },
      { min: 1 },
    ]) {
      expect(msg(mutated((c) => (c.validity.centerFrequencyHz = r)))).toBe(f);
      expect(msg(mutated((c) => (c.validity.sampleRateHz = r)))).toBe(r === undefined ? 'no error' : s);
    }
  });
});

const ctx = (
  o: Partial<{ centerFrequencyHz: number | null; sampleRateHz: number; hardware: Record<string, number> | undefined; now: Date }> = {},
) => ({
  centerFrequencyHz: 150,
  sampleRateHz: 1500,
  hardware: { gainDb: 10 },
  now: new Date('2026-06-01T00:00:00Z'),
  ...o,
});
const state = (c: CalibrationInfo, o = {}) => evaluateCalibration(c, ctx(o) as never);

describe('evaluateCalibration', () => {
  it('passes uncalibrated through and explains nominal as not converted', () => {
    expect(state({ state: 'uncalibrated' })).toEqual({ state: 'uncalibrated' });
    expect(state({ state: 'nominal', note: 'datasheet' } as never)).toEqual({
      state: 'uncalibrated',
      note: 'nominal figures only, not converted to dBm: datasheet',
    });
  });
  it('applies inside the window, boundaries included', () => {
    const g = good();
    expect(state(g)).toEqual({ state: 'applied', offsetDb: -3, uncertaintyDb: 0.5, provenance: g.provenance });
    for (const f of [100, 200]) expect(state(g, { centerFrequencyHz: f }).state).toBe('applied');
    for (const r of [1000, 2000]) expect(state(g, { sampleRateHz: r }).state).toBe('applied');
  });
  it('reports the reason for each way of falling outside', () => {
    const g = good();
    expect(state(g, { centerFrequencyHz: null })).toEqual({ state: 'out-of-validity', reason: 'center-unknown' });
    expect(state(g, { centerFrequencyHz: 99.99 })).toEqual({ state: 'out-of-validity', reason: 'center-frequency' });
    expect(state(g, { centerFrequencyHz: 200.01 })).toEqual({ state: 'out-of-validity', reason: 'center-frequency' });
    expect(state(g, { sampleRateHz: 999 })).toEqual({ state: 'out-of-validity', reason: 'sample-rate' });
    expect(state(g, { sampleRateHz: 2001 })).toEqual({ state: 'out-of-validity', reason: 'sample-rate' });
    expect(state(g, { hardware: undefined })).toEqual({ state: 'out-of-validity', reason: 'hardware-unknown' });
    expect(state(g, { hardware: { gainDb: 11 } })).toEqual({ state: 'out-of-validity', reason: 'gain-changed' });
    expect(state(g, { hardware: {} })).toEqual({ state: 'out-of-validity', reason: 'gain-changed' });
    // without a sample-rate window any rate applies
    const noRate = mutated((c) => delete c.validity.sampleRateHz) as CalibrationInfo;
    expect(state(noRate, { sampleRateHz: 1 }).state).toBe('applied');
  });
  it('expires strictly after the expiry instant', () => {
    const g = mutated((c) => (c.provenance.expiresUtc = '2026-06-01T00:00:00Z')) as CalibrationInfo;
    expect(state(g, { now: new Date('2026-06-01T00:00:00Z') }).state).toBe('applied');
    expect(state(g, { now: new Date('2026-06-01T00:00:00.001Z') })).toEqual({ state: 'out-of-validity', reason: 'expired' });
    expect(state(g, { now: new Date('2026-05-31T23:59:59.999Z') }).state).toBe('applied');
  });
});
