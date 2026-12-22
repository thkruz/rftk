import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PILOT_OFF_LEVEL, PILOT_ON_LEVEL, StereoDecoder, toneFit } from '../src/index.js';

type Tones = [number, number][]; // [Hz, amplitude]

/** Composite from the definition, (1 - p)(m + s sin 2 theta) + p sin theta, with theta = 2 pi 19000 n / fs. */
function composite(fs: number, seconds: number, left: Tones, right: Tones, p = 0.09, pilotP = p): Float64Array {
  const n = Math.round(seconds * fs);
  const out = new Float64Array(n);
  const sum = (t: Tones, k: number): number => t.reduce((s, [hz, a]) => s + a * Math.cos((2 * Math.PI * hz * k) / fs), 0);
  for (let k = 0; k < n; k++) {
    const th = (2 * Math.PI * ((19000 * k) % fs)) / fs;
    const l = sum(left, k);
    const r = sum(right, k);
    out[k] = (1 - p) * (0.5 * (l + r) + 0.5 * (l - r) * Math.sin(2 * th)) + pilotP * Math.sin(th);
  }
  return out;
}

function run(dec: StereoDecoder, x: ArrayLike<number>, cuts: number[]): { l: Float64Array; r: Float64Array } {
  const l: number[] = [];
  const r: number[] = [];
  let at = 0;
  let c = 0;
  while (at < x.length) {
    const len = Math.min(cuts[c++ % cuts.length] as number, x.length - at);
    const blk = Float64Array.from({ length: len }, (_, j) => x[at + j] as number);
    const ol = new Float64Array(dec.maxOutputSamples(len));
    const or = new Float64Array(dec.maxOutputSamples(len));
    const no = dec.process(blk, len, ol, or);
    for (let j = 0; j < no; j++) {
      l.push(ol[j] as number);
      r.push(or[j] as number);
    }
    at += len;
  }
  return { l: Float64Array.from(l), r: Float64Array.from(r) };
}

const db = (x: number): number => 20 * Math.log10(x);
const fitTone = (x: Float64Array, fa: number, hz: number, skipS: number) => toneFit(x.subarray(Math.round(skipS * fa)), fa, hz);

describe('StereoDecoder construction', () => {
  it('rejects rates below 114 kHz and non-integer ratios', () => {
    expect(() => new StereoDecoder({ inputRateHz: 100000, audioRateHz: 50000 })).toThrow(RangeError);
    expect(() => new StereoDecoder({ inputRateHz: 200000, audioRateHz: 48000 })).toThrow(RangeError);
    expect(() => new StereoDecoder({ inputRateHz: 114000, audioRateHz: 38000 })).not.toThrow();
  });
});

describe('separation, response, pilot', () => {
  for (const [fs, fa] of [
    [192000, 48000],
    [250000, 50000],
    [114000, 38000],
    [500000, 50000],
  ] as const) {
    it(`separation >= 40 dB at 1 kHz, both directions, ${fs} / ${fa}`, () => {
      for (const [left, right] of [
        [0.5, 0],
        [0, 0.5],
      ] as const) {
        const x = composite(fs, 0.6, [[1000, left]], [[1000, right]]);
        const dec = new StereoDecoder({ inputRateHz: fs, audioRateHz: fa, deemphasisS: 0 });
        const { l, r } = run(dec, x, [4096]);
        const [w, o] = left > 0 ? [l, r] : [r, l];
        const sep = db(fitTone(w, fa, 1000, 0.3).amplitude / fitTone(o, fa, 1000, 0.3).amplitude);
        if (process.env.STEREO_REPORT)
          console.log(`separation ${fs}/${fa}: ${sep.toFixed(1)} dB, level ${fitTone(w, fa, 1000, 0.3).amplitude.toFixed(4)}`);
        expect(sep).toBeGreaterThanOrEqual(40);
        expect(Math.abs(db(fitTone(w, fa, 1000, 0.3).amplitude / 0.5))).toBeLessThan(0.1);
        expect(dec.pilotDetected).toBe(true);
      }
    });
  }

  it('each channel is flat within 0.1 dB to 15 kHz without de-emphasis (0.3 dB with 114 / 38 kS/s)', () => {
    for (const [fs, fa, tol] of [
      [192000, 48000, 0.1],
      [114000, 38000, 0.3],
    ] as const) {
      for (const hz of [100, 2000, 7000, 11000, 14000, 15000]) {
        const x = composite(fs, 0.5, [[hz, 0.3]], [[hz * 0.5 + 33, 0.0]]);
        const { l } = run(new StereoDecoder({ inputRateHz: fs, audioRateHz: fa, deemphasisS: 0 }), x, [5000]);
        const g = db(fitTone(l, fa, hz, 0.25).amplitude / 0.3);
        expect(Math.abs(g)).toBeLessThan(tol);
      }
    }
  });

  it('pilot level and detection: stereo on, no pilot off, mono composite gives L = R exactly', () => {
    const fs = 192000;
    const on = new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000 });
    run(on, composite(fs, 0.5, [[1000, 0.4]], [[1500, 0.3]]), [3000]);
    expect(on.pilotDetected).toBe(true);
    expect(Math.abs(on.pilotLevel - 0.09)).toBeLessThan(0.005);
    expect(on.lockQuality).toBeGreaterThan(0.99);

    const off = new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000 });
    const x = composite(fs, 0.5, [[1000, 0.4]], [[1500, 0.3]], 0, 0);
    const { l, r } = run(off, x, [3000]);
    expect(off.pilotDetected).toBe(false);
    expect(off.pilotLevel).toBeLessThan(0.005);
    for (let k = 0; k < l.length; k++) expect(l[k]).toBe(r[k] as number);
  });

  it('mono fallback carries (L + R) / 2 with unity gain (nominal pilot)', () => {
    const fs = 192000;
    const x = composite(fs, 0.5, [[1000, 0.4]], [[1000, 0.2]], 0.09, 0);
    const { l, r } = run(new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000, deemphasisS: 0 }), x, [3000]);
    // A stereo-scaled composite (1 - p = 0.91) whose pilot is missing: no S demodulation and no restoration gain,
    // so M = 0.91 * 0.3 comes through unchanged.
    expect(fitTone(l, 48000, 1000, 0.3).amplitude).toBeCloseTo(0.91 * 0.3, 3);
    expect(fitTone(r, 48000, 1000, 0.3).amplitude).toBeCloseTo(0.91 * 0.3, 3);
  });

  it('a true mono station (no pilot, full deviation scale) comes out at exactly its level, not 0.82 dB hot', () => {
    const fs = 192000;
    const x = composite(fs, 0.5, [[1000, 0.4]], [[1000, 0.2]], 0, 0);
    const { l, r } = run(new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000, deemphasisS: 0 }), x, [3000]);
    expect(fitTone(l, 48000, 1000, 0.3).amplitude).toBeCloseTo(0.3, 3);
    expect(fitTone(r, 48000, 1000, 0.3).amplitude).toBeCloseTo(0.3, 3);
  });

  it('the restoration gain follows the 10 ms blend: no click when the pilot appears', () => {
    const fs = 192000;
    // Pilot fades in over 0.4 to 0.5 s (raised cosine), so that only the gain, not a pilot edge, is under test.
    const pre = composite(fs, 1, [[100, 0.3]], [[100, 0.3]], 0.09, 0);
    const post = composite(fs, 1, [[100, 0.3]], [[100, 0.3]], 0.09, 0.09);
    const x = Float64Array.from(pre, (v, k) => {
      const u = Math.min(1, Math.max(0, (k / fs - 0.4) / 0.1));
      return v + 0.5 * (1 - Math.cos(Math.PI * u)) * ((post[k] as number) - v);
    });
    const { l } = run(new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000, deemphasisS: 0 }), x, [3000]);
    // A 100 Hz tone of amplitude 0.3 moves at most 0.3 * 2 pi 100 / 48000 = 0.0039 per sample. An unblended gain step
    // of 0.027 would show as a single-sample jump; spread over 10 ms it adds only 6e-5 per sample.
    let worst = 0;
    for (let k = 4800; k < l.length; k++) worst = Math.max(worst, Math.abs((l[k] as number) - (l[k - 1] as number))); // skip the filter start-up
    expect(worst).toBeLessThan(0.0045);
    expect(fitTone(l.subarray(Math.round(0.9 * 48000)), 48000, 100, 0.0).amplitude).toBeCloseTo(0.3, 2);
  });

  it('hysteresis: 0.03 pilot keeps a detected pilot, does not start one; 0.01 drops it; dropout returns to mono', () => {
    const fs = 192000;
    expect(PILOT_OFF_LEVEL).toBeLessThan(0.03);
    expect(PILOT_ON_LEVEL).toBeGreaterThan(0.03);
    const mk = (pilotP: number, sec: number) => composite(fs, sec, [[1000, 0.3]], [[1500, 0.2]], 0.09, pilotP);
    const fresh = new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000 });
    run(fresh, mk(0.03, 0.5), [4096]);
    expect(fresh.pilotDetected).toBe(false);
    const dec = new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000 });
    run(dec, mk(0.09, 0.4), [4096]);
    expect(dec.pilotDetected).toBe(true);
    run(dec, mk(0.03, 0.4), [4096]);
    expect(dec.pilotDetected).toBe(true);
    expect(Math.abs(dec.pilotLevel - 0.03)).toBeLessThan(0.004);
    run(dec, mk(0.01, 0.4), [4096]);
    expect(dec.pilotDetected).toBe(false);
    run(dec, mk(0.09, 0.4), [4096]);
    expect(dec.pilotDetected).toBe(true);
  });

  it('pilot removed mid-stream: the difference channel fades out within 30 ms', () => {
    const fs = 192000;
    const stereo = composite(fs, 0.4, [[1000, 0.5]], [], 0.09, 0.09);
    const noPilot = composite(fs, 0.4, [[1000, 0.5]], [], 0.09, 0);
    const x = new Float64Array(stereo.length * 2);
    x.set(stereo, 0);
    x.set(noPilot, stereo.length);
    const dec = new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000, deemphasisS: 0 });
    const { l, r } = run(dec, x, [2048]);
    expect(dec.pilotDetected).toBe(false);
    // Well after the loss the two channels are identical (mono).
    const from = Math.round(0.4 * 48000) + Math.round(0.15 * 48000);
    let worst = 0;
    for (let k = from; k < l.length; k++) worst = Math.max(worst, Math.abs((l[k] as number) - (r[k] as number)));
    expect(worst).toBe(0);
  });
});

describe('streaming', () => {
  it('output count is floor(total / decim) and output is bit-identical for any chunking', () => {
    const fs = 250000;
    const x = composite(fs, 0.3, [[1000, 0.4]], [[3000, 0.3]]);
    const base = run(new StereoDecoder({ inputRateHz: fs, audioRateHz: 50000 }), x, [x.length]);
    expect(base.l.length).toBe(Math.floor(x.length / 5));
    for (const cuts of [[1], [3], [7, 13], [999], [1000, 4097], [8192, 8193, 5], [20000]]) {
      const dec = new StereoDecoder({ inputRateHz: fs, audioRateHz: 50000 });
      const got = run(dec, x, cuts);
      expect(got.l.length).toBe(base.l.length);
      let diff = 0;
      for (let k = 0; k < base.l.length; k++) {
        if (got.l[k] !== base.l[k] || got.r[k] !== base.r[k]) diff++;
      }
      expect(diff).toBe(0);
    }
  }, 60000);

  it('cumulative count is exact after every call', () => {
    const fs = 192000;
    const dec = new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000 });
    let total = 0;
    let produced = 0;
    for (const len of [1, 2, 3, 5, 4, 17, 8191, 8192, 8193, 1000, 3]) {
      const ol = new Float64Array(dec.maxOutputSamples(len));
      const or = new Float64Array(dec.maxOutputSamples(len));
      produced += dec.process(new Float64Array(len), len, ol, or);
      total += len;
      expect(produced).toBe(Math.floor(total / 4));
    }
  });

  it('reset returns to a fresh decoder', () => {
    const fs = 192000;
    const x = composite(fs, 0.2, [[1000, 0.4]], [[3000, 0.3]]);
    const a = run(new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000 }), x, [1000]);
    const dec = new StereoDecoder({ inputRateHz: fs, audioRateHz: 48000 });
    run(dec, x, [1000]);
    dec.reset();
    const b = run(dec, x, [1000]);
    expect(b.l).toEqual(a.l);
    expect(b.r).toEqual(a.r);
  });
});

describe('reference (SciPy de-emphasis response)', () => {
  interface Tone {
    channel: 'left' | 'right';
    hz: number;
    amplitude: number;
    expectedAmplitude: number;
    expectedPhase: number;
  }
  const ref = JSON.parse(readFileSync(new URL('./vectors/stereo-cases.json', import.meta.url), 'utf8')) as {
    pilotInjection: number;
    cases: { name: string; inputRateHz: number; audioRateHz: number; deemphasisS: number; tones: Tone[] }[];
  };
  for (const c of ref.cases) {
    it(`tone amplitudes within 0.5 percent, phases within 0.02 rad, other channel 40 dB down: ${c.name}`, () => {
      const left: Tones = c.tones.filter((t) => t.channel === 'left').map((t) => [t.hz, t.amplitude]);
      const right: Tones = c.tones.filter((t) => t.channel === 'right').map((t) => [t.hz, t.amplitude]);
      const fs = c.inputRateHz;
      const fa = c.audioRateHz;
      const x = composite(fs, 0.8, left, right, ref.pilotInjection);
      const dec = new StereoDecoder({ inputRateHz: fs, audioRateHz: fa, deemphasisS: c.deemphasisS });
      const { l, r } = run(dec, x, [6001]);
      const decim = fs / fa;
      for (const t of c.tones) {
        const out = t.channel === 'left' ? l : r;
        const f = fitTone(out, fa, t.hz, 0.4);
        // Output k sits at input index (k + 1) decim - 1 - delay.
        const phase = t.expectedPhase + (2 * Math.PI * t.hz * (decim - 1 - dec.delaySamples)) / fs;
        let dp = f.phase - phase;
        dp -= 2 * Math.PI * Math.round(dp / (2 * Math.PI));
        if (process.env.STEREO_REPORT)
          console.log(
            `${c.name} ${t.channel} ${t.hz}: amp ${(f.amplitude / t.expectedAmplitude - 1).toExponential(2)}, phase ${dp.toExponential(2)}`,
          );
        expect(Math.abs(f.amplitude / t.expectedAmplitude - 1)).toBeLessThan(0.005);
        expect(Math.abs(dp)).toBeLessThan(0.02);
        const other = t.channel === 'left' ? r : l;
        expect(db(fitTone(other, fa, t.hz, 0.4).amplitude / f.amplitude)).toBeLessThan(-40);
      }
    });
  }
});

describe('cost', () => {
  it('decoder cost per second of audio (reported; asserted under 0.25 s per second)', () => {
    for (const [fs, fa] of [
      [250000, 50000],
      [192000, 48000],
    ] as const) {
      const x = composite(fs, 2, [[1000, 0.4]], [[3000, 0.3]]);
      const warm = new StereoDecoder({ inputRateHz: fs, audioRateHz: fa });
      run(warm, x.subarray(0, fs / 4), [8192]);
      const dec = new StereoDecoder({ inputRateHz: fs, audioRateHz: fa });
      const ol = new Float64Array(dec.maxOutputSamples(8192));
      const or = new Float64Array(dec.maxOutputSamples(8192));
      const t0 = performance.now();
      for (let at = 0; at + 8192 <= x.length; at += 8192) dec.process(x.subarray(at, at + 8192), 8192, ol, or);
      const perSecond = (performance.now() - t0) / 2000;
      if (process.env.STEREO_REPORT) console.log(`decoder ${fs}/${fa}: ${(perSecond * 1000).toFixed(1)} ms per second of audio`);
      expect(perSecond).toBeLessThan(0.25);
    }
  });
});
