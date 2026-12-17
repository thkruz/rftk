import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rdsBlockType } from '../../demod/src/rds.js';
import {
  RDS_OFFSET,
  rdsBaseband,
  rdsBitStream,
  rdsBlock,
  rdsCheckword,
  rdsDifferentialEncode,
  rdsGroupBits,
  rdsGroups,
  rdsPolyMod,
} from '../src/rds.js';

const v = JSON.parse(readFileSync(new URL('./vectors/rds-vectors.json', import.meta.url), 'utf8')) as {
  fs: number;
  injection: number;
  groups: number[][];
  checkwords: number[];
  blocks: number[];
  diffBits: number[];
  index: number[];
  baseband: number[];
  signal: number[];
};

describe('checkword arithmetic (self-consistency)', () => {
  it('syndrome of a valid block equals the offset word syndrome, for every offset and 2000 words', () => {
    let s = 12345;
    const offs = Object.values(RDS_OFFSET);
    for (let i = 0; i < 2000; i++) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      const info = (s >> 5) & 0xffff;
      for (const o of offs) {
        const blk = rdsBlock(info, o);
        expect(rdsPolyMod(blk, 26)).toBe(o);
      }
    }
  });

  it('the five offset words have distinct, non-zero syndromes under both conventions', () => {
    const offs = Object.values(RDS_OFFSET);
    expect(new Set(offs.map((o) => rdsPolyMod(o, 10))).size).toBe(5);
    expect(new Set(offs.map((o) => rdsPolyMod(o, 10, 10))).size).toBe(5);
    expect(offs.every((o) => rdsPolyMod(o, 10, 10) !== 0)).toBe(true);
  });

  it("offset words equal the tabulated syndromes times x^16 modulo the generator (A, B, C, C', D)", () => {
    // Commonly tabulated syndromes of the five offset words; offset = syndrome * x^16 mod g (checked by hand, 2026-12).
    const table = { A: 0x3d8, B: 0x3d4, C: 0x25c, Cp: 0x3cc, D: 0x258 } as const;
    for (const k of ['A', 'B', 'C', 'Cp', 'D'] as const) expect(rdsPolyMod(table[k], 10, 16)).toBe(RDS_OFFSET[k]);
  });

  it('hand-worked checkwords: 0x0000 with offset A gives 0x0FC; 0x0001 gives x^10 mod g = 0x1B9, XOR 0x0FC = 0x145', () => {
    expect(rdsCheckword(0x0000)).toBe(0);
    expect(rdsBlock(0x0000, RDS_OFFSET.A) & 0x3ff).toBe(0x0fc);
    expect(rdsCheckword(0x0001)).toBe(0x1b9);
    expect(rdsBlock(0x0001, RDS_OFFSET.A) & 0x3ff).toBe(0x145);
  });

  it('every single-bit and burst error up to 10 bits changes the syndrome (never a valid block of the same type)', () => {
    const blk = rdsBlock(0xbeef, RDS_OFFSET.B);
    expect(rdsBlockType(blk)).toBe('B');
    for (let len = 1; len <= 10; len++) {
      for (let pos = 0; pos + len <= 26; pos++) {
        // burst with both end bits flipped and a pattern inside
        for (const inner of [0, 0x155, 0x3ff]) {
          const mask = ((1 << (len - 1)) | 1 | (inner & ((1 << len) - 1))) << pos;
          expect(rdsBlockType((blk ^ mask) >>> 0)).not.toBe('B');
        }
      }
    }
  });

  it('a block with a wrong offset word is not accepted as another type', () => {
    expect(rdsBlockType(rdsBlock(0x1234, RDS_OFFSET.A))).toBe('A');
    expect(rdsBlockType(rdsBlock(0x1234, RDS_OFFSET.D))).toBe('D');
    expect(rdsBlockType(rdsBlock(0x1234, 0x155))).toBeNull();
  });
});

describe('encoder against the Python reference', () => {
  const groups = v.groups.map((w) => ({ words: w as [number, number, number, number] }));
  it('checkwords and 26-bit blocks are identical', () => {
    expect(v.groups.flat().map(rdsCheckword)).toEqual(v.checkwords);
    const blocks: number[] = [];
    for (const g of groups) {
      const bits = rdsGroupBits(g);
      for (let k = 0; k < 4; k++) {
        let b = 0;
        for (let i = 0; i < 26; i++) b = b * 2 + (bits[k * 26 + i] as number);
        blocks.push(b);
      }
    }
    expect(blocks).toEqual(v.blocks);
  });
  it('differential bits are identical', () => {
    const bits = groups.flatMap(rdsGroupBits);
    expect(rdsDifferentialEncode(bits)).toEqual(v.diffBits);
    expect(rdsBitStream(groups, 0, v.diffBits.length)).toEqual(v.diffBits);
  });
  it('subcarrier waveform matches the numerically shaped reference', () => {
    const x = rdsBaseband(groups, v.fs, 0.2, { injection: v.injection });
    let worst = 0;
    v.index.forEach((n, i) => {
      if (n < x.length) worst = Math.max(worst, Math.abs((x[n] as number) - (v.signal[i] as number)));
    });
    // injection 0.02, pulse tails truncated at 5 bit periods: expect well below 1e-4 of full scale
    expect(worst).toBeLessThan(1e-4);
  });
});

describe('encoder behaviour', () => {
  const st = { pi: 0x54a8, programmeService: 'RFTK FM1', programmeType: 10, radioText: 'Hello radio text' };
  it('is deterministic and independent of start in the repeated stream', () => {
    const a = rdsBaseband(st, 192000, 0.05);
    const b = rdsBaseband(st, 192000, 0.05);
    expect(Array.from(a)).toEqual(Array.from(b));
  });
  it('bit stream parity continues across cycles and seeks', () => {
    const gs = rdsGroups(st);
    const full = rdsBitStream(gs, 0, gs.length * 104 * 2 + 50);
    for (const start of [0, 77, gs.length * 104, gs.length * 104 + 13]) {
      expect(rdsBitStream(gs, start, 120)).toEqual(full.slice(start, start + 120));
    }
  });
  it('injection scales the output, level reported', () => {
    const a = rdsBaseband(st, 192000, 0.5, { injection: 0.02 });
    const b = rdsBaseband(st, 192000, 0.5, { injection: 0.04 });
    let pa = 0;
    let pk = 0;
    for (let i = 0; i < a.length; i++) {
      pa += (a[i] as number) ** 2;
      pk = Math.max(pk, Math.abs(a[i] as number));
      expect((b[i] as number) / ((a[i] as number) || 1)).toBeCloseTo(a[i] === 0 ? 0 : 2, 3);
    }
    const rms = Math.sqrt(pa / a.length);
    // injection 0.02: peak between 1x and 3x injection, RMS between 0.2x and 1x injection
    expect(pk).toBeGreaterThan(0.02);
    expect(pk).toBeLessThan(0.06);
    expect(rms).toBeGreaterThan(0.004);
    expect(rms).toBeLessThan(0.02);
  });
  it('energy sits near 57 kHz (inside 54.6 to 59.4 kHz)', () => {
    const fs = 192000;
    const n = 1 << 16;
    const x = rdsBaseband(st, fs, n / fs);
    const bin = (f: number): number => {
      let re = 0;
      let im = 0;
      for (let i = 0; i < n; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
        const p = (2 * Math.PI * f * i) / fs;
        re += w * (x[i] as number) * Math.cos(p);
        im += w * (x[i] as number) * Math.sin(p);
      }
      return re * re + im * im;
    };
    let inband = 0;
    let out = 0;
    for (let f = 50000; f <= 64000; f += 250) {
      const e = bin(f);
      if (f >= 54600 && f <= 59400) inband += e;
      else out += e;
    }
    expect(out / inband).toBeLessThan(0.01);
  });
  it('stereo flag sets decoder identification d0 in segment 3 only', () => {
    const mono = rdsGroups({ ...st });
    const stereo = rdsGroups({ ...st, stereo: true });
    const g0 = (gs: ReturnType<typeof rdsGroups>) => gs.filter((g) => g.words[1] >> 12 === 0);
    for (const g of g0(mono)) expect((g.words[1] >> 2) & 1).toBe(0);
    for (const g of g0(stereo)) expect((g.words[1] >> 2) & 1).toBe((g.words[1] & 3) === 3 ? 1 : 0);
    // Everything else in the groups is unchanged.
    for (let i = 0; i < mono.length; i++) {
      const a = (mono[i] as { words: number[] }).words;
      const b = (stereo[i] as { words: number[] }).words;
      expect([a[0], a[2], a[3]]).toEqual([b[0], b[2], b[3]]);
      expect((a[1] as number) & ~4).toBe((b[1] as number) & ~4);
    }
  });
  it('output is a function of the absolute sample index: pieces rendered with startSample join exactly', () => {
    const fs = 192000;
    const whole = rdsBaseband(st, fs, 0.6, { injection: 0.02 });
    // cuts at odd sample counts, a bit boundary (fs / 1187.5 = 161.68 samples per bit) and deep into the stream
    for (const cut of [1, 777, 40000, 40001, 100123]) {
      const a = rdsBaseband(st, fs, cut / fs, { injection: 0.02 });
      const b = rdsBaseband(st, fs, (whole.length - cut) / fs + 1e-9, { injection: 0.02, startSample: cut });
      let worst = 0;
      for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs((a[i] as number) - (whole[i] as number)));
      for (let i = 0; i < b.length && cut + i < whole.length; i++) {
        worst = Math.max(worst, Math.abs((b[i] as number) - (whole[cut + i] as number)));
      }
      expect(worst).toBeLessThan(1e-6);
    }
  });
  it('rejects invalid input', () => {
    expect(() => rdsGroups({ ...st, programmeService: 'TOOLONGNAME' })).toThrow(RangeError);
    expect(() => rdsGroups({ ...st, programmeType: 40 })).toThrow(RangeError);
    expect(() => rdsBaseband(st, 100000, 0.1)).toThrow(RangeError);
  });
});
