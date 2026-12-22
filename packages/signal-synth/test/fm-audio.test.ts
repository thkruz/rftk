import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ChannelReceiver, sinad } from '../../demod/src/index.js';
import { FmAudioSource, FmToneSource } from '../src/index.js';

interface AudioCase {
  name: string;
  loop: boolean;
  preemphasisS: number;
  index: number[];
  i: number[];
  q: number[];
  maxAudioSlope: number;
  startStep: number;
}
const file = JSON.parse(readFileSync(new URL('./vectors/audio-cases.json', import.meta.url), 'utf8')) as {
  fs: number;
  audioRateHz: number;
  offsetHz: number;
  deviationHz: number;
  amplitude: number;
  start: number;
  audio: number[];
  cases: AudioCase[];
};

const sine = (n: number, fa: number, hz: number, amp = 1): Float32Array =>
  Float32Array.from({ length: n }, (_, j) => amp * Math.cos((2 * Math.PI * hz * j) / fa));

function renderCut(src: FmAudioSource, start: bigint, total: number, cuts: number[]): Float32Array {
  const out = new Float32Array(total * 2);
  let at = 0;
  let c = 0;
  while (at < total) {
    const len = Math.min(cuts[c++ % cuts.length] as number, total - at);
    const blk = new Float32Array(len * 2);
    src.addTo(blk, start + BigInt(at));
    out.set(blk, at * 2);
    at += len;
  }
  return out;
}

/** Number of differing elements (avoids huge assertion diffs). */
function mismatches(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let c = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) c++;
  return c;
}

const base = { sampleRateHz: 2_000_000, offsetHz: 123_457, deviationHz: 40_000, amplitude: 0.7, audioRateHz: 48_000 };
const clip = Float32Array.from(file.audio);

describe('FmAudioSource determinism', () => {
  const total = 60_000;
  const make = (loop: boolean): FmAudioSource => {
    const s = new FmAudioSource(base);
    s.setAudio(clip, 777n, loop);
    return s;
  };

  it('is bit-exact however the stream is cut into blocks', () => {
    for (const loop of [false, true]) {
      const whole = renderCut(make(loop), 0n, total, [total]);
      const cut = renderCut(make(loop), 0n, total, [1, 7, 4093, 16, 33, 12345, 2, 999]);
      expect(mismatches(cut, whole)).toBe(0);
    }
  });

  it('seeking into mid-stream equals the same span of a full render, including a large start index', () => {
    for (const loop of [false, true]) {
      const full = renderCut(make(loop), 0n, total, [total]);
      const part = new Float32Array(2 * 5000);
      make(loop).addTo(part, 31_337n);
      expect(mismatches(part, full.subarray(2 * 31_337, 2 * 36_337))).toBe(0);
    }
    const far = 10n ** 12n;
    const s = new FmAudioSource(base);
    s.setAudio(clip, far - 500n, true);
    const a = new Float32Array(2 * 4000);
    s.addTo(a, far + 3n);
    const b = new Float32Array(2 * 1000);
    s.addTo(b, far + 1003n);
    expect(mismatches(b, a.subarray(2 * 1000, 2 * 2000))).toBe(0);
  });

  it('is continuous across the loop point and repeats with the audio period', () => {
    const fs = base.sampleRateHz;
    const period = (clip.length * fs) / base.audioRateHz; // 2400 * 2e6 / 48e3 = 100000 samples, an integer
    expect(Number.isInteger(period)).toBe(true);
    const s = new FmAudioSource({ ...base, offsetHz: 0, preemphasisS: 0 });
    s.setAudio(clip, 0n, true);
    const out = new Float32Array(2 * (2 * period));
    s.addTo(out, 0n);
    // The carrier is zero offset, so the phase repeats after one pass only up to the accumulated phase advance L.
    const advance = Math.atan2(out[2 * period + 1] as number, out[2 * period] as number) - Math.atan2(out[1] as number, out[0] as number);
    const rot = (i: number): [number, number] => {
      const c = Math.cos(advance);
      const sn = Math.sin(advance);
      const a = out[2 * i] as number;
      const b = out[2 * i + 1] as number;
      return [a * c - b * sn, a * sn + b * c];
    };
    for (const i of [1, 500, 40_000, period - 3, period - 1]) {
      const [re, im] = rot(i);
      expect(Math.hypot(re - (out[2 * (i + period)] as number), im - (out[2 * (i + period) + 1] as number))).toBeLessThan(1e-5);
    }
    // No phase jump at the loop point: sample-to-sample rotation stays small across it.
    for (let i = period - 3; i < period + 3; i++) {
      const dr = Math.hypot(
        (out[2 * (i + 1)] as number) - (out[2 * i] as number),
        (out[2 * (i + 1) + 1] as number) - (out[2 * i + 1] as number),
      );
      expect(dr).toBeLessThan(0.05);
    }
  });

  it('is unmodulated before the audio and after a non-looping clip, and adds rather than overwrites', () => {
    const s = new FmAudioSource({ ...base, offsetHz: 0 });
    s.setAudio(clip, 5000n, false);
    const out = new Float32Array(2 * 16);
    out.fill(1);
    s.addTo(out, 0n);
    for (let i = 0; i < 16; i++) {
      expect(out[2 * i]).toBeCloseTo(1 + 0.7, 6);
      expect(out[2 * i + 1]).toBeCloseTo(1, 6);
    }
  });
});

describe('FmAudioSource against FmToneSource', () => {
  it('a 1 kHz sine as audio matches the tone source within the documented tolerance', () => {
    const fa = 48_000;
    const fs = 8_000_000; // ratio 166: both sources use the 16-sample grid, so their chord errors cancel
    const dev = 22_500;
    const cfg = { sampleRateHz: fs, offsetHz: 100_000, deviationHz: dev, amplitude: 1, audioRateHz: fa, preemphasisS: 0 };
    const src = new FmAudioSource(cfg);
    src.setAudio(sine(fa / 2, fa, 1000), 0n, true); // 24 whole periods
    const tone = new FmToneSource({ sampleRateHz: fs, offsetHz: 100_000, deviationHz: dev, toneHz: 1000, amplitude: 1 });
    const n = 200_000;
    const a = new Float32Array(2 * n);
    const b = new Float32Array(2 * n);
    src.addTo(a, 0n);
    tone.addTo(b, 0n);
    let worst = 0;
    for (let i = 0; i < n; i++) {
      worst = Math.max(worst, Math.hypot((a[2 * i] as number) - (b[2 * i] as number), (a[2 * i + 1] as number) - (b[2 * i + 1] as number)));
    }
    console.log(`sine vs tone source: worst complex difference ${worst.toExponential(3)}`);
    expect(worst).toBeLessThan(TOL_SINE);
  });
});

/** Measured worst 9.9e-5 (see TOLERANCES.md); 5e-4 is five times that and would catch a ten-fold regression. */
const TOL_SINE = 5e-4;

describe('FmAudioSource against the NumPy reference', () => {
  for (const [ci, c] of file.cases.entries()) {
    it(`${c.name}: matches the independent reference within the step-grid bound`, () => {
      const src = new FmAudioSource({
        sampleRateHz: file.fs,
        offsetHz: file.offsetHz,
        deviationHz: file.deviationHz,
        amplitude: file.amplitude,
        audioRateHz: file.audioRateHz,
        preemphasisS: c.preemphasisS,
      });
      src.setAudio(Float32Array.from(file.audio), BigInt(file.start), c.loop);
      const curve = (1 / 8) * (2 * Math.PI * file.deviationHz) * c.maxAudioSlope * (16 / file.fs) ** 2;
      // Every clip (looping or not) starts with a frequency step of |y0| deviation: chord error <= 4 steps of the rate change.
      const kink = ((2 * Math.PI * file.deviationHz * c.startStep) / file.fs) * 4;
      const bound = curve + kink;
      let worst = 0;
      const one = new Float32Array(2);
      for (const [j, idx] of c.index.entries()) {
        one.fill(0);
        src.addTo(one, BigInt(idx));
        worst = Math.max(worst, Math.hypot((one[0] as number) - (c.i[j] as number), (one[1] as number) - (c.q[j] as number)));
      }
      console.log(`${c.name}: worst error ${worst.toExponential(3)}, bound ${bound.toExponential(3)} rad (case ${ci})`);
      expect(worst).toBeLessThanOrEqual(file.amplitude * bound + 2e-6);
    });
  }

  it('rejects invalid configuration', () => {
    expect(() => new FmAudioSource({ ...base, audioRateHz: 0 })).toThrow(RangeError);
    expect(() => new FmAudioSource({ ...base, audioRateHz: 3_000_000 })).toThrow(RangeError);
    expect(() => new FmAudioSource({ ...base, offsetHz: 1.5 })).toThrow(RangeError);
    expect(() => new FmAudioSource({ ...base, preemphasisS: -1 })).toThrow(RangeError);
  });

  it('rejects NaN and infinite audio samples and keeps the previous audio', () => {
    const s = new FmAudioSource(base);
    s.setAudio(clip, 0n, true);
    const before = s.peakDeviationHz;
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const x = Float32Array.from(clip);
      x[1234] = bad;
      expect(() => s.setAudio(x, 0n, true)).toThrow(RangeError);
    }
    expect(s.peakDeviationHz).toBe(before);
  });
});

describe('before the audio starts', () => {
  it('is an unmodulated carrier in loop and non-loop mode, and phase-continuous at the start', () => {
    const fs = 2_000_000;
    const off = 100_000;
    for (const loop of [false, true]) {
      const s = new FmAudioSource({ ...base, sampleRateHz: fs, offsetHz: off, amplitude: 1 });
      s.setAudio(clip, 5000n, loop);
      const out = new Float32Array(2 * 6000);
      s.addTo(out, 0n);
      let worst = 0;
      for (let i = 0; i < 4990; i++) {
        const ph = (2 * Math.PI * ((i * off) % fs)) / fs;
        worst = Math.max(worst, Math.hypot((out[2 * i] as number) - Math.cos(ph), (out[2 * i + 1] as number) - Math.sin(ph)));
      }
      expect(worst).toBeLessThan(1e-5);
      // First audio samples: the phase advance per sample is the carrier step plus a small modulation, no jump.
      const step = (2 * Math.PI * off) / fs;
      expect(s.gridStep).toBe(4);
      for (let i = 4995; i < 5004; i++) {
        const d = Math.atan2(
          (out[2 * (i + 1) + 1] as number) * (out[2 * i] as number) - (out[2 * i + 1] as number) * (out[2 * (i + 1)] as number),
          (out[2 * (i + 1)] as number) * (out[2 * i] as number) + (out[2 * (i + 1) + 1] as number) * (out[2 * i + 1] as number),
        );
        expect(Math.abs(d - step)).toBeLessThanOrEqual(((2 * Math.PI * s.peakDeviationHz) / fs) * 1.001);
      }
    }
  });
});

describe('grid step and IQ-to-audio rate ratio', () => {
  it('picks the step from the configuration at the ratio boundaries', () => {
    const fa = 1000;
    const step = (ratio: number): number => new FmAudioSource({ ...base, sampleRateHz: ratio * fa, offsetHz: 0, audioRateHz: fa }).gridStep;
    expect([step(1000), step(128), step(127), step(64), step(63), step(32), step(16), step(15), step(1)]).toEqual([
      16, 16, 8, 8, 4, 4, 2, 1, 1,
    ]);
  });

  it('does not average the audio at equal rates: a 3 kHz tone keeps its full phase swing', () => {
    const fa = 48_000;
    const dev = 1000; // phase swing dev / 3000 = 1/3 rad
    const src = new FmAudioSource({ sampleRateHz: fa, offsetHz: 0, deviationHz: dev, amplitude: 1, audioRateHz: fa, preemphasisS: 0 });
    expect(src.gridStep).toBe(1);
    src.setAudio(sine(fa, fa, 3000), 0n, true);
    const out = new Float32Array(2 * 4800);
    src.addTo(out, 0n);
    let peak = 0;
    for (let i = 0; i < 4800; i++) peak = Math.max(peak, Math.abs(Math.atan2(out[2 * i + 1] as number, out[2 * i] as number)));
    // The exact phase is (1/3) sin(2 pi 3000 t) rad; the piecewise-cubic audio at 16 samples per period is within a few percent.
    expect(peak).toBeGreaterThan(0.32);
    expect(peak).toBeLessThan(0.35);
  });
});

describe('peak deviation', () => {
  it('reports the largest instantaneous deviation of the loaded clip, including pre-emphasis gain', () => {
    const fa = 48_000;
    const mk = (tau: number): FmAudioSource =>
      new FmAudioSource({ sampleRateHz: 2_000_000, offsetHz: 0, deviationHz: 75_000, amplitude: 1, audioRateHz: fa, preemphasisS: tau });
    const none = mk(0);
    expect(none.peakDeviationHz).toBe(0);
    none.setAudio(sine(480, fa, 1000, 0.5), 0n, true);
    expect(none.peakDeviationHz).toBeGreaterThanOrEqual(37_500 - 1);
    expect(none.peakDeviationHz).toBeLessThan(37_500 * 1.01);
    // Alternating samples are the worst case: gain 1 + 2 tau fa = 8.2 at the audio Nyquist frequency.
    const alt = mk(75e-6);
    alt.setAudio(
      Float32Array.from({ length: 480 }, (_, j) => (j % 2 ? -0.1 : 0.1)),
      0n,
      true,
    );
    expect(alt.peakDeviationHz).toBeGreaterThan(0.1 * 8.2 * 75_000 * 0.99);
    // Brute-force check against the rendered carrier: the phase advance per sample never exceeds the reported deviation.
    const src = mk(75e-6);
    src.setAudio(sine(480, fa, 3000, 0.5), 0n, true);
    const out = new Float32Array(2 * 20_000);
    src.addTo(out, 0n);
    let maxHz = 0;
    for (let i = 0; i < 19_999; i++) {
      const re = (out[2 * i] as number) * (out[2 * i + 2] as number) + (out[2 * i + 1] as number) * (out[2 * i + 3] as number);
      const im = (out[2 * i] as number) * (out[2 * i + 3] as number) - (out[2 * i + 1] as number) * (out[2 * i + 2] as number);
      maxHz = Math.max(maxHz, (Math.abs(Math.atan2(im, re)) * 2_000_000) / (2 * Math.PI));
    }
    expect(maxHz).toBeLessThanOrEqual(src.peakDeviationHz * 1.001);
    expect(maxHz).toBeGreaterThan(src.peakDeviationHz * 0.97);
  });
});

describe('round trip through the demodulator', () => {
  it('a 1 kHz audio tone with pre-emphasis and matching de-emphasis is recovered with SINAD >= 50 dB', () => {
    const fs = 500_000;
    const fa = 50_000;
    const src = new FmAudioSource({ sampleRateHz: fs, offsetHz: 0, deviationHz: 75_000, amplitude: 0.5, audioRateHz: fa });
    src.setAudio(sine(fa, fa, 1000, 0.5), 0n, true);
    const rx = new ChannelReceiver({ mode: 'wfm', inputRateHz: fs, audioRateHz: fa });
    const blockN = 10_000;
    const audio: number[] = [];
    for (let at = 0; at < fs; at += blockN) {
      const buf = new Float32Array(blockN * 2);
      src.addTo(buf, BigInt(at));
      audio.push(...rx.process(buf));
    }
    const s = sinad(audio.slice(5000), fa, 1000);
    console.log(`round trip SINAD ${s.toFixed(1)} dB`);
    expect(s).toBeGreaterThanOrEqual(50);
  });
});

describe('performance', () => {
  it('renders a 131072-sample block in under 1.5 ms (fastest quarter of 200 warmed-up blocks)', () => {
    const fa = 48_000;
    const src = new FmAudioSource({ sampleRateHz: 8_000_000, offsetHz: 500_000, deviationHz: 75_000, amplitude: 0.5, audioRateHz: fa });
    src.setAudio(Float32Array.from(file.audio), 0n, true);
    const buf = new Float32Array(131072 * 2);
    for (let w = 0; w < 50; w++) src.addTo(buf, BigInt(w) * 131072n);
    let total = 0;
    let worst = 0;
    const times: number[] = [];
    for (let b = 0; b < 200; b++) {
      buf.fill(0);
      const t0 = performance.now();
      src.addTo(buf, BigInt(b + 50) * 131072n);
      const dt = performance.now() - t0;
      total += dt;
      worst = Math.max(worst, dt);
      times.push(dt);
    }
    // The limit is on the fastest quarter of the blocks: what the code costs, without the load on the machine
    times.sort((x, y) => x - y);
    const quick = times.slice(0, 50).reduce((x, y) => x + y, 0) / 50;
    console.log(
      `FmAudioSource.addTo 131072 samples: mean ${(total / 200).toFixed(3)} ms, fastest quarter ${quick.toFixed(3)} ms, worst ${worst.toFixed(3)} ms`,
    );
    expect(quick).toBeLessThan(1.5);
  });
});
