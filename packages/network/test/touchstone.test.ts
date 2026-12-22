import { describe, expect, it } from 'vitest';
import {
  createNetworkTrace,
  NETWORK_MAX_POINTS,
  NETWORK_MAX_TEXT_BYTES,
  readTouchstone,
  sampleAt,
  twoPortSAt,
  writeTouchstone,
} from '../src';
import { c, expectComplexClose, expectTraceClose, fixture, forwardOnly, twoPort } from './helpers';

const S1 = '# Hz S RI R 50\n1000 0.5 0.25\n2000 0.1 -0.1\n';
const S2 = (row = '1000 0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8') => `# Hz S RI R 50\n${row}\n`;
const rej = (text: string, ports: 1 | 2, re: RegExp) => {
  expect(() => readTouchstone(text, ports)).toThrow(re);
  try {
    readTouchstone(text, ports);
  } catch (e) {
    expect((e as Error).name).toBe('RftkDomainError');
  }
};

describe('reader: option line and defaults', () => {
  it('defaults: empty option line means GHz, S, MA, R 50', () => {
    const t = readTouchstone(fixture('defaults.s1p'), 1);
    expect(t.referenceOhms).toBe(50);
    expect([...t.frequenciesHz]).toEqual([1e9, 2e9]);
    expect(t.channels.s11?.[0]).toEqual({ re: 0.5, im: 0 });
  });
  it('partial option lines keep the other defaults', () => {
    expect(readTouchstone('# MHz\n1 0.5 0\n', 1).channels.s11?.[0]).toEqual({ re: 0.5, im: 0 }); // MA default
    expect(readTouchstone('# RI\n1 0.5 0.5\n', 1).frequenciesHz[0]).toBe(1e9); // GHz default
    expect(readTouchstone('# MHz RI\n1 0.5 0.5\n', 1).referenceOhms).toBe(50);
    expect(readTouchstone('# R 75\n1 0.5 0\n', 1).referenceOhms).toBe(75);
  });
  it('is case-insensitive and accepts any option order and every unit', () => {
    for (const [u, f] of [
      ['hz', 1],
      ['KHZ', 1e3],
      ['mHz', 1e6],
      ['GHZ', 1e9],
    ] as const) {
      expect(readTouchstone(`# ${u} s ri r 50\n2 0 0\n`, 1).frequenciesHz[0]).toBe(2 * f);
    }
    const t = readTouchstone('# r 75 ri s MHz\n2 0.5 0.5\n', 1);
    expect(t.referenceOhms).toBe(75);
    expect(t.frequenciesHz[0]).toBe(2e6);
    expect(readTouchstone('#MHz S RI\n2 0.5 0.5\n', 1).frequenciesHz[0]).toBe(2e6);
  });
  it('reads a non-50 reference and keeps it', () => {
    const t = readTouchstone(fixture('khz-ri-r75.s1p'), 1);
    expect(t.referenceOhms).toBe(75);
    expect([...t.frequenciesHz]).toEqual([1e5, 2e5, 3e5]);
  });
  it('angles are degrees: 90 degrees is +j', () => {
    expectComplexClose(readTouchstone('# Hz S MA\n1 2 90\n', 1).channels.s11?.[0] as any, { re: 0, im: 2 }, 1e-12, 1e-15);
    expectComplexClose(readTouchstone('# Hz S MA\n1 1 180\n', 1).channels.s11?.[0] as any, { re: -1, im: 0 }, 1e-12, 1e-15);
  });
  it('DB is 20 log10 magnitude: -20 dB is 0.1, +6.0206 dB is 2', () => {
    expect(readTouchstone('# Hz S DB\n1 -20 0\n', 1).channels.s11?.[0]?.re).toBeCloseTo(0.1, 14);
    expect(readTouchstone('# Hz S DB\n1 20 0\n', 1).channels.s11?.[0]?.re).toBeCloseTo(10, 12);
    expect(readTouchstone('# Hz S MA\n1 0.1 0\n', 1).channels.s11?.[0]?.re).toBe(0.1);
  });
  it('two-port column order is S11 S21 S12 S22', () => {
    const t = readTouchstone(S2(), 2);
    expect(sampleAt(t, 's11', 1000)).toEqual(c(0.1, 0.2));
    expect(sampleAt(t, 's21', 1000)).toEqual(c(0.3, 0.4));
    expect(sampleAt(t, 's12', 1000)).toEqual(c(0.5, 0.6));
    expect(sampleAt(t, 's22', 1000)).toEqual(c(0.7, 0.8));
    expect(t.portCount).toBe(2);
  });
  it('comments anywhere, blank lines, tabs, wrapped rows', () => {
    const t = readTouchstone(fixture('wrapped-ma-r100.s2p'), 2);
    expect(t.frequenciesHz.length).toBe(3);
    expect(t.referenceOhms).toBe(100);
    expect(t.channels.s22?.[2]?.re).toBeCloseTo(0.3 * Math.cos((160 * Math.PI) / 180), 14);
    expect(readTouchstone('! only a comment first\n\n# Hz S RI ! trailing\n\t1\t0.5\t0.5\t! c\n', 1).frequenciesHz[0]).toBe(1);
  });
  it('does not guess the port count from the data', () => {
    rej(S2(), 1, /too many values on the line: a point has 3/);
    rej(S1, 2, /file ends inside the point that starts on line 2/);
  });
});

describe('reader: rejections name the line', () => {
  it('missing option line', () => {
    rej('1000 0.5 0.25\n', 1, /line 1: data before the option line/);
    rej('! nothing\n', 1, /no option line/);
    rej('', 1, /no option line/);
  });
  it('second option line and option line after data', () => {
    rej('# Hz S RI\n# MHz S RI\n1 0 0\n', 1, /line 2: second option line/);
    rej('# Hz S RI\n1 0 0\n# MHz S RI\n2 0 0\n', 1, /line 3: option line after data/);
    rej('# Hz S RI\n1 0\n# MHz S RI\n', 1, /line 3: option line after data/);
  });
  it('parameter types other than S', () => {
    for (const p of ['Y', 'Z', 'H', 'G', 'y']) rej(`# Hz ${p} RI\n1 0 0\n`, 1, /line 1: parameter type [YZHG] is not supported, only S/);
  });
  it('version 2.0 keywords', () => {
    rej('[Version] 2.0\n# Hz S RI\n', 1, /line 1: bracketed keywords/);
    rej('# Hz S RI\n[Number of Ports] 1\n', 1, /line 2: bracketed keywords/);
    rej('# Hz S RI\n1 0 0 [End]\n', 1, /line 2/);
  });
  it('more than two ports (value counts that do not fit)', () => {
    const s3 = `# Hz S RI\n1 ${Array(18).fill('0.1').join(' ')}\n`;
    rej(s3, 2, /line 2: too many values/);
    rej(s3, 1, /line 2: too many values/);
    expect(() => readTouchstone(S1, 3 as unknown as 1)).toThrow(/portCount must be 1 or 2/);
  });
  it('noise parameter block after the S data of a two-port file', () => {
    const noise = `${S2()}${S2('2000 0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8').split('\n')[1]}\n1000 1.2 0.5 30 0.2\n`;
    rej(noise, 2, /line 4: noise parameter block/);
    rej(`# Hz S RI\n2000 0 0 0 0 0 0 0 0\n1000 0 0 0 0\n`, 2, /noise parameter block/);
  });
  it('non-finite and non-numeric tokens', () => {
    for (const tok of ['nan', 'NaN', 'inf', '-inf', 'Infinity', '1e999', '0x10', '1,5', '--1', 'abc', '1e', '.', '+', '1_0', '1.2.3']) {
      rej(`# Hz S RI\n1 ${tok} 0\n`, 1, /line 2: ".*" is not a finite decimal number|is not finite/);
    }
    rej('# Hz S RI\nnan 0 0\n', 1, /line 2/);
    rej('# Hz S DB\n1 99999 0\n', 1, /line 2: dB value 99999 is outside \[-2000, 2000\] dB/);
  });
  it('wrong value counts', () => {
    rej('# Hz S RI\n1 0.5\n', 1, /file ends inside the point that starts on line 2: 2 of 3/);
    rej('# Hz S RI\n1 0.5 0.5 0.5\n', 1, /line 2: too many values on the line: a point has 3/);
    rej('# Hz S RI\n1 0.5 0.5\n2 0.5\n', 1, /file ends inside the point that starts on line 3/);
    rej('# Hz S RI\n1 0.5 0.5\n2 0.5\n3 0.5 0.5\n', 1, /line 4: too many values/);
  });
  it('non-increasing, duplicated and negative frequencies', () => {
    rej('# Hz S RI\n2 0 0\n1 0 0\n', 1, /line 3: frequency 1 is not greater than the previous point/);
    rej('# Hz S RI\n2 0 0\n2 0 0\n', 1, /line 3: .*strictly increase/);
    rej('# Hz S RI\n-1 0 0\n', 1, /line 2: frequency -1 is negative/);
    rej('# Hz S RI\n-0 0 0\n', 1, /line 2: frequency -0 is negative/);
    rej('# MHz S RI\n1e308 0 0\n', 1, /line 2: frequency is not finite after the unit factor/);
    expect(readTouchstone('# Hz S RI\n0 0 0\n1 0 0\n', 1).frequenciesHz[0]).toBe(0);
  });
  it('zero, negative, complex and malformed reference impedance', () => {
    for (const r of ['0', '-50', '50+j0', '50j', 'abc', '1e999']) rej(`# Hz S RI R ${r}\n1 0 0\n`, 1, /line 1: reference resistance/);
    rej('# Hz S RI R\n1 0 0\n', 1, /line 1: R needs a resistance value/);
    rej('# Hz S RI R 50 R 60\n1 0 0\n', 1, /given twice/);
  });
  it('unknown and repeated option tokens', () => {
    rej('# Hz S RI foo\n1 0 0\n', 1, /unknown option-line token "foo"/);
    rej('# Hz MHz S RI\n1 0 0\n', 1, /frequency unit given twice/);
    rej('# Hz S S RI\n1 0 0\n', 1, /parameter type given twice/);
    rej('# Hz S RI MA\n1 0 0\n', 1, /data format given twice/);
  });
  it('negative magnitude in MA', () => {
    rej('# Hz S MA\n1 -0.5 0\n', 1, /line 2: negative magnitude/);
  });
  it('no data points', () => {
    rej('# Hz S RI\n', 1, /no data points/);
  });
  it('rejects bad port count and non-string input', () => {
    expect(() => readTouchstone(5 as unknown as string, 1)).toThrow(/must be a string/);
    expect(() => readTouchstone(S1, 0 as unknown as 1)).toThrow(/portCount/);
  });
});

describe('reader: limits are checked before parsing', () => {
  it('accepts the maximum point count and rejects one more at that line', () => {
    const mk = (n: number) => `# Hz S RI\n${Array.from({ length: n }, (_, i) => `${i + 1} 0.5 0.5`).join('\n')}\n`;
    expect(readTouchstone(mk(NETWORK_MAX_POINTS), 1).frequenciesHz.length).toBe(NETWORK_MAX_POINTS);
    rej(mk(NETWORK_MAX_POINTS + 1), 1, new RegExp(`line ${NETWORK_MAX_POINTS + 2}: more than ${NETWORK_MAX_POINTS} points`));
  });
  it('rejects oversized text by byte length before any line is read', () => {
    const big = `# Hz S RI\n${'!'.repeat(NETWORK_MAX_TEXT_BYTES)}\n`;
    rej(big, 1, /larger than 8388608 bytes/);
    // multi-byte characters: code units are under the limit but bytes are over it
    const wide = `# Hz S RI\n1 0 0 !${'\u00e9'.repeat(NETWORK_MAX_TEXT_BYTES / 2)}\n`;
    expect(wide.length).toBeLessThan(NETWORK_MAX_TEXT_BYTES);
    rej(wide, 1, /larger than/);
    const exact = `# Hz S RI\n1 0 0\n!${'a'.repeat(NETWORK_MAX_TEXT_BYTES - 18)}`;
    expect(exact.length).toBe(NETWORK_MAX_TEXT_BYTES - 1);
    expect(readTouchstone(exact, 1).frequenciesHz.length).toBe(1);
    const atLimit = `# Hz S RI\n1 0 0\n!${'a'.repeat(NETWORK_MAX_TEXT_BYTES - 17)}`;
    expect(atLimit.length).toBe(NETWORK_MAX_TEXT_BYTES);
    expect(readTouchstone(atLimit, 1).frequenciesHz.length).toBe(1);
    rej(`${atLimit}a`, 1, /larger than/);
    const fourByte = `# Hz S RI\n1 0 0\n!${'\u{1F600}'.repeat((NETWORK_MAX_TEXT_BYTES - 17) / 4)}`;
    expect(readTouchstone(fourByte, 1).frequenciesHz.length).toBe(1);
    rej(`${fourByte}${'\u{1F600}'}`, 1, /larger than/);
    const threeByte = `# Hz S RI\n1 0 0\n!${'\u20ac'.repeat(Math.ceil(NETWORK_MAX_TEXT_BYTES / 3))}`;
    rej(threeByte, 1, /larger than/);
  });
});

describe('failure injection', () => {
  const full = writeTouchstone(twoPort([1e6, 2e6, 3e6], { s11: c(0.1, 0.1), s21: c(0.5, -0.2), s12: c(0.05, 0.01), s22: c(0.2, 0) }));
  it('truncated file and a file cut mid-row', () => {
    rej(full.slice(0, full.indexOf('\n') + 5), 2, /line|no option/);
    const cut = full.slice(0, full.lastIndexOf(' '));
    rej(cut, 2, /file ends inside the point/);
    rej(full.slice(0, 10), 2, /no data|no option|unknown/);
  });
  it('CRLF, lone CR and mixed line endings read like LF', () => {
    const ref = readTouchstone(full, 2);
    expectTraceClose(readTouchstone(full.replace(/\n/gu, '\r\n'), 2), ref);
    expectTraceClose(readTouchstone(full.replace(/\n/gu, '\r'), 2), ref);
    expectTraceClose(readTouchstone(full.replace(/\n/gu, '\n\r\n\r'), 2), ref);
  });
  it('line numbers count every terminator style once', () => {
    rej('# Hz S RI\r\n1 0 0\r\nbad 0 0\r\n', 1, /line 3/);
    rej('# Hz S RI\r1 0 0\rbad 0 0\r', 1, /line 3/);
    rej('# Hz S RI\n\n\n\nbad 0 0\n', 1, /line 5/);
  });
  it('a leading byte-order mark is tolerated, a mid-file one is not', () => {
    expect(readTouchstone(`\ufeff${S1}`, 1).frequenciesHz.length).toBe(2);
    rej(`# Hz S RI\n\ufeff1 0 0\n`, 1, /non-ASCII/);
    rej(`# Hz S RI\n1 0 0\n\u00a0\n`, 1, /non-ASCII/);
  });
  it('tabs separate values', () => {
    expect(readTouchstone('#\tHz\tS\tRI\n1\t0.5\t0.5\n', 1).channels.s11?.[0]).toEqual(c(0.5, 0.5));
  });
  it('an option line after data and duplicated frequencies', () => {
    rej(`${S1}# MHz S MA\n`, 1, /line 4: option line after data/);
    rej('# Hz S RI\n1 0 0\n1 0 0\n', 1, /strictly increase/);
  });
  it('a binary blob and control characters', () => {
    rej(`# Hz S RI\n${String.fromCharCode(0, 1, 2, 255, 254)}\n`, 1, /control character 0x0/);
    rej('# Hz S RI\n1 0 0 !comment\u0000\n', 1, /line 2: control character 0x0/);
    rej('# Hz S RI\n1 0 0\u007f\n', 1, /control character 0x7f/);
    rej('\u0001# Hz S RI\n', 1, /control character 0x1/);
    rej(`\u00ff\u00fe${'\u0000'.repeat(100)}`, 1, /control character|non-ASCII/);
    rej('# Hz S RI\n1 0 \u00e9\n', 1, /non-ASCII/);
    expect(readTouchstone('# Hz S RI ! caf\u00e9\n1 0 0\n', 1).frequenciesHz.length).toBe(1);
  });
  it('very long garbage tokens give a bounded message', () => {
    try {
      readTouchstone(`# Hz S RI\n1 ${'z'.repeat(5000)} 0\n`, 1);
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message.length).toBeLessThan(200);
    }
  });
});

describe('measuredChannels (declared channels)', () => {
  const fwd = '# Hz S RI\n1000 0.1 0.2 0.3 0.4 0 0 0 0\n2000 0.2 0.1 0.4 0.3 0 0 0 0\n';
  it('default keeps every column and says the channels are undeclared', () => {
    const t = readTouchstone(fwd, 2);
    expect(t.channelsDeclared).toBe(false);
    expect([...t.presentChannels]).toEqual(['s11', 's21', 's12', 's22']);
    expect(readTouchstone(S1, 1).channelsDeclared).toBe(false);
  });
  it('declared channels drop the others: absent, never zero', () => {
    const t = readTouchstone(fwd, 2, { measuredChannels: ['s21', 's11'] });
    expect(t.channelsDeclared).toBe(true);
    expect([...t.presentChannels]).toEqual(['s11', 's21']);
    expect(t.channels.s12).toBeUndefined();
    expect(t.channels.s22).toBeUndefined();
    expect(sampleAt(t, 's21', 1000)).toEqual(c(0.3, 0.4));
    expect(() => sampleAt(t, 's12', 1000)).toThrow(/absent/);
    expect(() => twoPortSAt(t, 1000)).toThrow(/absent: s12, s22/);
    expect(t.orientation).toEqual({ s11: 1, s21: 1 });
  });
  it('declaring every column keeps all four and marks them declared', () => {
    const t = readTouchstone(fwd, 2, { measuredChannels: ['s11', 's21', 's12', 's22'] });
    expect(t.presentChannels.length).toBe(4);
    expect(t.channelsDeclared).toBe(true);
    expect(twoPortSAt(t, 1000).s12).toEqual(c(0));
  });
  it('rejects empty, unknown, duplicate and out-of-file declarations', () => {
    expect(() => readTouchstone(fwd, 2, { measuredChannels: [] })).toThrow(/non-empty/);
    expect(() => readTouchstone(fwd, 2, { measuredChannels: ['s33' as 's11'] })).toThrow(/s33/);
    expect(() => readTouchstone(fwd, 2, { measuredChannels: ['s11', 's11'] })).toThrow(/twice/);
    expect(() => readTouchstone(S1, 1, { measuredChannels: ['s21'] })).toThrow(/not a column of a 1-port/);
    expect(() => readTouchstone(S1, 1, { measuredChannels: 's11' as unknown as 's11'[] })).toThrow(/non-empty array/);
    expect(readTouchstone(S1, 1, { measuredChannels: ['s11'] }).channelsDeclared).toBe(true);
  });
});

describe('writer', () => {
  const full = twoPort([1e6, 2.5e6], { s11: c(0.1, 0.2), s21: c(0.3, -0.4), s12: c(0.05, 0.06), s22: c(-0.2, 0.7) }, 75);
  it('writes a version 1 header and one line per point in S11 S21 S12 S22 order', () => {
    const text = writeTouchstone(full);
    const lines = text.split('\n');
    expect(lines[0]?.startsWith('!')).toBe(true);
    expect(lines[1]).toBe('# Hz S RI R 75');
    expect(lines[2]).toBe('1000000 0.1 0.2 0.3 -0.4 0.05 0.06 -0.2 0.7');
    expect(text.endsWith('\n')).toBe(true);
    expect(lines.length).toBe(5);
  });
  it('MA and DB forms and the unit option', () => {
    const t = twoPort([2e9], { s11: c(0, 1), s21: c(0.1, 0), s12: c(0, 0.01), s22: c(-1, 0) });
    const ma = writeTouchstone(t, { format: 'MA', unit: 'GHz' }).split('\n');
    expect(ma[1]).toBe('# GHz S MA R 50');
    const [f, m11, a11, m21, a21, m12, a12, m22, a22] = (ma[2] as string).split(' ').map(Number);
    expect([f, m11, a11, m21, a21, m12, a12, m22, a22]).toEqual([2, 1, 90, 0.1, 0, 0.01, 90, 1, 180]);
    const db = writeTouchstone(t, { format: 'DB', unit: 'kHz' }).split('\n');
    expect(db[1]).toBe('# kHz S DB R 50');
    const v = (db[2] as string).split(' ').map(Number);
    expect(v[0]).toBe(2e6);
    expect(v[1]).toBeCloseTo(0, 12);
    expect(v[3]).toBeCloseTo(-20, 12);
    expect(v[5]).toBeCloseTo(-40, 12);
    expect(writeTouchstone(t, { unit: 'MHz' }).split('\n')[1]).toBe('# MHz S RI R 50');
  });
  it('writes a one-port file from s11', () => {
    const one = createNetworkTrace({
      frequenciesHz: [1e6],
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [c(0.25, -0.5)] },
    });
    expect(writeTouchstone(one).split('\n')[2]).toBe('1000000 0.25 -0.5');
    expectTraceClose(readTouchstone(writeTouchstone(one), 1), one);
  });
  it('REFUSES a two-port file when any channel is absent: no fake complete S2P', () => {
    const partial = forwardOnly([1e6], c(0), c(1));
    expect(() => writeTouchstone(partial)).toThrow(/absent: s12, s22.*never written as zeros/);
    for (const missing of ['s11', 's21', 's12', 's22'] as const) {
      const keep = (['s11', 's21', 's12', 's22'] as const).filter((x) => x !== missing);
      const ch: any = {};
      for (const k of keep) ch[k] = [c(0.1)];
      const t = createNetworkTrace({ frequenciesHz: [1e6], referenceOhms: 50, portCount: 2, presentChannels: keep, channels: ch });
      expect(() => writeTouchstone(t)).toThrow(new RegExp(`absent: ${missing}`));
    }
  });
  it('refuses a one-port trace without s11 and invalid points and zero in DB', () => {
    const flagged = createNetworkTrace({
      frequenciesHz: [1, 2],
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [c(0.1), c(0.1)] },
      validity: [{ valid: true }, { valid: false, reason: 'r' }],
    });
    expect(() => writeTouchstone(flagged)).toThrow(/point 1 is flagged invalid/);
    const z = twoPort([1e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) });
    expect(() => writeTouchstone(z, { format: 'DB' })).toThrow(/s11 at point 0 is zero/);
    expect(writeTouchstone(z, { format: 'MA' })).toContain('0 0 1 0 1 0 0 0');
    expect(() => writeTouchstone(z, { format: 'XX' as 'RI' })).toThrow(/unknown format/);
    expect(() => writeTouchstone(z, { unit: 'THz' as 'Hz' })).toThrow(/unknown frequency unit/);
  });
  it('round trip: read what was written, in all formats and units', () => {
    const t = readTouchstone(fixture('asym-db.s2p'), 2);
    for (const format of ['RI', 'MA', 'DB'] as const) {
      for (const unit of ['Hz', 'kHz', 'MHz', 'GHz'] as const) {
        const back = readTouchstone(writeTouchstone(t, { format, unit }), 2);
        expectTraceClose(back, t, 1e-13);
        expect(back.channelsDeclared).toBe(false);
      }
    }
  });
  it('round trip keeps s12 and s21 apart', () => {
    const back = readTouchstone(writeTouchstone(full), 2);
    expect(sampleAt(back, 's21', 1e6)).toEqual(c(0.3, -0.4));
    expect(sampleAt(back, 's12', 1e6)).toEqual(c(0.05, 0.06));
    expect(sampleAt(back, 's11', 1e6)).toEqual(c(0.1, 0.2));
    expect(sampleAt(back, 's22', 1e6)).toEqual(c(-0.2, 0.7));
    expect(back.referenceOhms).toBe(75);
  });
});
