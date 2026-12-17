import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ChannelReceiver, sinad, toneFit } from '../../demod/src/index.js';
import { AmAudioSource, CwKeyedSource, SsbAudioSource } from '../src/index.js';
import { analyticTaps, fft } from '../src/ssb-audio.js';

interface Case {
  name: string;
  loop: boolean;
  fs: number;
  offsetHz: number;
  amplitude: number;
  start: number;
  index: number[];
  i: number[];
  q: number[];
  [k: string]: unknown;
}
const file = JSON.parse(readFileSync(new URL('./vectors/am-ssb-cw-cases.json', import.meta.url), 'utf8')) as {
  fs: number;
  fa: number;
  audio: number[];
  am: (Case & { m: number })[];
  ssb: (Case & { sideband: 'usb' | 'lsb' })[];
  cw: (Case & { riseS: number; fallS: number; intervals: number[][]; period: number; bounds: [boolean, number][] })[];
};
const clip = Float32Array.from(file.audio);

const sine = (n: number, fa: number, hz: number, amp = 1): Float32Array =>
  Float32Array.from({ length: n }, (_, j) => amp * Math.cos((2 * Math.PI * hz * j) / fa));

interface Src {
  addTo(iq: Float32Array, startSample: bigint): void;
}

function renderCut(src: Src, start: bigint, total: number, cuts: number[]): Float32Array {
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

function mismatches(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let c = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) c++;
  return c;
}

/** Largest complex difference between the rendered samples and a fixture. */
function worstVsFixture(rendered: Float32Array, c: Case): number {
  let worst = 0;
  c.index.forEach((n, k) => {
    const di = (rendered[2 * n] as number) - (c.i[k] as number);
    const dq = (rendered[2 * n + 1] as number) - (c.q[k] as number);
    worst = Math.max(worst, Math.hypot(di, dq));
  });
  return worst;
}

const FS = file.fs;
const FA = file.fa;
const amCfg = { sampleRateHz: FS, offsetHz: 123_457, amplitude: 0.7, modulationIndex: 0.8, audioRateHz: FA };
const ssbCfg = { sampleRateHz: FS, offsetHz: 61_234, amplitude: 0.6, audioRateHz: FA, sideband: 'usb' as const };
const cwCfg = { sampleRateHz: 48_000, offsetHz: 5_001, amplitude: 0.8 };

function makeAm(loop: boolean, start = 777n): AmAudioSource {
  const s = new AmAudioSource(amCfg);
  s.setAudio(clip, start, loop);
  return s;
}
function makeSsb(loop: boolean, start = 1001n, sideband: 'usb' | 'lsb' = 'usb'): SsbAudioSource {
  const s = new SsbAudioSource({ ...ssbCfg, sideband });
  s.setAudio(clip, start, loop);
  return s;
}
function makeCw(loop: boolean, start = 123n): CwKeyedSource {
  const s = new CwKeyedSource(cwCfg);
  s.setText('PARIS 7C', 20, start, loop);
  return s;
}

describe.each([
  ['AmAudioSource', makeAm],
  ['SsbAudioSource', makeSsb],
  ['CwKeyedSource', makeCw],
] as const)('%s determinism', (_name, make) => {
  const total = 60_000;
  const cuts = [1, 7, 4093, 16, 33, 12345, 2, 999];

  it('is bit-exact however the stream is cut into blocks (loop and once)', () => {
    for (const loop of [false, true]) {
      const whole = renderCut(make(loop), 0n, total, [total]);
      expect(mismatches(renderCut(make(loop), 0n, total, cuts), whole)).toBe(0);
      expect(whole.some((v) => v !== 0)).toBe(true);
    }
  });

  it('seeking mid-stream equals the same span of a full render, including a start index near 1e12', () => {
    for (const loop of [false, true]) {
      const full = renderCut(make(loop), 0n, total, [total]);
      const part = new Float32Array(2 * 5000);
      make(loop).addTo(part, 31_337n);
      expect(mismatches(part, full.subarray(2 * 31_337, 2 * 36_337))).toBe(0);
    }
    const far = 10n ** 12n;
    const a = make(true, far - 500n);
    const whole = renderCut(a, far - 2000n, 8000, [8000]);
    const cut = renderCut(make(true, far - 500n), far - 2000n, 8000, [13, 1000, 1]);
    expect(mismatches(cut, whole)).toBe(0);
    const tail = new Float32Array(2 * 3000);
    make(true, far - 500n).addTo(tail, far + 3000n);
    const full = renderCut(make(true, far - 500n), far - 2000n, 8000 + 3000, [11_000]);
    expect(mismatches(tail, full.subarray(2 * 5000, 2 * 8000))).toBe(0);
  });

  it('adds into the buffer instead of overwriting it', () => {
    const a = renderCut(make(false), 0n, 4000, [4000]);
    const b = new Float32Array(2 * 4000).fill(1);
    make(false).addTo(b, 0n);
    let worst = 0;
    for (let i = 0; i < b.length; i++) worst = Math.max(worst, Math.abs((b[i] as number) - 1 - (a[i] as number)));
    expect(worst).toBeLessThan(2e-7);
  });
});

describe('Python reference (fixtures from reference/make_am_ssb_cw_fixtures.py)', () => {
  const TOL = 2e-6;
  it('AM samples match, loop and once', () => {
    for (const c of file.am) {
      const r = renderCut(makeAm(c.loop), 0n, 150_000, [150_000]);
      const w = worstVsFixture(r, c);
      console.log(`${c.name}: worst difference ${w.toExponential(2)}`);
      expect(w).toBeLessThan(TOL);
    }
  });
  it('SSB samples match, usb and lsb, loop and once', () => {
    for (const c of file.ssb) {
      const r = renderCut(makeSsb(c.loop, 1001n, c.sideband), 0n, 150_000, [150_000]);
      const s = new SsbAudioSource({ ...ssbCfg, offsetHz: c.offsetHz, amplitude: c.amplitude, sideband: c.sideband });
      s.setAudio(clip, BigInt(c.start), c.loop);
      const w = worstVsFixture(renderCut(s, 0n, 150_000, [150_000]), c);
      console.log(`${c.name}: worst difference ${w.toExponential(2)} (taps ${String(c.taps)})`);
      expect(w).toBeLessThan(TOL);
      expect(r.length).toBe(300_000);
    }
  });
  it('CW samples and intervals match', () => {
    for (const c of file.cw) {
      const s = new CwKeyedSource({ sampleRateHz: c.fs, offsetHz: c.offsetHz, amplitude: c.amplitude, riseS: c.riseS, fallS: c.fallS });
      if (c.name.startsWith('cw-text')) s.setText('PARIS 7C', 20, BigInt(c.start), c.loop);
      else if (c.name.startsWith('cw-long-fall')) s.setText('EEE', 25, BigInt(c.start), c.loop);
      else if (c.name === 'cw-loop-steady') s.setKeying([{ on: true, seconds: 1 }], BigInt(c.start), true);
      else if (c.name === 'cw-loop-wrap-keydown')
        s.setKeying(
          [
            { on: true, seconds: 0.02 },
            { on: false, seconds: 0.01 },
            { on: true, seconds: 0.02 },
          ],
          BigInt(c.start),
          true,
        );
      else {
        const els = [
          [true, 0.03],
          [false, 0.01],
          [true, 0.0021],
          [false, 0.0037],
          [true, 0.05],
          [false, 0.02],
        ] as const;
        s.setKeying(
          els.map(([on, seconds]) => ({ on, seconds })),
          BigInt(c.start),
          c.loop,
        );
      }
      expect(s.keyDownIntervals.map((v) => [...v])).toEqual(c.intervals);
      expect(s.lengthSamples).toBe(c.period);
      const total = Math.max(...c.index) + 1;
      const w = worstVsFixture(renderCut(s, 0n, total, [total]), c);
      console.log(`${c.name}: worst difference ${w.toExponential(2)}`);
      expect(w).toBeLessThan(TOL);
    }
  });
});

/** Magnitude of the Hann-windowed DFT of IQ samples (from index 0, n samples) at frequency hz. */
function toneLevel(iq: Float32Array, n: number, fs: number, hz: number): number {
  let re = 0;
  let im = 0;
  let wsum = 0;
  for (let k = 0; k < n; k++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (k + 0.5)) / n);
    const ph = (-2 * Math.PI * hz * k) / fs;
    const c = Math.cos(ph);
    const s = Math.sin(ph);
    const xr = iq[2 * k] as number;
    const xi = iq[2 * k + 1] as number;
    re += w * (xr * c - xi * s);
    im += w * (xr * s + xi * c);
    wsum += w;
  }
  return Math.hypot(re, im) / wsum;
}

describe('AmAudioSource', () => {
  it('is an unmodulated carrier before the audio starts, and after a clip played once', () => {
    const s = makeAm(false, 20_000n);
    const iq = new Float32Array(2 * 1000);
    s.addTo(iq, 0n);
    let worst = 0;
    for (let n = 0; n < 1000; n++) {
      const ph = (2 * Math.PI * Number((BigInt(n) * 123_457n) % BigInt(FS))) / FS;
      worst = Math.max(worst, Math.hypot((iq[2 * n] as number) - 0.7 * Math.cos(ph), (iq[2 * n + 1] as number) - 0.7 * Math.sin(ph)));
    }
    expect(worst).toBeLessThan(1e-6);
    const end = new Float32Array(2 * 100);
    s.addTo(end, 20_000n + 48_000n + 5000n);
    for (let n = 0; n < 100; n++) expect(Math.hypot(end[2 * n] as number, end[2 * n + 1] as number)).toBeCloseTo(0.7, 5);
  });

  it('has continuous loop: one audio period later the signal repeats (rotated by the carrier)', () => {
    const s = makeAm(true, 0n);
    const period = (clip.length * FS) / FA; // 48000 IQ samples
    const a = new Float32Array(2 * 2000);
    const b = new Float32Array(2 * 2000);
    s.addTo(a, 5000n);
    s.addTo(b, BigInt(5000 + period));
    // Both carriers: shift of `period` samples is a rotation of 2 pi offset period / fs.
    const rot = (2 * Math.PI * 123_457 * period) / FS;
    let worst = 0;
    for (let n = 0; n < 2000; n++) {
      const re = (a[2 * n] as number) * Math.cos(rot) - (a[2 * n + 1] as number) * Math.sin(rot);
      const im = (a[2 * n] as number) * Math.sin(rot) + (a[2 * n + 1] as number) * Math.cos(rot);
      worst = Math.max(worst, Math.hypot(re - (b[2 * n] as number), im - (b[2 * n + 1] as number)));
    }
    expect(worst).toBeLessThan(1e-5);
    // No step across the wrap: sample-to-sample change stays at carrier-rotation size.
    const w = new Float32Array(2 * 400);
    s.addTo(w, BigInt(period - 200));
    let step = 0;
    for (let n = 1; n < 400; n++)
      step = Math.max(
        step,
        Math.hypot((w[2 * n] as number) - (w[2 * n - 2] as number), (w[2 * n + 1] as number) - (w[2 * n - 1] as number)),
      );
    expect(step).toBeLessThan((0.7 * 1.8 * (2 * Math.PI * 123_457)) / FS + 0.05);
  });

  it('interpolation error of a 1 kHz tone at 48 kHz stays below the documented bound', () => {
    const fa = 48_000;
    const s = new AmAudioSource({ ...amCfg, offsetHz: 0, amplitude: 1, modulationIndex: 1 });
    s.setAudio(sine(fa, fa, 1000), 0n, true);
    const total = 100_000;
    const iq = renderCut(s, 0n, total, [total]);
    let worst = 0;
    for (let n = 0; n < total; n++)
      worst = Math.max(worst, Math.abs((iq[2 * n] as number) - (1 + Math.cos((2 * Math.PI * 1000 * n) / FS))));
    const bound = 0.05 * ((Math.PI * 2 * 1000) / fa) ** 3; // README: error <= 0.05 (2 pi f / fa)^3 of the audio amplitude
    console.log(`AM interpolation error ${worst.toExponential(2)}, bound ${bound.toExponential(2)}`);
    expect(worst).toBeLessThan(bound);
  });

  it('rejects an invalid modulation index and bad audio', () => {
    expect(() => new AmAudioSource({ ...amCfg, modulationIndex: 1.1 })).toThrow(RangeError);
    expect(() => makeAm(false).setAudio(Float32Array.of(0, Number.NaN), 0n, false)).toThrow(RangeError);
  });

  it('round trip through ChannelReceiver (am): recovers the tone, level proportional to m', () => {
    const fs = 480_000;
    const fa = 48_000;
    const lvl: number[] = [];
    for (const m of [0.5, 1.0]) {
      const src = new AmAudioSource({ sampleRateHz: fs, offsetHz: 100_000, amplitude: 0.5, modulationIndex: m, audioRateHz: fa });
      src.setAudio(sine(fa, fa, 1000), 0n, true);
      const rx = new ChannelReceiver({ mode: 'am', inputRateHz: fs, audioRateHz: fa, offsetHz: 100_000 });
      const audio: number[] = [];
      for (let at = 0; at < fs; at += 10_000) {
        const buf = new Float32Array(20_000);
        src.addTo(buf, BigInt(at));
        audio.push(...rx.process(buf));
      }
      const a = audio.slice(5000);
      const s = sinad(a, fa, 1000);
      lvl.push(toneFit(a, fa, 1000).amplitude);
      console.log(`AM m=${m} round trip SINAD ${s.toFixed(1)} dB amplitude ${(lvl[lvl.length - 1] as number).toFixed(4)}`);
      expect(s).toBeGreaterThanOrEqual(40);
    }
    expect((lvl[0] as number) / (lvl[1] as number)).toBeGreaterThan(0.48);
    expect((lvl[0] as number) / (lvl[1] as number)).toBeLessThan(0.52);
  });
});

describe('SsbAudioSource', () => {
  const fs = 480_000;
  const fa = 48_000;
  const off = 100_000;
  const run = (side: 'usb' | 'lsb', hz: number): Float32Array => {
    const s = new SsbAudioSource({ sampleRateHz: fs, offsetHz: off, amplitude: 1, audioRateHz: fa, sideband: side });
    s.setAudio(sine(fa, fa, hz), 0n, true);
    const iq = new Float32Array(2 * 65_536);
    s.addTo(iq, 100_000n);
    return iq;
  };

  it('suppresses the opposite sideband and the carrier by at least 50 dB, usb and lsb, across the band', () => {
    let minOpp = Number.POSITIVE_INFINITY;
    let minCar = Number.POSITIVE_INFINITY;
    for (const side of ['usb', 'lsb'] as const) {
      const sgn = side === 'usb' ? 1 : -1;
      for (const hz of [400, 1000, 2500]) {
        const iq = run(side, hz);
        // The DFT index origin is sample 100000; carrier phase is accounted for by taking magnitudes only.
        const wanted = toneLevel(iq, 65_536, fs, off + sgn * hz);
        const opp = toneLevel(iq, 65_536, fs, off - sgn * hz);
        const car = toneLevel(iq, 65_536, fs, off);
        // a full-scale in-band tone gives amplitude 1 (the analytic signal, not half of it)
        expect(wanted).toBeGreaterThan(0.95);
        expect(wanted).toBeLessThan(1.05);
        const oppDb = 20 * Math.log10(wanted / Math.max(opp, 1e-12));
        const carDb = 20 * Math.log10(wanted / Math.max(car, 1e-12));
        minOpp = Math.min(minOpp, oppDb);
        minCar = Math.min(minCar, carDb);
        console.log(`${side} ${hz} Hz: opposite sideband -${oppDb.toFixed(1)} dB, carrier -${carDb.toFixed(1)} dB`);
      }
    }
    expect(minOpp).toBeGreaterThanOrEqual(50);
    expect(minCar).toBeGreaterThanOrEqual(50);
  });

  it('has continuous loop: the signal repeats after one audio period', () => {
    const s = makeSsb(true, 0n);
    const period = (clip.length * FS) / FA;
    const a = new Float32Array(2 * 2000);
    const b = new Float32Array(2 * 2000);
    s.addTo(a, 5000n);
    s.addTo(b, BigInt(5000 + period));
    const rot = (2 * Math.PI * 61_234 * period) / FS;
    let worst = 0;
    for (let n = 0; n < 2000; n++) {
      const re = (a[2 * n] as number) * Math.cos(rot) - (a[2 * n + 1] as number) * Math.sin(rot);
      const im = (a[2 * n] as number) * Math.sin(rot) + (a[2 * n + 1] as number) * Math.cos(rot);
      worst = Math.max(worst, Math.hypot(re - (b[2 * n] as number), im - (b[2 * n + 1] as number)));
    }
    expect(worst).toBeLessThan(1e-5);
  });

  it('is silent before the audio starts', () => {
    const s = makeSsb(true, 5000n);
    const iq = new Float32Array(2 * 5000);
    s.addTo(iq, 0n);
    expect(iq.every((v) => v === 0)).toBe(true);
  });

  it.each(['usb', 'lsb'] as const)('round trip through ChannelReceiver (%s): recovers a 1 kHz tone', (side) => {
    const sgn = side === 'usb' ? 1 : -1;
    const src = new SsbAudioSource({ sampleRateHz: fs, offsetHz: off * sgn, amplitude: 0.5, audioRateHz: fa, sideband: side });
    src.setAudio(sine(fa, fa, 1000, 0.8), 0n, true);
    const rx = new ChannelReceiver({ mode: side, inputRateHz: fs, audioRateHz: fa, offsetHz: off * sgn });
    const wrong = new ChannelReceiver({ mode: side === 'usb' ? 'lsb' : 'usb', inputRateHz: fs, audioRateHz: fa, offsetHz: off * sgn });
    const audio: number[] = [];
    const bad: number[] = [];
    for (let at = 0; at < fs; at += 10_000) {
      const buf = new Float32Array(20_000);
      src.addTo(buf, BigInt(at));
      audio.push(...rx.process(buf));
      bad.push(...wrong.process(buf));
    }
    const a = audio.slice(5000);
    const s = sinad(a, fa, 1000);
    const good = toneFit(a, fa, 1000).amplitude;
    const opp = toneFit(bad.slice(5000), fa, 1000).amplitude;
    console.log(
      `${side} round trip SINAD ${s.toFixed(1)} dB, amplitude ${good.toFixed(4)}, wrong-sideband receiver ${(20 * Math.log10(opp / good)).toFixed(1)} dB`,
    );
    expect(s).toBeGreaterThanOrEqual(40);
    expect(opp / good).toBeLessThan(0.01);
  });

  it('rejects invalid configuration and audio', () => {
    expect(() => new SsbAudioSource({ ...ssbCfg, audioHighHz: 24_000 })).toThrow(RangeError);
    expect(() => makeSsb(false).setAudio(Float32Array.of(Number.POSITIVE_INFINITY), 0n, false)).toThrow(RangeError);
  });
});

describe('CwKeyedSource', () => {
  it('places elements on the sample: PARIS at 20 wpm is 50 units of 2880 samples at 48 kHz', () => {
    const s = new CwKeyedSource(cwCfg);
    s.setText('PARIS', 20, 1000n, true);
    const unit = 2880;
    const iv = s.keyDownIntervals.map((v) => [...v]);
    // P = .--.  A = .-  R = .-.  I = ..  S = ...; gaps 1, 3 (letters)
    const units: [number, number][] = [
      [0, 1],
      [2, 5],
      [6, 9],
      [10, 11],
      [14, 15],
      [16, 19],
      [22, 23],
      [24, 27],
      [28, 29],
      [32, 33],
      [34, 35],
      [38, 39],
      [40, 41],
      [42, 43],
    ];
    expect(iv).toEqual(units.map(([a, b]) => [a * unit, b * unit]));
    expect(s.lengthSamples).toBe(50 * unit); // PARIS plus the 7-unit word gap is the 50-unit standard word
    // The envelope: zero before the element, 1 inside after the rise, zero after the fall.
    const iq = new Float32Array(2 * 3 * unit);
    const c = new CwKeyedSource({ ...cwCfg, offsetHz: 0 });
    c.setText('PARIS', 20, 1000n, false);
    c.addTo(iq, 1000n);
    const mag = (n: number): number => Math.hypot(iq[2 * n] as number, iq[2 * n + 1] as number);
    const rise = 240;
    expect(mag(0)).toBe(0);
    expect(mag(rise)).toBeCloseTo(0.8, 6);
    expect(mag(unit - 1)).toBeCloseTo(0.8, 6);
    expect(mag(unit + 240)).toBeLessThan(1e-6);
    expect(mag(unit + 120)).toBeCloseTo(0.4, 5); // half amplitude at the middle of the fall
  });

  it('wpm and element-duration inputs agree', () => {
    const a = new CwKeyedSource(cwCfg);
    const b = new CwKeyedSource(cwCfg);
    a.setText('K', 20, 0n, false);
    b.setKeying(
      [
        { on: true, seconds: 0.18 },
        { on: false, seconds: 0.06 },
        { on: true, seconds: 0.06 },
        { on: false, seconds: 0.06 },
        { on: true, seconds: 0.18 },
      ],
      0n,
      false,
    );
    expect(a.keyDownIntervals).toEqual(b.keyDownIntervals);
  });

  it('is key-up before the start and after a sequence played once; rejects unknown characters', () => {
    const s = new CwKeyedSource(cwCfg);
    s.setText('E', 20, 5000n, false);
    const iq = new Float32Array(2 * 20_000);
    s.addTo(iq, 0n);
    for (let n = 0; n < 5000; n++) expect(iq[2 * n]).toBe(0);
    for (let n = 5000 + 2880 + 240; n < 20_000; n++) expect(iq[2 * n]).toBe(0);
    expect(() => s.setText('~', 20, 0n, false)).toThrow(RangeError);
  });

  /** Fraction of the power outside |f| < band, from a Hann-windowed FFT of n samples. */
  function powerOutside(iq: Float32Array, n: number, fs: number, band: number): number {
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (k + 0.5)) / n);
      re[k] = w * (iq[2 * k] as number);
      im[k] = w * (iq[2 * k + 1] as number);
    }
    fft(re, im, false);
    let out = 0;
    let all = 0;
    for (let k = 0; k < n; k++) {
      const f = ((k + n / 2) % n) - n / 2;
      const p = (re[k] as number) ** 2 + (im[k] as number) ** 2;
      all += p;
      if (Math.abs((f * fs) / n) > band) out += p;
    }
    return out / all;
  }

  it('bounds the keying sidebands by the shaping: all but 1e-5 of the power inside 2 / T of the carrier, far less than hard keying', () => {
    const fs = 48_000;
    const n = 262_144;
    const res: Record<string, number> = {};
    for (const riseS of [0.005, 0.01, 0]) {
      const s = new CwKeyedSource({ sampleRateHz: fs, offsetHz: 0, amplitude: 1, riseS, fallS: riseS });
      s.setText('PARIS PARIS', 20, 0n, true);
      const iq = new Float32Array(2 * n);
      s.addTo(iq, 0n);
      const T = riseS > 0 ? riseS : 0.005;
      res[`${riseS}`] = powerOutside(iq, n, fs, 2 / T);
      console.log(`rise ${riseS} s: fraction of power beyond 2/T = ${(2 / T).toFixed(0)} Hz: ${res[`${riseS}`]?.toExponential(2)}`);
    }
    expect(res['0.005']).toBeLessThan(1e-5);
    expect(res['0.01']).toBeLessThan(1e-5);
    expect(res['0']).toBeGreaterThan(100 * (res['0.005'] as number));
  });

  it('round trip through ChannelReceiver (cw): recovers the keying timing', () => {
    const fs = 480_000;
    const fa = 48_000;
    const src = new CwKeyedSource({ sampleRateHz: fs, offsetHz: 100_000, amplitude: 0.5 });
    // Elements of 80 to 300 ms starting at IQ sample 48000 (0.1 s).
    const els = [0.3, 0.1, 0.1, 0.1, 0.3, 0.1, 0.1].map((seconds, k) => ({ on: k % 2 === 0, seconds }));
    src.setKeying(els, 48_000n, false);
    const rx = new ChannelReceiver({ mode: 'cw', inputRateHz: fs, audioRateHz: fa, offsetHz: 100_000 });
    const audio: number[] = [];
    for (let at = 0; at < 1.3 * fs; at += 10_000) {
      const buf = new Float32Array(20_000);
      src.addTo(buf, BigInt(at));
      audio.push(...rx.process(buf));
    }
    // Envelope: moving average of |audio| over 4 ms; threshold at half the peak.
    const win = 192;
    const env: number[] = [];
    let acc = 0;
    for (let k = 0; k < audio.length; k++) {
      acc += Math.abs(audio[k] as number);
      if (k >= win) acc -= Math.abs(audio[k - win] as number);
      env.push(acc / win);
    }
    const peak = Math.max(...env);
    const runs: [number, number][] = [];
    let begin = -1;
    env.forEach((v, k) => {
      const on = v > 0.5 * peak;
      if (on && begin < 0) begin = k;
      if (!on && begin >= 0) {
        runs.push([begin, k]);
        begin = -1;
      }
    });
    const expected = src.keyDownIntervals.map(([a, b]) => [(a + 48_000) / 10, (b + 48_000) / 10]);
    console.log(`CW round trip runs ${JSON.stringify(runs)} expected ${JSON.stringify(expected)}`);
    expect(runs.length).toBe(expected.length);
    // Receiver filter delay shifts both edges; durations must agree within 10 ms (480 samples at 48 kHz; the receiver AGC and 500 Hz filter smear the edges by about 6 ms at worst).
    runs.forEach(([a, b], k) => {
      const [ea, eb] = expected[k] as number[];
      expect(Math.abs(b - a - ((eb as number) - (ea as number)))).toBeLessThan(480);
    });
    // The pitch is the receiver's default 700 Hz.
    const first = audio.slice(Math.round((runs[0] as number[])[0] as number) + 1000, Math.round((runs[0] as number[])[1] as number) - 1000);
    expect(toneFit(first, fa, 700).sinadDb).toBeGreaterThan(30);
  });
});

describe('performance', () => {
  const timeIt = (label: string, src: Src, limitMs: number): void => {
    const buf = new Float32Array(131072 * 2);
    for (let w = 0; w < 50; w++) src.addTo(buf, BigInt(w) * 131072n);
    const times: number[] = [];
    for (let b = 0; b < 200; b++) {
      buf.fill(0);
      const t0 = performance.now();
      src.addTo(buf, BigInt(b + 50) * 131072n);
      times.push(performance.now() - t0);
    }
    const mean = times.reduce((x, y) => x + y, 0) / 200;
    const worst = Math.max(...times);
    times.sort((x, y) => x - y);
    const quick = times.slice(0, 50).reduce((x, y) => x + y, 0) / 50;
    console.log(
      `${label}.addTo 131072 samples: mean ${mean.toFixed(3)} ms, fastest quarter ${quick.toFixed(3)} ms, worst ${worst.toFixed(3)} ms`,
    );
    expect(quick).toBeLessThan(limitMs);
  };
  const LIMIT = 4;
  it(`AmAudioSource renders a 131072-sample block in under ${LIMIT} ms (fastest quarter of 200 blocks)`, () => {
    const s = new AmAudioSource({ sampleRateHz: 8_000_000, offsetHz: 500_000, amplitude: 0.5, modulationIndex: 0.8, audioRateHz: 48_000 });
    s.setAudio(clip, 0n, true);
    timeIt('AmAudioSource', s, LIMIT);
  });
  it(`SsbAudioSource renders a 131072-sample block in under ${LIMIT} ms (fastest quarter of 200 blocks)`, () => {
    const s = new SsbAudioSource({ sampleRateHz: 8_000_000, offsetHz: 500_000, amplitude: 0.5, audioRateHz: 48_000, sideband: 'usb' });
    s.setAudio(clip, 0n, true);
    timeIt('SsbAudioSource', s, LIMIT);
  });
  it(`CwKeyedSource renders a 131072-sample block in under ${LIMIT} ms (fastest quarter of 200 blocks)`, () => {
    const s = new CwKeyedSource({ sampleRateHz: 8_000_000, offsetHz: 500_000, amplitude: 0.5 });
    s.setText('PARIS PARIS', 25, 0n, true);
    timeIt('CwKeyedSource', s, LIMIT);
  });
});

describe('review fixes', () => {
  it('AM clamps the envelope at zero when 1 + m x is negative (no inverted carrier)', () => {
    const s = new AmAudioSource({ sampleRateHz: 48_000, offsetHz: 1000, amplitude: 0.5, modulationIndex: 1, audioRateHz: 48_000 });
    s.setAudio(new Float32Array(400).fill(-1.5), 0n, true);
    const iq = new Float32Array(2 * 300);
    s.addTo(iq, 10n);
    expect(Math.max(...Array.from(iq, Math.abs))).toBe(0);
    // m x = -0.5 is not clamped: envelope 0.5 * 0.5
    s.setAudio(new Float32Array(400).fill(-0.5), 0n, true);
    s.setModulationIndex(1);
    const b = new Float32Array(2 * 8);
    s.addTo(b, 10n);
    expect(Math.hypot(b[0] as number, b[1] as number)).toBeCloseTo(0.25, 6);
  });

  it('all start samples must be bigint: a clear TypeError, not a mixing error', () => {
    const am = new AmAudioSource({ sampleRateHz: 48_000, offsetHz: 0, amplitude: 1, modulationIndex: 0.5, audioRateHz: 8000 });
    const ssb = new SsbAudioSource({ sampleRateHz: 48_000, offsetHz: 0, amplitude: 1, audioRateHz: 8000, sideband: 'usb' });
    const cw = new CwKeyedSource({ sampleRateHz: 48_000, offsetHz: 0, amplitude: 1 });
    const iq = new Float32Array(8);
    const bad = 0 as unknown as bigint;
    expect(() => am.setAudio(new Float32Array(4), bad, false)).toThrow(TypeError);
    expect(() => am.addTo(iq, bad)).toThrow(/bigint/);
    expect(() => ssb.setAudio(new Float32Array(4), bad, false)).toThrow(TypeError);
    expect(() => ssb.addTo(iq, bad)).toThrow(TypeError);
    expect(() => cw.setText('E', 20, bad, false)).toThrow(TypeError);
    expect(() => cw.setKeying([{ on: true, seconds: 1 }], bad, false)).toThrow(TypeError);
    expect(() => cw.addTo(iq, bad)).toThrow(TypeError);
  });

  it('SSB refuses audioLowHz below 50 Hz and a filter above the tap cap', () => {
    const base = { sampleRateHz: 480_000, offsetHz: 0, amplitude: 1, audioRateHz: 48_000, sideband: 'usb' as const };
    expect(() => new SsbAudioSource({ ...base, audioLowHz: 1 })).toThrow(/at least 50/);
    expect(() => new SsbAudioSource({ ...base, audioLowHz: 49.9 })).toThrow(RangeError);
    expect(
      () => new SsbAudioSource({ ...base, sampleRateHz: 4_800_000, audioRateHz: 4_000_000, audioLowHz: 50, audioHighHz: 2700 }),
    ).toThrow(/taps/);
    expect(new SsbAudioSource({ ...base, audioLowHz: 50 }).groupDelayAudioSamples).toBeGreaterThan(1000);
  });

  it('SSB overlap-save over many blocks equals direct convolution, once and looped (at block seams too)', () => {
    const fa = 48_000;
    const n = 70_000; // about five blocks of 16384 - (taps - 1)
    const x = Float32Array.from({ length: n }, (_, j) => 0.5 * Math.sin(0.01 * j * (1 + 0.0001 * j)) + 0.3 * Math.cos(0.37 * j));
    const { re, im, delay } = analyticTaps(fa, 300, 2700);
    const nt = re.length;
    for (const loop of [false, true]) {
      const s = new SsbAudioSource({ sampleRateHz: fa, offsetHz: 0, amplitude: 1, audioRateHz: fa, sideband: 'usb' });
      s.setAudio(x, 0n, loop);
      expect(s.groupDelayAudioSamples).toBe(delay);
      const len = loop ? n : n + nt - 1;
      const iq = new Float32Array(2 * len);
      s.addTo(iq, 0n);
      let worst = 0;
      const probe = [0, 5, nt - 2, nt, 14_500, 14_600, 16_000, 29_000, 29_100, 43_800, 60_000, n - 1, len - 1];
      for (const k of probe) {
        let yr = 0;
        let yi = 0;
        for (let j = 0; j < nt; j++) {
          let t = k - j;
          if (loop) t = ((t % n) + n) % n;
          else if (t < 0 || t >= n) continue;
          yr += (re[j] as number) * (x[t] as number);
          yi += (im[j] as number) * (x[t] as number);
        }
        worst = Math.max(worst, Math.hypot((iq[2 * k] as number) - yr, (iq[2 * k + 1] as number) - yi));
      }
      expect(worst).toBeLessThan(2e-6);
    }
  });

  it('CW: a key-down that continues across the loop boundary is one steady interval (no dip)', () => {
    const fs = 48_000;
    const s = new CwKeyedSource({ sampleRateHz: fs, offsetHz: 0, amplitude: 1, riseS: 0.01, fallS: 0.01 });
    s.setKeying(
      [
        { on: true, seconds: 0.02 },
        { on: false, seconds: 0.01 },
        { on: true, seconds: 0.02 },
      ],
      0n,
      true,
    );
    expect(s.keyDownIntervals).toEqual([[1440, 3360]]);
    const iq = new Float32Array(2 * 3 * 2400);
    s.addTo(iq, 0n);
    const mag = (k: number) => Math.hypot(iq[2 * k] as number, iq[2 * k + 1] as number);
    for (let k = 2000; k < 2800; k++) expect(mag(k)).toBeGreaterThan(0.999999); // across the boundary
    expect(mag(1440 + 5)).toBeLessThan(0.1); // a real rise after the gap
    const steady = new CwKeyedSource({ sampleRateHz: fs, offsetHz: 0, amplitude: 0.5 });
    steady.setKeying([{ on: true, seconds: 1 }], 0n, true);
    const b = new Float32Array(2 * 100);
    steady.addTo(b, 0n);
    b.fill(0);
    steady.addTo(b, 48_000n * 7n + 3n);
    for (let k = 0; k < 100; k++) expect(Math.hypot(b[2 * k] as number, b[2 * k + 1] as number)).toBeCloseTo(0.5, 6);
  });

  it('CW: a fall longer than gap + element + gap follows the maximum over all earlier intervals; edge limit enforced', () => {
    const fs = 48_000;
    const s = new CwKeyedSource({ sampleRateHz: fs, offsetHz: 0, amplitude: 1, riseS: 0.005, fallS: 0.2 });
    s.setText('EEE', 25, 0n, false);
    const iv = s.keyDownIntervals.map((v) => [...v] as [number, number]);
    expect(iv).toHaveLength(3);
    const iq = new Float32Array(2 * 30_000);
    s.addTo(iq, 0n);
    const R = 240;
    const F = 9600;
    const g = (t: number, b: number, c: number): number => {
      const u = t - b;
      if (u < 0) return 0;
      const r = u < R ? 0.5 * (1 - Math.cos((Math.PI * u) / R)) : 1;
      const d = t - c;
      const f = d < 0 ? 1 : d < F ? 0.5 * (1 + Math.cos((Math.PI * d) / F)) : 0;
      return r * f;
    };
    let worst = 0;
    for (let t = 0; t < 30_000; t += 7) {
      const want = Math.max(...iv.map(([b, c]) => g(t, b, c)));
      worst = Math.max(worst, Math.abs(Math.hypot(iq[2 * t] as number, iq[2 * t + 1] as number) - want));
    }
    expect(worst).toBeLessThan(2e-6);
    expect(() => new CwKeyedSource({ sampleRateHz: fs, offsetHz: 0, amplitude: 1, fallS: 11 })).toThrow(/at most 10/);
    expect(() => new CwKeyedSource({ sampleRateHz: fs, offsetHz: 0, amplitude: 1, riseS: 11 })).toThrow(RangeError);
  });

  it('CW with riseS 0 is at full level at sample b (the envelope is 0 at b only for a non-zero rise)', () => {
    const fs = 48_000;
    const hard = new CwKeyedSource({ sampleRateHz: fs, offsetHz: 0, amplitude: 1, riseS: 0, fallS: 0 });
    hard.setKeying(
      [
        { on: false, seconds: 0.01 },
        { on: true, seconds: 0.01 },
      ],
      0n,
      false,
    );
    const soft = new CwKeyedSource({ sampleRateHz: fs, offsetHz: 0, amplitude: 1, riseS: 0.005, fallS: 0.005 });
    soft.setKeying(
      [
        { on: false, seconds: 0.01 },
        { on: true, seconds: 0.01 },
      ],
      0n,
      false,
    );
    const a = new Float32Array(2 * 1000);
    const b = new Float32Array(2 * 1000);
    hard.addTo(a, 0n);
    soft.addTo(b, 0n);
    expect(a[2 * 480]).toBe(1);
    expect(b[2 * 480]).toBe(0);
  });
});
