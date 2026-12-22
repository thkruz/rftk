// Safety check and plan of round 2 (offline). Nothing here opens a device; the live controller was retired.
import { describe, expect, it } from 'vitest';
import { buildPlan, DEFAULT_PLAN, FS, formatPlan, pointMeta, printPlan, RETIRED_FLAGS } from '../validation/hw/round2.js';
import { checkSafety, inputLevelDbm, LIMITS, SafetyError, type Setting } from '../validation/hw/tinysa.js';

const ok: Setting = { freqHz: 100_000_000, levelDbm: -7, attenuationDb: 60, tunerGainDb: 49.6 };
const KEYS = ['freqHz', 'levelDbm', 'attenuationDb', 'tunerGainDb'] as const;
const refuses = (s: unknown) => expect(() => checkSafety(s as Setting)).toThrow(SafetyError);
const accepts = (s: Setting) => expect(() => checkSafety(s)).not.toThrow();

describe('tinySA safety check: declared plan', () => {
  it('accepts every tinySA level through 60 dB of attenuation', () => {
    for (const level of [-76, -40, -7]) accepts({ ...ok, levelDbm: level });
  });
  it('limits a single 30 dB attenuator to -10 dBm and 20 dB gain', () => {
    const one = { ...ok, attenuationDb: 30, levelDbm: -10, tunerGainDb: 20 };
    accepts(one);
    refuses({ ...one, levelDbm: -9 });
    refuses({ ...one, tunerGainDb: 20.7 });
  });
  it('never lets the declared level at the RTL input exceed -40 dBm', () => {
    for (const att of [30, 35, 45, 60, 70])
      for (const level of [-76, -30, -10, -7]) {
        try {
          checkSafety({ freqHz: 50_000_000, levelDbm: level, attenuationDb: att, tunerGainDb: 10 });
          expect(level - att).toBeLessThanOrEqual(-40);
        } catch (e) {
          expect(e).toBeInstanceOf(SafetyError);
        }
      }
  });
  it('computes the input level from the declared attenuation', () => {
    expect(inputLevelDbm({ levelDbm: -15, attenuationDb: 60 })).toBe(-75);
  });

  describe.each(KEYS)('required property %s', (k) => {
    it('is refused when absent (key deleted)', () => {
      const s: Record<string, unknown> = { ...ok };
      delete s[k];
      refuses(s);
    });
    for (const [name, v] of [
      ['undefined', undefined],
      ['null', null],
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['-Infinity', Number.NEGATIVE_INFINITY],
      ['a numeric string', '60'],
      ['a boolean', true],
      ['an object', {}],
      ['an array', [60]],
      ['a bigint', 60n],
    ] as const)
      it(`is refused when ${name}`, () => refuses({ ...ok, [k]: v }));
  });
  it('is refused when the setting itself is not an object', () => {
    for (const v of [undefined, null, 5, 'x', []]) refuses(v);
  });
  it('is refused when the key exists only on the prototype', () => {
    refuses(Object.create(ok));
  });
});

describe('tinySA safety check: limit boundaries (at the limit, one step inside, one step outside)', () => {
  it('frequency', () => {
    accepts({ ...ok, freqHz: LIMITS.minFreqHz });
    accepts({ ...ok, freqHz: LIMITS.minFreqHz + 1 });
    refuses({ ...ok, freqHz: LIMITS.minFreqHz - 1 });
    accepts({ ...ok, freqHz: LIMITS.maxFreqHz });
    accepts({ ...ok, freqHz: LIMITS.maxFreqHz - 1 });
    refuses({ ...ok, freqHz: LIMITS.maxFreqHz + 1 });
    refuses({ ...ok, freqHz: 100_000_000.5 });
  });
  it('level', () => {
    accepts({ ...ok, levelDbm: LIMITS.maxLevelDbm });
    accepts({ ...ok, levelDbm: LIMITS.maxLevelDbm - 0.1 });
    refuses({ ...ok, levelDbm: LIMITS.maxLevelDbm + 0.1 });
    accepts({ ...ok, levelDbm: LIMITS.minLevelDbm });
    accepts({ ...ok, levelDbm: LIMITS.minLevelDbm + 0.1 });
    refuses({ ...ok, levelDbm: LIMITS.minLevelDbm - 0.1 });
  });
  it('tuner gain', () => {
    accepts({ ...ok, tunerGainDb: 0 });
    accepts({ ...ok, tunerGainDb: 0.1 });
    refuses({ ...ok, tunerGainDb: -0.1 });
    accepts({ ...ok, tunerGainDb: LIMITS.maxTunerGainDb });
    accepts({ ...ok, tunerGainDb: LIMITS.maxTunerGainDb - 0.1 });
    refuses({ ...ok, tunerGainDb: LIMITS.maxTunerGainDb + 0.1 });
  });
  it('attenuation floor and the single-attenuator band', () => {
    const base = { ...ok, levelDbm: -10, tunerGainDb: 20 };
    accepts({ ...base, attenuationDb: LIMITS.minAttenuationDb });
    accepts({ ...base, attenuationDb: LIMITS.minAttenuationDb + 0.1 });
    refuses({ ...base, attenuationDb: LIMITS.minAttenuationDb - 0.1 });
    // just below full attenuation the single-attenuator limits still apply; at 60 they do not
    refuses({ ...ok, attenuationDb: LIMITS.fullAttenuationDb - 0.1 });
    accepts({ ...ok, attenuationDb: LIMITS.fullAttenuationDb });
    accepts({ ...ok, attenuationDb: LIMITS.fullAttenuationDb + 0.1 });
  });
  it('single-attenuator level and gain limits', () => {
    const one = { ...ok, attenuationDb: 45, levelDbm: LIMITS.singleAttenuatorMaxLevelDbm, tunerGainDb: LIMITS.singleAttenuatorMaxGainDb };
    accepts(one);
    accepts({ ...one, levelDbm: one.levelDbm - 0.1, tunerGainDb: one.tunerGainDb - 0.1 });
    refuses({ ...one, levelDbm: one.levelDbm + 0.1 });
    refuses({ ...one, tunerGainDb: one.tunerGainDb + 0.1 });
  });
  it('declared level at the RTL input: -40 dBm accepted, above refused', () => {
    // 60 dB cannot reach the ceiling with a -7 dBm maximum; use 30 dB with the single-attenuator band to compare against -40.
    expect(inputLevelDbm({ levelDbm: -10, attenuationDb: 30 })).toBe(-40);
    accepts({ ...ok, attenuationDb: 30, levelDbm: -10, tunerGainDb: 20 });
    refuses({ ...ok, attenuationDb: 30, levelDbm: -9.9, tunerGainDb: 20 });
  });
});

describe('round 2 plan (offline)', () => {
  it('the default plan is safe at 60 dB and refused at 30 dB, and the dry-run text lists every point with a verdict', () => {
    const plan = buildPlan(DEFAULT_PLAN);
    const text = formatPlan(plan, 60);
    expect(text.split('\n').length).toBe(plan.length + 1);
    expect(text).toContain('safety: pass');
    expect(() => formatPlan(plan, 30)).toThrow(SafetyError);
    expect(() => formatPlan(plan, Number.NaN)).toThrow(SafetyError);
  });
  it('pointMeta records the declared plan and marks a noise point without tone fields', () => {
    const plan = buildPlan(DEFAULT_PLAN);
    const tone = plan.find((p) => p.id === 'tone-f100-g20p7-l000');
    if (!tone) throw new Error('plan point missing');
    const g = (pointMeta(tone, 60, '2026-01-01T00:00:00.000Z').global ?? {}) as Record<string, unknown>;
    expect(g['rftk:kind']).toBe('tone');
    expect(g['rftk:attenuation_db']).toBe(60);
    expect(g['rftk:generator_level_dbm']).toBe(-15);
    expect(g['rftk:tuner_gain_db']).toBe(20.7);
    expect(g['core:sample_rate']).toBe(FS);
    const noise = plan.find((p) => p.kind === 'noise');
    if (!noise) throw new Error('noise point missing');
    const n = (pointMeta(noise, 60).global ?? {}) as Record<string, unknown>;
    expect(n['rftk:kind']).toBe('noise');
    for (const k of ['rftk:tone_hz', 'rftk:generator_level_dbm', 'rftk:attenuation_db']) expect(k in n).toBe(false);
  });
});

describe('hw:round2 plan printer', () => {
  it('prints the plan for a declared attenuation and exits 0', () => {
    const r = printPlan(['--', '--attenuation-db', '60', '--only', 'f100-g20p7-l000']);
    expect(r.code).toBe(0);
    expect(r.stdout[0]).toContain('1 points');
  });
  it('accepts --dry-run as a no-op', () => {
    expect(printPlan(['--attenuation-db', '60', '--dry-run']).code).toBe(0);
  });
  it('refuses without a usable attenuation, and for an unsafe one', () => {
    expect(printPlan([]).code).toBe(2);
    expect(printPlan(['--attenuation-db', 'abc']).code).toBe(2);
    expect(printPlan(['--attenuation-db', '']).code).toBe(2);
    expect(printPlan(['--attenuation-db', '30']).code).toBe(1);
  });
  it('refuses every retired live option', () => {
    for (const f of RETIRED_FLAGS) {
      const r = printPlan(['--attenuation-db', '60', f, 'x']);
      expect(r.code).toBe(2);
      expect(r.stderr[0]).toContain(f);
    }
    expect([...RETIRED_FLAGS]).toEqual(['--port', '--rtl-sdr', '--out', '--settle-ms']);
  });
});
