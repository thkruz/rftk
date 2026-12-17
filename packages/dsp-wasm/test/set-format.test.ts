import { describe, expect, it } from 'vitest';
import { loadWasmNode } from '../src/node.js';

// NEEDS THE WASM REBUILD: these tests call rfw_set_format, which the committed .wasm files do not export yet.

function cs8(samples: number): Int8Array {
  const out = new Int8Array(samples * 2);
  let x = 12345;
  for (let i = 0; i < out.length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = (((x >>> 24) << 24) >> 24) - 3;
  }
  return out;
}
/** cs8 to cf32 wire bytes: value / 128 is exact in f32. */
function toCf32(s: Int8Array): Uint8Array {
  const f = new Float32Array(s.length);
  for (let i = 0; i < s.length; i++) f[i] = s[i]! / 128;
  return new Uint8Array(f.buffer);
}
const taps = Array.from({ length: 31 }, (_, i) => {
  const m = i - 15;
  const s = m === 0 ? 1 : Math.sin((Math.PI * m) / 8) / ((Math.PI * m) / 8);
  return (s * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / 30))) / 8;
});
const base = {
  sampleRateHz: 2_000_000,
  taps,
  decimation: 8,
  fftSize: 64,
  window: 'hann',
  averages: 1,
  captureDecimated: true,
} as const;

describe.each(['wasm', 'wasm-simd'] as const)('setFormat on %s', (variant) => {
  for (const mixHz of [0, 123_456]) {
    it(`mix ${mixHz}: switching format at odd block boundaries is bit-identical to one format`, async () => {
      const be = await loadWasmNode(variant);
      const data = cs8(6000);
      const whole = be.createPipeline({ ...base, format: 'cs8', mixHz });
      whole.process(new Uint8Array(data.buffer), 0n);
      const split = be.createPipeline({ ...base, format: 'cs8', mixHz });
      let at = 0;
      let cf = false;
      for (const n of [1, 7, 1023, 3, 1, 2500, 13, 2452]) {
        const part = data.subarray(2 * at, 2 * (at + n));
        split.setFormat(cf ? 'cf32' : 'cs8');
        split.process(cf ? toCf32(part) : new Uint8Array(part.buffer, part.byteOffset, part.byteLength), BigInt(at));
        at += n;
        cf = !cf;
      }
      expect(at).toBe(6000);
      expect(Array.from(split.decimated())).toEqual(Array.from(whole.decimated()));
      whole.dispose();
      split.dispose();
    });
  }

  it('rejects an unknown format and checks frame size against the current format', async () => {
    const be = await loadWasmNode(variant);
    const p = be.createPipeline({ ...base, format: 'cs8', mixHz: 0 });
    expect(() => p.setFormat('cs12' as never)).toThrow();
    p.setFormat('cf32');
    expect(() => p.process(new Uint8Array(4), 0n)).toThrow(/whole number/u);
    p.process(new Uint8Array(8), 0n);
    p.dispose();
  });
});
