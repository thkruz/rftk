import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

// Printed entries of ETSI EN 302 307-2 V1.4.1 (2024-08) Tables 20a, 20b and 20c, read from the text layer of the standard
// by validation/reference/modem-dvbs2x-table20.py (a parser separate from the implementation).
interface Entry {
  esN0Db: number;
  printedDecimals: number;
  note?: number;
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/modem-dvbs2x-table20-reference.json', import.meta.url), 'utf8')) as {
  tables: Record<rf.Dvbs2xFrame, Record<string, Entry>>;
};
const FRAMES: rf.Dvbs2xFrame[] = ['normal', 'medium', 'short'];

describe('DVB-S2X QEF Es/N0 (EN 302 307-2 V1.4.1 Tables 20a to 20c, FER 1e-5)', () => {
  it('has exactly the 39 + 3 + 22 printed entries and no others', () => {
    expect(Object.keys(rf.DVB_S2X_QEF_ES_N0_DB.normal)).toHaveLength(39);
    expect(Object.keys(rf.DVB_S2X_QEF_ES_N0_DB.medium)).toHaveLength(3);
    expect(Object.keys(rf.DVB_S2X_QEF_ES_N0_DB.short)).toHaveLength(22);
    for (const frame of FRAMES) {
      expect(Object.keys(rf.DVB_S2X_QEF_ES_N0_DB[frame]).sort()).toEqual(Object.keys(ref.tables[frame]).sort());
    }
  });

  const checkAll = (frame: rf.Dvbs2xFrame) => {
    for (const [modcod, e] of Object.entries(ref.tables[frame])) {
      const half = 0.5 * 10 ** -e.printedDecimals;
      const v = rf.dvbS2xQefEsN0Db({ frame, modcod });
      expect(Math.abs(v - e.esN0Db), `${frame} ${modcod}`).toBeLessThanOrEqual(half);
    }
  };
  it('every normal-frame entry equals the printed value to half the last printed digit', () => checkAll('normal'));
  it('every medium-frame entry equals the printed value to half the last printed digit', () => checkAll('medium'));
  it('every short-frame entry equals the printed value to half the last printed digit', () => checkAll('short'));

  it('spot values typed from the printed tables', () => {
    expect(rf.dvbS2xQefEsN0Db({ frame: 'normal', modcod: 'QPSK 2/9' })).toBeCloseTo(-2.85, 12);
    expect(rf.dvbS2xQefEsN0Db({ frame: 'normal', modcod: '256APSK 3/4' })).toBeCloseTo(19.57, 12);
    expect(rf.dvbS2xQefEsN0Db({ frame: 'medium', modcod: 'BPSK 1/5' })).toBeCloseTo(-6.85, 12);
    expect(rf.dvbS2xQefEsN0Db({ frame: 'short', modcod: 'BPSK-S 1/5' })).toBeCloseTo(-9.9, 12);
    expect(rf.dvbS2xQefEsN0Db({ frame: 'short', modcod: '32APSK 32/45' })).toBeCloseTo(12.18, 12);
  });

  it('reports the FECFRAME length of each class and of the table-note exceptions', () => {
    expect(rf.dvbS2xFecFrameBits({ frame: 'normal', modcod: 'QPSK 9/20' })).toBe(64800);
    expect(rf.dvbS2xFecFrameBits({ frame: 'normal', modcod: 'QPSK 2/9' })).toBe(61560);
    expect(rf.dvbS2xFecFrameBits({ frame: 'medium', modcod: 'BPSK 1/3' })).toBe(30780);
    expect(rf.dvbS2xFecFrameBits({ frame: 'short', modcod: 'QPSK 8/15' })).toBe(16200);
    expect(rf.dvbS2xFecFrameBits({ frame: 'short', modcod: 'BPSK-S 11/45' })).toBe(15390);
    expect(rf.dvbS2xFecFrameBits({ frame: 'short', modcod: 'BPSK 4/15' })).toBe(14976);
  });

  it('states the FER criterion apart from the DVB-S2 PER 1e-7 table, and throws for unlisted entries', () => {
    expect(rf.DVB_S2X_QEF_CRITERION.criterion).toBe('FER');
    expect(rf.DVB_S2X_QEF_CRITERION.errorRatio).toBe(1e-5);
    expect(() => rf.dvbS2xQefEsN0Db({ frame: 'normal', modcod: 'BPSK 1/5' })).toThrow(RangeError);
    expect(() => rf.dvbS2xQefEsN0Db({ frame: 'short', modcod: 'toString' })).toThrow(RangeError);
    expect(() => rf.dvbS2xQefEsN0Db({ frame: 'long' as rf.Dvbs2xFrame, modcod: 'QPSK 2/9' })).toThrow(RangeError);
  });
});
