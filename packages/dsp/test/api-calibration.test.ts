import { type CalibrationInfo, DspError, type IqFrame, type StreamEvent } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { buildGraph, loadExpect, loadRawCs16 } from '../../../examples/dsp/demo-lib.js';
import { compileReceiver, MemorySource, type ReceiverOptions, type ReceiverOutput, type Source } from '../src/index.js';
import { tamper } from './api-helpers.js';

const e = loadExpect();
const graph = buildGraph(e);
const raw = loadRawCs16(e.recording.file);
const BASE = BigInt(e.recording.startSample);
const mk = (centerFrequencyHz: number | null, hardware?: Record<string, number>): Source =>
  new MemorySource(
    raw,
    { format: 'cs16', sampleRateHz: e.graph.sampleRateHz, centerFrequencyHz },
    { startSample: BASE, frameSamples: 1000, ...(hardware ? { identity: { hardware, device: 'test-sdr', serial: 'T1' } } : {}) },
  );
const info = (c: number | null) => ({ format: 'cs16' as const, sampleRateHz: e.graph.sampleRateHz, centerFrequencyHz: c });
const record = (over: Partial<Extract<CalibrationInfo, { state: 'calibrated' }>> = {}): CalibrationInfo => ({
  state: 'calibrated',
  offsetDb: -92.5,
  provenance: {
    method: 'signal-generator',
    instrument: { make: 'TestCo', model: 'SG-1', serial: '42' },
    referencePlane: 'receiver input connector',
    performedUtc: '2026-12-01T00:00:00Z',
    expiresUtc: '2027-12-01T00:00:00Z',
    uncertaintyDb: 1.2,
    coverageFactor: 2,
    conditions: { temperatureC: 21 },
  },
  validity: { centerFrequencyHz: { min: 100e6, max: 200e6 }, sampleRateHz: { min: 40000, max: 60000 }, hardware: { gainDb: 20 } },
  ...over,
});
const run = async (src: Source, cal?: CalibrationInfo, extra: Partial<ReceiverOptions> = {}) =>
  compileReceiver(graph, src.info, { ...(cal ? { calibration: cal } : {}), now: () => new Date('2026-12-14T00:00:00Z'), ...extra }).run(
    src,
  );

/** Every property name reachable from the value. */
function keys(v: unknown, out = new Set<string>(), seen = new Set<unknown>()): Set<string> {
  if (typeof v !== 'object' || v === null || ArrayBuffer.isView(v) || seen.has(v)) return out;
  seen.add(v);
  for (const k of Object.keys(v)) {
    out.add(k);
    keys((v as Record<string, unknown>)[k], out, seen);
  }
  return out;
}
const hasDbm = (o: unknown) => [...keys(o)].some((k) => /dbm/i.test(k));
const states = (os: ReceiverOutput[]) => [
  ...new Set(os.map((o) => (o.calibration.state === 'out-of-validity' ? `out:${o.calibration.reason}` : o.calibration.state))),
];

describe('calibration provenance', () => {
  it('no record: dBFS only, no dBm anywhere, centre stays unknown', async () => {
    const { outputs, result } = await run(mk(null));
    expect(outputs.length).toBeGreaterThan(0);
    for (const o of outputs) {
      expect(o.unit).toBe('dBFS');
      expect(o.calibration).toEqual({ state: 'uncalibrated' });
      expect(hasDbm(o)).toBe(false);
      expect('dbm' in o).toBe(false);
      expect(o.centerFrequencyHz).toBeNull();
      expect(o.frame.calibration).toEqual({ state: 'uncalibrated' });
    }
    expect(hasDbm(result)).toBe(false);
    expect(result.calibration).toEqual({ state: 'uncalibrated' });
  });
  it('dBm is impossible without a calibration record: every non-applied case has no dbm', async () => {
    const cases: Array<[string, CalibrationInfo | undefined, Source, string]> = [
      ['absent', undefined, mk(150e6, { gainDb: 20 }), 'uncalibrated'],
      ['explicit uncalibrated', { state: 'uncalibrated' }, mk(150e6, { gainDb: 20 }), 'uncalibrated'],
      ['nominal gain table', { state: 'nominal', note: 'vendor gain table, 20 dB LNA' }, mk(150e6, { gainDb: 20 }), 'uncalibrated'],
      ['centre unknown', record(), mk(null, { gainDb: 20 }), 'out:center-unknown'],
      ['centre outside', record(), mk(433e6, { gainDb: 20 }), 'out:center-frequency'],
      ['gain differs', record(), mk(150e6, { gainDb: 30 }), 'out:gain-changed'],
      ['gain not reported', record(), mk(150e6), 'out:hardware-unknown'],
      [
        'expired',
        record({
          provenance: { ...(record() as Extract<CalibrationInfo, { state: 'calibrated' }>).provenance, expiresUtc: '2026-12-01T00:00:00Z' },
        }),
        mk(150e6, { gainDb: 20 }),
        'out:expired',
      ],
    ];
    for (const [name, cal, src, state] of cases) {
      const { outputs, result } = await run(src, cal);
      expect(states(outputs), name).toEqual([state]);
      for (const o of outputs) {
        expect(hasDbm(o), name).toBe(false);
        expect(o.dbm, name).toBeUndefined();
      }
      expect(hasDbm(result), name).toBe(false);
    }
    // sample rate outside the record's range
    const narrow = record({
      validity: { centerFrequencyHz: { min: 100e6, max: 200e6 }, sampleRateHz: { min: 1, max: 1000 }, hardware: { gainDb: 20 } },
    });
    const { outputs } = await run(mk(150e6, { gainDb: 20 }), narrow);
    expect(states(outputs)).toEqual(['out:sample-rate']);
  });
  it('a valid record applies: dBm = dBFS + offset in f64, with provenance and uncertainty, and dBFS stays alongside', async () => {
    const { outputs, result } = await run(mk(150e6, { gainDb: 20 }), record());
    expect(states(outputs)).toEqual(['applied']);
    for (const o of outputs) {
      if (o.calibration.state !== 'applied') throw new Error('unreachable');
      expect(o.calibration.offsetDb).toBe(-92.5);
      expect(o.calibration.uncertaintyDb).toBe(1.2);
      expect(o.calibration.provenance.referencePlane).toBe('receiver input connector');
      expect(o.calibration.provenance.instrument.serial).toBe('42');
      expect(o.unit).toBe('dBFS');
      expect(o.centerFrequencyHz).toBe(150e6);
      expect(o.dbm).toBeInstanceOf(Float64Array);
      for (let i = 0; i < o.values.length; i++) expect(o.dbm![i]).toBe((o.values[i] as number) + -92.5);
    }
    expect(result.calibration.state).toBe('applied');
  });
  it('a gain-change event revokes the record from that point on; a retune to a covered centre keeps it', async () => {
    const withEvent = (ev: StreamEvent, at: number) =>
      tamper(mk(150e6, { gainDb: 20 }), (f: IqFrame, i) => (i === at ? { ...f, events: [ev] } : f));
    const gain = await run(withEvent({ kind: 'gain-change', hardware: { gainDb: 40 } }, 9), record());
    expect(gain.outputs.map((o) => o.calibration.state)).toEqual(
      ['applied', 'out-of-validity', 'out-of-validity'].slice(0, gain.outputs.length),
    );
    expect(gain.outputs.at(-1)!.calibration).toEqual({ state: 'out-of-validity', reason: 'gain-changed' });
    const retuneOut = await run(withEvent({ kind: 'retune', centerFrequencyHz: 433e6 }, 9), record());
    expect(retuneOut.outputs.at(-1)!.calibration).toEqual({ state: 'out-of-validity', reason: 'center-frequency' });
    expect(retuneOut.outputs.at(-1)!.centerFrequencyHz).toBe(433e6);
    const retuneIn = await run(withEvent({ kind: 'retune', centerFrequencyHz: 160e6 }, 9), record());
    expect(retuneIn.outputs.at(-1)!.calibration.state).toBe('applied');
    const unknown = await run(withEvent({ kind: 'retune', centerFrequencyHz: null }, 9), record());
    expect(unknown.outputs.at(-1)!.calibration).toEqual({ state: 'out-of-validity', reason: 'center-unknown' });
    expect(unknown.outputs.at(-1)!.centerFrequencyHz).toBeNull();
  });
  it('rejects malformed records at compile time', () => {
    const good = record() as Extract<CalibrationInfo, { state: 'calibrated' }>;
    const code = (c: unknown) => {
      try {
        compileReceiver(graph, info(null), { calibration: c as CalibrationInfo });
      } catch (err) {
        return err instanceof DspError ? err.code : 'other';
      }
      return 'none';
    };
    expect(code({ state: 'calibrated', offsetDb: -90 })).toBe('InvalidParameter');
    expect(code({ ...good, offsetDb: Number.NaN })).toBe('InvalidParameter');
    expect(code({ ...good, provenance: { ...good.provenance, coverageFactor: 3 } })).toBe('InvalidParameter');
    expect(code({ ...good, provenance: { ...good.provenance, uncertaintyDb: -1 } })).toBe('InvalidParameter');
    expect(code({ ...good, validity: { ...good.validity, centerFrequencyHz: { min: 5, max: 1 } } })).toBe('InvalidParameter');
    expect(code({ state: 'nominal', note: '' })).toBe('InvalidParameter');
    expect(code({ state: 'magic' })).toBe('InvalidParameter');
    expect(code(good)).toBe('none');
  });
  it('never invents RF centre, loss count, timestamp or uncertainty when the source gives none', async () => {
    const f = new MemorySource(raw, info(null), {
      startSample: BASE,
      frameSamples: 1000,
      gaps: [{ atSample: 12000, dropSamples: 777, announce: 'unknown' }],
    });
    const { outputs, result } = await run(f);
    for (const o of outputs) {
      expect(o.centerFrequencyHz).toBeNull();
      expect(JSON.stringify(Object.keys(o))).not.toMatch(/time|stamp|uncertainty/i);
    }
    expect(result.discontinuities[0]!.lostSamples).toBeNull();
    expect(result.counters.lostSamplesKnown).toBe(0n);
    expect(result.provenance.source.identity).toEqual({ adapter: 'memory' });
  });
});
