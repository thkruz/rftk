import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CCSDS_K7_RATE_HALF,
  CCSDS_RS_255_223,
  type ConvolutionalCode,
  CRC_CATALOGUE,
  Crc,
  type CrcName,
  type CrcParameters,
  ccsdsConventionalToDual,
  ccsdsDualToConventional,
  convolutionalEncode,
  ReedSolomon,
  type ReedSolomonParameters,
  ViterbiDecoder,
  viterbiDecode,
} from '../src/index.js';

const V = JSON.parse(readFileSync(new URL('./vectors/cases.json', import.meta.url), 'utf8')) as {
  crc: (CrcParameters & { bytes: number[]; crc: number; bits: number[]; bitsCrc: number })[];
  reedSolomon: (ReedSolomonParameters & { data: number[]; check: number[] })[];
  ccsdsDual: number[];
  /** Errors in the message summed over all paths of a distance, for distances up to 20. */
  k7BitWeights: Record<string, number>;
  convolutional: (ConvolutionalCode & { sent: number[]; coded: number[]; soft: number[]; decided: number[] })[];
};
const SEED = 20261223;
const ascii = (s: string) => new TextEncoder().encode(s);
const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => Number.parseInt(b, 16));
/** Mulberry32, so noise is the same in every run. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
const gaussian = (next: () => number) => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
const bitsOf = (bytes: Uint8Array, lowFirst: boolean) =>
  Array.from(bytes).flatMap((v) => Array.from({ length: 8 }, (_, i) => (v >> (lowFirst ? i : 7 - i)) & 1));

describe('CRC', () => {
  // Check values printed in the CRC RevEng catalogue: the CRC of the nine ASCII bytes 123456789
  const CHECK: Record<CrcName, number> = {
    'CRC-8/SMBUS': 0xf4,
    'CRC-8/NRSC-5': 0xf7,
    'CRC-8/MAXIM-DOW': 0xa1,
    'CRC-14/DARC': 0x082d,
    'CRC-15/CAN': 0x059e,
    'CRC-16/ARC': 0xbb3d,
    'CRC-16/EN-13757': 0xc2b7,
    'CRC-16/GENIBUS': 0xd64e,
    'CRC-16/IBM-3740': 0x29b1,
    'CRC-16/IBM-SDLC': 0x906e,
    'CRC-16/KERMIT': 0x2189,
    'CRC-16/MODBUS': 0x4b37,
    'CRC-16/SPI-FUJITSU': 0xe5cc,
    'CRC-16/XMODEM': 0x31c3,
    'CRC-24/BLE': 0xc25a56,
    'CRC-24/OPENPGP': 0x21cf02,
    'CRC-24/OS-9': 0x200fa5,
    'CRC-32/BZIP2': 0xfc891918,
    'CRC-32/ISCSI': 0xe3069283,
    'CRC-32/ISO-HDLC': 0xcbf43926,
    'CRC-32/MPEG-2': 0x0376e6e7,
  };
  const names = Object.keys(CRC_CATALOGUE) as CrcName[];

  it('every catalogue entry gives its published check value, by bytes and by bits', () => {
    expect(names.sort()).toEqual(Object.keys(CHECK).sort());
    for (const name of names) {
      const crc = new Crc(name);
      expect([name, crc.compute(ascii('123456789'))]).toEqual([name, CHECK[name]]);
      expect([name, crc.computeBits(bitsOf(ascii('123456789'), CRC_CATALOGUE[name].reflectIn))]).toEqual([name, CHECK[name]]);
    }
  });

  it('matches polynomial long division for random parameters, widths 1 to 32, unequal reflection included', () => {
    expect(V.crc.length).toBe(48);
    for (const c of V.crc) {
      const crc = new Crc(c);
      expect(crc.compute(Uint8Array.from(c.bytes))).toBe(c.crc);
      expect(crc.computeBits(c.bits)).toBe(c.bitsCrc);
    }
  });

  it('reads a published Mode S message: DF17 8D4840D6202CC371C32CE0576098', () => {
    const modeS = new Crc({ width: 24, polynomial: 0xfff409, init: 0, reflectIn: false, reflectOut: false, xorOut: 0 });
    const message = hex('8D4840D6202CC371C32CE0576098');
    expect(modeS.compute(message.subarray(0, 11))).toBe(0x576098);
    expect(modeS.compute(message)).toBe(0);
  });

  it('finds every burst no longer than its width', () => {
    const crc = new Crc('CRC-16/XMODEM');
    const word = ascii('a burst is found');
    const right = crc.compute(word);
    for (let at = 0; at + 16 <= word.length * 8; at++) {
      for (const pattern of [0x8000, 0xffff, 0x8001, 0xa5a5]) {
        const bad = word.slice();
        for (let i = 0; i < 16; i++) if ((pattern >> (15 - i)) & 1) bad[(at + i) >> 3]! ^= 0x80 >> ((at + i) & 7);
        expect(crc.compute(bad)).not.toBe(right);
      }
    }
  });

  it('refuses parameters and bits that make no sense', () => {
    const good = CRC_CATALOGUE['CRC-16/ARC'];
    for (const width of [0, 33, 1.5]) expect(() => new Crc({ ...good, width })).toThrow(/width/);
    expect(() => new Crc({ ...good, polynomial: 0x18005 })).toThrow(/polynomial/);
    expect(() => new Crc({ ...good, polynomial: 0x8004 })).toThrow(/x\^0/);
    expect(() => new Crc({ ...good, init: -1 })).toThrow(/init/);
    expect(() => new Crc({ ...good, init: 0x10000 })).toThrow(/init/);
    expect(() => new Crc({ ...good, xorOut: 0.5 })).toThrow(/xorOut/);
    expect(() => new Crc('CRC-16/NONE' as CrcName)).toThrow(/unknown/);
    expect(() => new Crc('CRC-16/ARC').computeBits([0, 1, 2])).toThrow(/bit 2/);
  });
});

describe('Reed-Solomon', () => {
  const codes = V.reedSolomon.map((c) => ({ c, code: new ReedSolomon(c), word: [...c.data, ...c.check] }));

  it('gives the check symbols of an independent encoder', () => {
    expect(codes.length).toBe(14);
    for (const { c, code } of codes) expect(Array.from(code.encode(c.data))).toEqual(c.check);
  });

  it('gives the check symbols of the QR code tutorial example, version 1-M HELLO WORLD', () => {
    const qr = new ReedSolomon({ symbolBits: 8, fieldPolynomial: 0x11d, parity: 10, firstRoot: 0 });
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(Array.from(qr.encode(data))).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  /** Damages `errors` unknown places and marks `erasures` others, some of which are right. */
  function damage(word: number[], max: number, errors: number, erasures: number, next: () => number) {
    const places = word.map((_, i) => i);
    for (let i = places.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [places[i], places[j]] = [places[j]!, places[i]!];
    }
    const bad = word.slice();
    const wrong = places.slice(0, errors);
    const erased = places.slice(errors, errors + erasures);
    for (const at of wrong) bad[at]! ^= 1 + Math.floor(next() * max);
    for (const at of erased) if (next() < 0.7) bad[at] = Math.floor(next() * (max + 1));
    return { bad, erased, changed: word.flatMap((v, i) => (v === bad[i] ? [] : [i])) };
  }

  it('repairs every mix of errors and erasures the code can, and says where', () => {
    const next = random(SEED);
    for (const { c, code, word } of codes) {
      for (let erasures = 0; erasures <= c.parity; erasures++) {
        for (let errors = 0; 2 * errors + erasures <= c.parity; errors++) {
          if (errors + erasures > word.length) continue;
          const { bad, erased, changed } = damage(word, code.maxLength, errors, erasures, next);
          const given = bad.slice();
          const fixed = code.decode(bad, erased);
          expect(fixed && Array.from(fixed.word)).toEqual(word);
          expect(fixed?.positions).toEqual(changed);
          expect(bad).toEqual(given);
        }
      }
    }
  });

  it('refuses a word with too many errors, or gives another codeword within reach', () => {
    const next = random(SEED + 1);
    for (const { c, code, word } of codes) {
      let refused = 0;
      for (let i = 0; i < 60; i++) {
        const errors = Math.min(word.length, Math.floor(c.parity / 2) + 1 + (i % 4));
        const { bad } = damage(word, code.maxLength, errors, 0, next);
        const got = code.decode(bad);
        if (!got) {
          refused++;
          continue;
        }
        const data = got.word.subarray(0, c.data.length);
        expect(Array.from(code.encode(data))).toEqual(Array.from(got.word.subarray(c.data.length)));
        expect(got.positions.length).toBeLessThanOrEqual(c.parity / 2);
        expect(Array.from(got.word)).not.toEqual(word);
      }
      // The chance of landing near another codeword is about 1/t!
      if (c.parity >= 12) expect(refused).toBeGreaterThanOrEqual(58);
    }
  });

  it('with every check symbol spent on erasures it cannot refuse; with one more it must', () => {
    const { code, word, c } = codes.find((x) => x.c.parity === 6)!;
    const erased = Array.from({ length: c.parity }, (_, i) => i);
    const bad = word.map((v, i) => (i < c.parity ? v ^ 0x55 : v));
    expect(Array.from(code.decode(bad, erased)!.word)).toEqual(word);
    expect(code.decode(bad, [...erased, c.parity])).toBeNull();
  });

  it('CCSDS dual basis: matches the trace definition, and there and back is the identity', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(Array.from(ccsdsConventionalToDual(all))).toEqual(V.ccsdsDual);
    expect(ccsdsDualToConventional(ccsdsConventionalToDual(all))).toEqual(all);
    expect(new ReedSolomon(CCSDS_RS_255_223).parameters).toMatchObject({ parity: 32, firstRoot: 112, rootStep: 11 });
  });

  it('property: any data, any shortened length, any correctable errors', () => {
    const code = new ReedSolomon({ symbolBits: 8, fieldPolynomial: 0x11d, parity: 8, firstRoot: 1 });
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 1, maxLength: 247 }),
        fc.array(fc.tuple(fc.nat(254), fc.integer({ min: 1, max: 255 })), { maxLength: 4 }),
        (data, errors) => {
          const word = Uint8Array.from([...data, ...code.encode(data)]);
          const bad = word.slice();
          for (const [at, change] of errors) bad[at % bad.length]! ^= change;
          expect(code.decode(bad)?.word).toEqual(word);
        },
      ),
      { seed: SEED, numRuns: 300 },
    );
  });

  it('refuses a word whose errors and erasures together are one step past the limit', () => {
    // 2t + e = parity + 1 or + 2. Anything it does accept must differ from the input within the limit
    const next = random(SEED + 6);
    const code = new ReedSolomon({ symbolBits: 8, fieldPolynomial: 0x187, parity: 12, firstRoot: 120 });
    const data = Array.from({ length: 30 }, (_, i) => i * 7);
    const word = [...data, ...code.encode(data)];
    let refused = 0;
    for (let i = 0; i < 1000; i++) {
      const erasures = i % 12;
      const { bad, erased } = damage(word, 255, Math.floor((12 - erasures) / 2) + 1, erasures, next);
      const got = code.decode(bad, erased);
      if (!got) {
        refused++;
        continue;
      }
      expect(Array.from(code.encode(got.word.subarray(0, 30)))).toEqual(Array.from(got.word.subarray(30)));
      expect(2 * got.positions.filter((at) => !erased.includes(at)).length + erasures).toBeLessThanOrEqual(12);
    }
    expect(refused).toBeGreaterThan(700);
  });

  it('accepts the smallest codes there are', () => {
    const tiny = new ReedSolomon({ symbolBits: 2, fieldPolynomial: 0b111, parity: 1, firstRoot: 0 });
    // One check symbol with the root 1: the sum of all symbols is zero
    expect(Array.from(tiny.encode([1, 3]))).toEqual([2]);
    expect(tiny.decode([1, 0, 2], [1])?.word).toEqual(Uint8Array.of(1, 3, 2));
    expect(tiny.decode([1, 0, 2])).toBeNull();
  });

  it('refuses codes, words and erasures that make no sense', () => {
    const good = { symbolBits: 8, fieldPolynomial: 0x11d, parity: 8, firstRoot: 0 };
    for (const symbolBits of [1, 9, 2.5]) expect(() => new ReedSolomon({ ...good, symbolBits })).toThrow(/symbolBits/);
    for (const fieldPolynomial of [0x1d, 0x21d]) expect(() => new ReedSolomon({ ...good, fieldPolynomial })).toThrow(/degree/);
    // x^8 + x^4 + x^3 + x + 1 (AES) is irreducible but x is not primitive in it; 0x100 is x^8
    for (const fieldPolynomial of [0x11b, 0x100]) expect(() => new ReedSolomon({ ...good, fieldPolynomial })).toThrow(/primitive/);
    for (const parity of [0, 255, 1.5]) expect(() => new ReedSolomon({ ...good, parity })).toThrow(/parity/);
    for (const firstRoot of [-1, 0.5]) expect(() => new ReedSolomon({ ...good, firstRoot })).toThrow(/firstRoot/);
    for (const rootStep of [0, 3, 1.5]) expect(() => new ReedSolomon({ ...good, rootStep })).toThrow(/rootStep/);
    const code = new ReedSolomon(good);
    expect(() => code.encode([1, 256])).toThrow(/symbol 1/);
    for (const length of [0, 248]) expect(() => code.encode(new Uint8Array(length))).toThrow(/data/);
    for (const length of [8, 256]) expect(() => code.decode(new Uint8Array(length))).toThrow(/word/);
    for (const v of [256, -1, 1.5]) expect(() => code.decode([...new Array(20).fill(0), v])).toThrow(/symbol 20/);
    for (const at of [-1, 20, 0.5]) expect(() => code.decode(new Uint8Array(20), [at])).toThrow(/outside the word/);
    expect(() => code.decode(new Uint8Array(20), [3, 3])).toThrow(/distinct/);
  });
});

describe('convolutional code and Viterbi decoder', () => {
  const soften = (bits: Uint8Array) => Float32Array.from(bits, (b) => 2 * b - 1);
  const message = (n: number, next: () => number) => Uint8Array.from({ length: n }, () => (next() < 0.5 ? 0 : 1));

  it('encodes as the convolution of the message with the taps', () => {
    expect(V.convolutional.length).toBe(72);
    for (const c of V.convolutional) expect(Array.from(convolutionalEncode(c, c.sent, { terminate: true }))).toEqual(c.coded);
  });

  it('decides as an exhaustive search over all messages does', () => {
    for (const c of V.convolutional) expect(Array.from(viterbiDecode(c, c.soft, { terminated: true }))).toEqual(c.decided);
    // Some of these must be blocks where the most likely message is not the one sent, or the test says little
    expect(V.convolutional.some((c) => c.sent.join() !== c.decided.join())).toBe(true);
  });

  it('corrects any 4 wrong bits close together with the K = 7 code, whose free distance is 10', () => {
    const sent = message(60, random(SEED));
    const coded = convolutionalEncode(CCSDS_K7_RATE_HALF, sent, { terminate: true });
    for (let a = 0; a < 12; a++)
      for (let b = a + 1; b < 13; b++)
        for (let c = b + 1; c < 14; c++)
          for (let d = c + 1; d < 15; d++) {
            const soft = soften(coded);
            for (const at of [a, b, c, d]) soft[40 + at]! *= -1;
            expect(viterbiDecode(CCSDS_K7_RATE_HALF, soft, { terminated: true })).toEqual(sent);
          }
  });

  it('stays under the union bound of the K = 7 code at Eb/N0 3 dB', () => {
    const ebn0 = 10 ** 0.3;
    const q = (x: number) => {
      // Gaussian tail by Simpson's rule: independent of any approximation
      const h = 0.01;
      let sum = 0;
      for (let i = 0; i <= 1000; i++) sum += (i === 0 || i === 1000 ? 1 : i % 2 ? 4 : 2) * Math.exp(-((x + i * h) ** 2) / 2);
      return (sum * h) / 3 / Math.sqrt(2 * Math.PI);
    };
    const bound = Object.entries(V.k7BitWeights).reduce((sum, [d, w]) => sum + w * q(Math.sqrt(Number(d) * ebn0)), 0);
    expect(Object.keys(V.k7BitWeights)[0]).toBe('10');
    const next = random(SEED + 2);
    const sent = message(400_000, next);
    const sigma = Math.sqrt(1 / ebn0); // Es = Eb / 2, noise variance N0 / 2 against a level of 1
    const soft = Float32Array.from(convolutionalEncode(CCSDS_K7_RATE_HALF, sent), (b) => 2 * b - 1 + sigma * gaussian(next));
    const got = viterbiDecode(CCSDS_K7_RATE_HALF, soft);
    let wrong = 0;
    for (let i = 0; i < sent.length; i++) if (sent[i] !== got[i]) wrong++;
    expect(wrong / sent.length).toBeLessThan(bound);
    // Not suspiciously good either: the bound is known to be within a small factor here
    expect(wrong / sent.length).toBeGreaterThan(bound / 5);
  });

  it('gives the same bits however the stream is cut, and again after a reset', () => {
    const next = random(SEED + 3);
    const sent = message(5000, next);
    const soft = Float32Array.from(convolutionalEncode(CCSDS_K7_RATE_HALF, sent), (b) => 2 * b - 1 + 0.6 * gaussian(next));
    const whole = viterbiDecode(CCSDS_K7_RATE_HALF, soft);
    const decoder = new ViterbiDecoder(CCSDS_K7_RATE_HALF);
    for (let round = 0; round < 2; round++) {
      const parts: number[] = [];
      for (let at = 0; at < soft.length; ) {
        const size = 2 * Math.floor(next() * 900);
        parts.push(...decoder.push(soft.subarray(at, at + size)));
        at += size;
      }
      expect(at512(parts.length)).toBe(true);
      parts.push(...decoder.finish());
      expect(Uint8Array.from(parts)).toEqual(whole);
    }
  });
  const at512 = (n: number) => n > 0 && n % 512 === 0;

  it('joins a running stream, and reads through punctured bits', () => {
    const next = random(SEED + 4);
    const sent = message(3000, next);
    const soft = soften(convolutionalEncode(CCSDS_K7_RATE_HALF, sent));
    const late = new ViterbiDecoder(CCSDS_K7_RATE_HALF, { start: 'unknown' });
    const got = [...late.push(soft.subarray(200)), ...late.finish()];
    // The first K - 1 bits hang on what came before
    expect(Uint8Array.from(got).subarray(6)).toEqual(sent.subarray(106));
    // Rate 3/4: of three pairs, 1 1, 0 1, 1 0 are sent
    const kept = [1, 1, 0, 1, 1, 0];
    expect(
      viterbiDecode(
        CCSDS_K7_RATE_HALF,
        soft.map((v, i) => v * kept[i % 6]!),
      ),
    ).toEqual(sent);
  });

  it('huge, infinite and tiny soft values do no harm', () => {
    const sent = message(20_000, random(SEED + 5));
    const code = { constraintLength: 9, polynomials: [0o753, 0o561, 0o711, 0o753, 0o561, 0o711, 0o753, 0o561] };
    const coded = convolutionalEncode(code, sent);
    for (const level of [1e9, Number.POSITIVE_INFINITY, 0.01]) {
      expect(
        viterbiDecode(
          code,
          Float64Array.from(coded, (b) => (b ? level : -level)),
        ),
      ).toEqual(sent);
    }
  });

  it('an unknown start costs nothing beyond the first K - 1 bits, wherever it joins', () => {
    const sent = message(400, random(SEED + 7));
    const soft = soften(convolutionalEncode(CCSDS_K7_RATE_HALF, sent));
    for (let at = 0; at < 100; at++) {
      const late = new ViterbiDecoder(CCSDS_K7_RATE_HALF, { start: 'unknown' });
      late.push(soft.subarray(2 * at));
      // Every path metric starts equal, so the true path is the only one without a loss
      expect(late.finish().subarray(6)).toEqual(sent.subarray(at + 6));
    }
  });

  it('accepts the smallest codes and the ends of the traceback range', () => {
    const sent = message(9000, random(SEED + 8));
    for (const code of [
      { constraintLength: 2, polynomials: [0b11, 0b01] },
      { constraintLength: 2, polynomials: [0b10] },
    ]) {
      for (const tracebackDepth of [2, 4096]) {
        const decoder = new ViterbiDecoder(code, { tracebackDepth });
        const soft = soften(convolutionalEncode(code, sent));
        expect(Uint8Array.from([...decoder.push(soft), ...decoder.finish()])).toEqual(sent);
      }
    }
  });

  it('handles empty input and blocks shorter than the traceback', () => {
    expect(convolutionalEncode(CCSDS_K7_RATE_HALF, [])).toEqual(new Uint8Array(0));
    expect(viterbiDecode(CCSDS_K7_RATE_HALF, [])).toEqual(new Uint8Array(0));
    expect(
      viterbiDecode(CCSDS_K7_RATE_HALF, soften(convolutionalEncode(CCSDS_K7_RATE_HALF, [1], { terminate: true })), { terminated: true }),
    ).toEqual(Uint8Array.of(1));
  });

  it('refuses codes and input that make no sense', () => {
    for (const constraintLength of [1, 10, 2.5]) {
      expect(() => new ViterbiDecoder({ constraintLength, polynomials: [1, 1] })).toThrow(/constraintLength/);
    }
    for (const polynomials of [[], new Array(9).fill(7)]) {
      expect(() => convolutionalEncode({ constraintLength: 3, polynomials }, [1])).toThrow(/polynomials/);
    }
    for (const p of [0, 8, 1.5]) expect(() => new ViterbiDecoder({ constraintLength: 3, polynomials: [7, p] })).toThrow(/does not fit/);
    for (const tracebackDepth of [6, 4097, 50.5]) {
      expect(() => new ViterbiDecoder(CCSDS_K7_RATE_HALF, { tracebackDepth })).toThrow(/tracebackDepth/);
    }
    expect(() => new ViterbiDecoder(CCSDS_K7_RATE_HALF, { start: 'one' as 'zero' })).toThrow(/start/);
    expect(() => new ViterbiDecoder(CCSDS_K7_RATE_HALF).push([1])).toThrow(/multiple of 2/);
    expect(() => new ViterbiDecoder(CCSDS_K7_RATE_HALF).push([1, Number.NaN])).toThrow(/soft value 1/);
    expect(() => convolutionalEncode(CCSDS_K7_RATE_HALF, [0, 3])).toThrow(/bit 1/);
    expect(() => viterbiDecode(CCSDS_K7_RATE_HALF, [1, 1], { terminated: true })).toThrow(/terminated/);
  });
});
