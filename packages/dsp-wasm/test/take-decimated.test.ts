import { describe, expect, it } from 'vitest';
import { loadWasmNode } from '../src/node.js';

/** Seeded 8-bit IQ: a tone 100 kHz above centre plus noise, at 2 MS/s. */
function block(samples: number, startSample: number): Uint8Array {
  const out = new Int8Array(samples * 2);
  for (let i = 0; i < samples; i++) {
    const n = startSample + i;
    const ph = (2 * Math.PI * ((n * 100_000) % 2_000_000)) / 2_000_000;
    const r = Math.sin(n * 12.9898) * 43758.5453;
    out[2 * i] = Math.round(50 * Math.cos(ph) + 4 * (r - Math.floor(r) - 0.5));
    out[2 * i + 1] = Math.round(50 * Math.sin(ph));
  }
  return new Uint8Array(out.buffer);
}
const taps = Array.from({ length: 31 }, (_, i) => {
  const m = i - 15;
  const s = m === 0 ? 1 : Math.sin((Math.PI * m) / 8) / ((Math.PI * m) / 8);
  return (s * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / 30))) / 8;
});
const cfg = {
  format: 'cs8',
  sampleRateHz: 2_000_000,
  mixHz: -100_000,
  taps,
  decimation: 8,
  fftSize: 256,
  window: 'hann',
  averages: 1,
  captureDecimated: true,
} as const;

describe.each(['wasm', 'wasm-simd'] as const)('takeDecimated on %s', (variant) => {
  it('returns each stretch once and the pieces equal the whole capture', async () => {
    const be = await loadWasmNode(variant);
    const whole = be.createPipeline(cfg);
    const stream = be.createPipeline(cfg);
    const pieces: Float32Array[] = [];
    let at = 0;
    for (const n of [4096, 1000, 8192, 7, 4096]) {
      const b = block(n, at);
      whole.process(b, BigInt(at));
      stream.process(b, BigInt(at));
      pieces.push(stream.takeDecimated());
      at += n;
    }
    const all = whole.decimated();
    const joined = new Float32Array(pieces.reduce((a, p) => a + p.length, 0));
    let o = 0;
    for (const p of pieces) {
      joined.set(p, o);
      o += p.length;
    }
    expect(joined.length).toBe(all.length);
    expect(Math.abs(joined.length / 2 - at / 8)).toBeLessThan(1);
    expect(Array.from(joined)).toEqual(Array.from(all));
    // Nothing is left behind, and the whole-capture view of the streaming pipeline is empty too
    expect(stream.takeDecimated().length).toBe(0);
    expect(stream.decimated().length).toBe(0);
    whole.dispose();
    stream.dispose();
  });
  it('returns nothing when capture is off', async () => {
    const be = await loadWasmNode(variant);
    const p = be.createPipeline({ ...cfg, captureDecimated: false });
    p.process(block(4096, 0), 0n);
    expect(p.takeDecimated().length).toBe(0);
    p.dispose();
  });
});
