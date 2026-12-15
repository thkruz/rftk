import { describe, expect, it } from 'vitest';
import { DspError, parseJson, stringifyJson, tagBigint, untagBigint } from '../src/index.js';

describe('bigint serialisation', () => {
  it('round-trips values beyond 2^53 and 2^64 boundaries', () => {
    for (const v of [0n, 1n, -1n, 2n ** 53n + 1n, 2n ** 63n, 2n ** 64n - 1n]) {
      expect(untagBigint(JSON.parse(JSON.stringify(tagBigint(v))))).toBe(v);
      expect(parseJson(stringifyJson({ a: [v] }))).toEqual({ a: [v] });
    }
  });
  it('rejects malformed tags and non-finite numbers', () => {
    expect(() => untagBigint({ $bigint: '01' })).toThrow(DspError);
    expect(() => untagBigint({ $bigint: '1.5' })).toThrow(DspError);
    expect(() => untagBigint('123')).toThrow(DspError);
    expect(() => stringifyJson({ a: Number.NaN })).toThrow(DspError);
    expect(() => stringifyJson({ a: Number.POSITIVE_INFINITY })).toThrow(DspError);
  });
});
