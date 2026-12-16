// Safety guard, command formatting and runner sequencing of the round 2 tinySA runner, against a fake serial port (no device touched).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPlan, DEFAULT_PLAN, formatPlan, runPlan } from '../validation/hw/round2.js';
import { checkSafety, cmd, PROMPT, SafetyError, type SerialLink, type Setting, TinySa } from '../validation/hw/tinysa.js';

function fakePort(): SerialLink & { sent: string[] } {
  const sent: string[] = [];
  let last = '';
  return {
    sent,
    send: async (l) => {
      sent.push(l);
      last = l;
    },
    readUntil: async () => `${last}\r\n${last === 'version' ? 'tinySA v1\r\n' : ''}${PROMPT}`,
    close: async () => undefined,
  };
}
const ok: Setting = { freqHz: 100_000_000, levelDbm: -7, attenuationDb: 60, tunerGainDb: 49.6 };

describe('tinySA safety guard', () => {
  it('accepts every tinySA level through 60 dB of attenuation', () => {
    for (const level of [-76, -40, -7]) expect(() => checkSafety({ ...ok, levelDbm: level })).not.toThrow();
  });
  it('limits a single 30 dB attenuator to -10 dBm and 20 dB gain', () => {
    const one = { ...ok, attenuationDb: 30, levelDbm: -10, tunerGainDb: 20 };
    expect(() => checkSafety(one)).not.toThrow();
    expect(() => checkSafety({ ...one, levelDbm: -9 })).toThrow(SafetyError);
    expect(() => checkSafety({ ...one, tunerGainDb: 20.7 })).toThrow(SafetyError);
  });
  it('refuses attenuation below 30 dB, missing attenuation, out-of-range frequency, level and gain', () => {
    expect(() => checkSafety({ ...ok, attenuationDb: 20 })).toThrow(SafetyError);
    expect(() => checkSafety({ ...ok, attenuationDb: Number.NaN })).toThrow(SafetyError);
    expect(() => checkSafety({ ...ok, attenuationDb: undefined as unknown as number })).toThrow(SafetyError);
    expect(() => checkSafety({ ...ok, freqHz: 400_000_000 })).toThrow(SafetyError);
    expect(() => checkSafety({ ...ok, levelDbm: 0 })).toThrow(SafetyError);
    expect(() => checkSafety({ ...ok, levelDbm: -90 })).toThrow(SafetyError);
    expect(() => checkSafety({ ...ok, tunerGainDb: 60 })).toThrow(SafetyError);
  });
  it('never lets the level at the RTL input exceed -40 dBm', () => {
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
});

describe('tinySA commands and runner', () => {
  it('formats the documented commands', () => {
    expect([cmd.modeLowOutput(), cmd.freq(145_000_000), cmd.level(-15), cmd.output(true), cmd.output(false), cmd.version()]).toEqual([
      'mode low output',
      'freq 145000000',
      'level -15',
      'output on',
      'output off',
      'version',
    ]);
    expect(() => cmd.freq(1.5)).toThrow(SafetyError);
  });
  it('sends nothing when the guard refuses', async () => {
    const port = fakePort();
    await expect(new TinySa(port).apply({ ...ok, attenuationDb: 10 })).rejects.toThrow(SafetyError);
    expect(port.sent).toEqual([]);
  });
  it('sets output off before the frequency and on last', async () => {
    const port = fakePort();
    await new TinySa(port).apply({ ...ok, levelDbm: -20 });
    expect(port.sent).toEqual(['mode low output', 'output off', 'freq 100000000', 'level -20', 'output on']);
  });
  it('the default plan is safe at 60 dB and refused at 30 dB, and the dry-run text lists every point', () => {
    const plan = buildPlan(DEFAULT_PLAN);
    expect(formatPlan(plan, 60).split('\n').length).toBe(plan.length + 1);
    expect(() => formatPlan(plan, 30)).toThrow(SafetyError);
  });
  it('writes metadata, and turns the output off after success, after a failed capture and after an abort', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rftk-r2-'));
    try {
      const plan = buildPlan(DEFAULT_PLAN).filter((p) => p.id === 'tone-f100-g20p7-l000');
      const base = { plan, attenuationDb: 60, outDir: dir, settleMs: 0, sleep: async () => undefined };
      const a = fakePort();
      await runPlan({ ...base, tinysa: new TinySa(a), capture: async () => undefined });
      expect(a.sent.at(-1)).toBe('output off');
      const meta = JSON.parse(readFileSync(`${dir}/tone-f100-g20p7-l000.sigmf-meta`, 'utf8')).global;
      expect(meta['rftk:kind']).toBe('tone');
      expect(meta['rftk:attenuation_db']).toBe(60);
      expect(meta['rftk:generator_level_dbm']).toBe(-15);
      expect(meta['rftk:tuner_gain_db']).toBe(20.7);
      const b = fakePort();
      await expect(
        runPlan({ ...base, tinysa: new TinySa(b), capture: async () => Promise.reject(new Error('rtl_sdr failed')) }),
      ).rejects.toThrow('rtl_sdr failed');
      expect(b.sent.at(-1)).toBe('output off');
      const c = fakePort();
      const ac = new AbortController();
      await runPlan({ ...base, tinysa: new TinySa(c), capture: async () => ac.abort(), signal: ac.signal });
      expect(c.sent.at(-1)).toBe('output off');
      await expect(
        runPlan({ ...base, attenuationDb: undefined as unknown as number, tinysa: new TinySa(fakePort()), capture: async () => undefined }),
      ).rejects.toThrow(SafetyError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
