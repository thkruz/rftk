import { type CalibrationInfo, type CalibrationStatus, DspError, type HardwareSettings, type Hz } from '@rftk/dsp-types';

const bad = (m: string) => new DspError('InvalidParameter', `calibration: ${m}`);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const range = (r: unknown, what: string): void => {
  const x = r as { min?: unknown; max?: unknown } | undefined;
  if (!x || !fin(x.min) || !fin(x.max) || x.min > x.max) throw bad(`${what} needs finite min <= max`);
};

/** Rejects a malformed application-supplied record at compile time. A record that cannot be trusted never reaches an output. */
export function validateCalibration(c: CalibrationInfo): CalibrationInfo {
  if (typeof c !== 'object' || c === null) throw bad('record must be an object');
  switch (c.state) {
    case 'uncalibrated':
      return c;
    case 'nominal':
      if (typeof c.note !== 'string' || c.note === '') throw bad('a nominal record needs a note');
      return c;
    case 'calibrated': {
      if (!fin(c.offsetDb)) throw bad('offsetDb must be finite');
      const p = c.provenance;
      if (!p || typeof p.method !== 'string' || typeof p.referencePlane !== 'string' || p.referencePlane === '')
        throw bad('provenance needs method and referencePlane');
      if (!fin(p.uncertaintyDb) || p.uncertaintyDb < 0) throw bad('provenance.uncertaintyDb must be finite and >= 0');
      if (p.coverageFactor !== 2) throw bad('provenance.coverageFactor must be 2');
      if (typeof p.performedUtc !== 'string' || Number.isNaN(Date.parse(p.performedUtc)))
        throw bad('provenance.performedUtc must be an ISO date');
      if (p.expiresUtc !== undefined && Number.isNaN(Date.parse(p.expiresUtc))) throw bad('provenance.expiresUtc must be an ISO date');
      if (!c.validity || typeof c.validity.hardware !== 'object' || c.validity.hardware === null)
        throw bad('validity needs hardware settings');
      range(c.validity.centerFrequencyHz, 'validity.centerFrequencyHz');
      if (c.validity.sampleRateHz !== undefined) range(c.validity.sampleRateHz, 'validity.sampleRateHz');
      return c;
    }
    default:
      throw bad(`unknown state '${String((c as { state?: unknown }).state)}'`);
  }
}

export interface CalibrationContext {
  readonly centerFrequencyHz: Hz | null;
  readonly sampleRateHz: Hz;
  /** undefined = the adapter did not report gain settings. */
  readonly hardware: HardwareSettings | undefined;
  readonly now: Date;
}

/**
 * Decides whether a record applies right now. `applied` is the only result that lets a dBm value exist. Anything the context
 * cannot confirm (unknown centre, unreported gain, expired record) is out-of-validity, never a guess.
 */
export function evaluateCalibration(c: CalibrationInfo, ctx: CalibrationContext): CalibrationStatus {
  if (c.state === 'uncalibrated') return { state: 'uncalibrated' };
  if (c.state === 'nominal') return { state: 'uncalibrated', note: `nominal figures only, not converted to dBm: ${c.note}` };
  const v = c.validity;
  if (ctx.centerFrequencyHz === null) return { state: 'out-of-validity', reason: 'center-unknown' };
  if (ctx.centerFrequencyHz < v.centerFrequencyHz.min || ctx.centerFrequencyHz > v.centerFrequencyHz.max)
    return { state: 'out-of-validity', reason: 'center-frequency' };
  if (v.sampleRateHz && (ctx.sampleRateHz < v.sampleRateHz.min || ctx.sampleRateHz > v.sampleRateHz.max))
    return { state: 'out-of-validity', reason: 'sample-rate' };
  if (ctx.hardware === undefined) return { state: 'out-of-validity', reason: 'hardware-unknown' };
  for (const [k, want] of Object.entries(v.hardware))
    if (ctx.hardware[k] !== want) return { state: 'out-of-validity', reason: 'gain-changed' };
  if (c.provenance.expiresUtc !== undefined && ctx.now.getTime() > Date.parse(c.provenance.expiresUtc))
    return { state: 'out-of-validity', reason: 'expired' };
  return { state: 'applied', offsetDb: c.offsetDb, uncertaintyDb: c.provenance.uncertaintyDb, provenance: c.provenance };
}
