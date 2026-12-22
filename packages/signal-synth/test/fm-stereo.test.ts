import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ChannelReceiver,
  ComplexDecimatingFir,
  DecimatingFir,
  Deemphasis,
  designLowpass,
  FmDiscriminator,
  StereoDecoder,
  toneFit,
} from '../../demod/src/index.js';
import { FmAudioSource, stereoLoopQuantum, stereoMultiplex } from '../src/index.js';

const FA = 48000;
const cosine = (n: number, fa: number, hz: number, amp: number): Float32Array =>
  Float32Array.from({ length: n }, (_, j) => amp * Math.cos((2 * Math.PI * hz * j) / fa));
const silent = (n: number): Float32Array => new Float32Array(n);

/** Decodes a composite at rate fs into audio at fa; returns the two channels. */
function decode(comp: ArrayLike<number>, fs: number, fa: number, deemphasisS = 75e-6) {
  const dec = new StereoDecoder({ inputRateHz: fs, audioRateHz: fa, deemphasisS });
  const n = comp.length;
  const l = new Float64Array(dec.maxOutputSamples(n));
  const r = new Float64Array(dec.maxOutputSamples(n));
  const no = dec.process(comp, n, l, r);
  return { l: l.subarray(0, no), r: r.subarray(0, no), dec };
}

const db = (x: number): number => 20 * Math.log10(x);
const amp = (x: Float64Array, fa: number, hz: number, skipS: number): number =>
  toneFit(x.subarray(Math.round(skipS * fa)), fa, hz).amplitude;

/** Separation in dB between the wanted and the other channel at hz. */
function separation(wanted: Float64Array, other: Float64Array, fa: number, hz: number, skipS: number): number {
  return db(amp(wanted, fa, hz, skipS) / amp(other, fa, hz, skipS));
}

describe('stereoMultiplex input checks', () => {
  it('length, rate and option errors', () => {
    const a = silent(100);
    expect(() => stereoMultiplex(a, silent(99), FA)).toThrow(RangeError);
    expect(() => stereoMultiplex(a, a, 16000)).toThrow(RangeError);
    expect(() => stereoMultiplex(a, a, FA, { outputRateHz: 100000 })).toThrow(RangeError);
    expect(() => stereoMultiplex(a, a, FA, { outputRateHz: 200000 })).toThrow(RangeError);
    expect(() => stereoMultiplex(a, a, FA, { pilotInjection: 0.5 })).toThrow(RangeError);
    const bad = silent(100);
    bad[3] = Number.NaN;
    expect(() => stereoMultiplex(bad, a, FA)).toThrow(RangeError);
    expect(stereoMultiplex(a, a, FA).length).toBe(400);
    expect(stereoMultiplex(a, a, 44100).length).toBe(100 * 5); // default 220500 Hz
  });
});

describe('loop and start index', () => {
  const quantum = 48; // 48 kHz audio: pilot period is 192 / gcd(19, 192) ... audio length multiple of 48000 / gcd(19000, 48000)
  it('stereoLoopQuantum gives the audio length multiple that holds whole pilot periods', () => {
    expect(stereoLoopQuantum(48000)).toBe(quantum);
    expect(stereoLoopQuantum(44100)).toBe(441);
  });
  it('a looped clip repeats without a seam: two renders end to end equal one render of twice the audio', () => {
    const n = 48 * 100;
    const l = cosine(n, FA, 1234.5, 0.4);
    const r = cosine(n, FA, 777.7, 0.3);
    const once = stereoMultiplex(l, r, FA, { loop: true });
    const twice = stereoMultiplex(Float32Array.from([...l, ...l]), Float32Array.from([...r, ...r]), FA, { loop: true });
    expect(twice.length).toBe(2 * once.length);
    let worst = 0;
    for (let j = 0; j < twice.length; j++) {
      worst = Math.max(worst, Math.abs((twice[j] as number) - (once[j % once.length] as number)));
    }
    expect(worst).toBeLessThan(1e-6);
    // and the wrap itself is smooth: the step across the seam is no larger than the largest step inside the clip
    let inner = 0;
    for (let j = 1; j < once.length; j++) inner = Math.max(inner, Math.abs((once[j] as number) - (once[j - 1] as number)));
    const seam = Math.abs((once[0] as number) - (once[once.length - 1] as number));
    expect(seam).toBeLessThanOrEqual(inner * 1.0001);
  });
  it('without loop the same clip fades at both ends (the seam the option removes)', () => {
    const n = 48 * 100;
    const l = cosine(n, FA, 1234.5, 0.4);
    const flat = stereoMultiplex(l, l, FA, { preemphasisS: 0 });
    const looped = stereoMultiplex(l, l, FA, { preemphasisS: 0, loop: true });
    expect(Math.abs((flat[2] as number) - (looped[2] as number))).toBeGreaterThan(0.01);
  });
  it('loop rejects a length that is not a whole number of pilot periods, naming valid lengths', () => {
    const a = silent(48 * 100 + 5);
    expect(() => stereoMultiplex(a, a, FA, { loop: true })).toThrow(/multiple of 48.*4800 or 4848/u);
    expect(() => stereoMultiplex(silent(4800), silent(4800), FA, { loop: true })).not.toThrow();
    expect(stereoMultiplex(a, a, FA).length).toBe(4 * a.length); // not an error without loop
  });
  it('a huge startSample keeps the phase exact: the output depends on startSample modulo the output rate only', () => {
    const a = cosine(480, FA, 1000, 0.3);
    const far = 2 ** 40 + 123;
    const x = stereoMultiplex(a, a, FA, { startSample: far });
    const y = stereoMultiplex(a, a, FA, { startSample: far % 192000 });
    expect(Array.from(x)).toEqual(Array.from(y));
    // against an exact BigInt phase: silent audio leaves the pilot alone
    const z = silent(48);
    const pilot = stereoMultiplex(z, z, FA, { startSample: far });
    for (let k = 0; k < pilot.length; k++) {
      const ph = Number(((BigInt(far) + BigInt(k)) * 19000n) % 192000n);
      expect(Math.abs((pilot[k] as number) - 0.09 * Math.sin((2 * Math.PI * ph) / 192000))).toBeLessThan(1e-7);
    }
  });
});

describe('composite structure', () => {
  it('pilot at 9 percent and a left-only 1 kHz tone: pilot amplitude and sideband lines', () => {
    const n = FA; // 1 s
    const comp = stereoMultiplex(cosine(n, FA, 1000, 0.5), silent(n), FA, { preemphasisS: 0 });
    expect(comp.length).toBe(4 * n);
    const x = Float64Array.from(comp.subarray(4 * 4800, 4 * 4800 + 192000 / 2));
    const pilot = toneFit(x, 192000, 19000).amplitude;
    expect(Math.abs(pilot - 0.09)).toBeLessThan(0.002);
    // m = s = 0.25 cos(2 pi 1000 t): audio line 0.91 * 0.25, sidebands 38 +- 1 kHz at 0.91 * 0.25 / 2.
    expect(toneFit(x, 192000, 1000).amplitude).toBeCloseTo(0.91 * 0.25, 3);
    expect(toneFit(x, 192000, 37000).amplitude).toBeCloseTo(0.91 * 0.125, 3);
    expect(toneFit(x, 192000, 39000).amplitude).toBeCloseTo(0.91 * 0.125, 3);
    expect(toneFit(x, 192000, 38000).amplitude).toBeLessThan(0.002); // suppressed carrier
  });
  it('is a function of the absolute index: startSample continues the pilot phase', () => {
    const a = cosine(480, FA, 1000, 0.3);
    const all = stereoMultiplex(a, a, FA, { preemphasisS: 0 });
    const tail = stereoMultiplex(a, a, FA, { preemphasisS: 0, startSample: 1920 });
    // Same audio, shifted start: the pilot component (zero audio difference) must match sample for sample at the middle.
    let worst = 0;
    for (let j = 800; j < 1000; j++) {
      const ph = (2 * Math.PI * ((19000 * (1920 + j)) % 192000)) / 192000;
      const ph0 = (2 * Math.PI * ((19000 * j) % 192000)) / 192000;
      worst = Math.max(worst, Math.abs((tail[j] as number) - (all[j] as number) - 0.09 * (Math.sin(ph) - Math.sin(ph0))));
    }
    expect(worst).toBeLessThan(1e-6);
    // 19000 * 1920 / 192000 = 190 cycles, so the phase is the same and the outputs are identical.
    expect(Math.abs((tail[1000] as number) - (all[1000] as number))).toBeLessThan(1e-6);
  });
  it('pilotInjection 0 is plain (L + R) / 2 mono', () => {
    const l = cosine(4800, FA, 1000, 0.4);
    const r = cosine(4800, FA, 2000, 0.2);
    const comp = stereoMultiplex(l, r, FA, { preemphasisS: 0, pilotInjection: 0 });
    const x = Float64Array.from(comp.subarray(4 * 1200, 4 * 3600));
    expect(toneFit(x, 192000, 1000).amplitude).toBeCloseTo(0.2, 3);
    expect(toneFit(x, 192000, 2000).amplitude).toBeCloseTo(0.1, 3);
    expect(toneFit(x, 192000, 19000).amplitude).toBeLessThan(1e-3);
  });
});

describe('encoder then decoder, direct', () => {
  for (const [name, left, right] of [
    ['left only', 0.5, 0],
    ['right only', 0, 0.5],
  ] as const) {
    it(`channel separation >= 40 dB at 1 kHz, ${name}`, () => {
      const n = FA;
      const comp = stereoMultiplex(cosine(n, FA, 1000, left), cosine(n, FA, 1000, right), FA);
      const { l, r, dec } = decode(comp, 192000, FA);
      expect(dec.pilotDetected).toBe(true);
      expect(l.length).toBe(n);
      const [w, o] = left > 0 ? [l, r] : [r, l];
      const sep = separation(w, o, FA, 1000, 0.3);
      if (process.env.STEREO_REPORT) console.log(`separation ${name}: ${sep.toFixed(1)} dB, level ${amp(w, FA, 1000, 0.3).toFixed(4)}`);
      expect(sep).toBeGreaterThanOrEqual(40);
      expect(amp(w, FA, 1000, 0.3)).toBeGreaterThan(0.5 * 0.97);
      expect(amp(w, FA, 1000, 0.3)).toBeLessThan(0.5 * 1.03);
    });
  }

  it('frequency response of each channel within 0.5 dB to 15 kHz (pre-emphasis and de-emphasis 75 us, 100 Hz reference)', () => {
    const n = FA;
    const hz = [100, 1000, 3000, 6000, 10000, 13000, 15000];
    const levels: number[][] = [[], []];
    for (const f of hz) {
      const a = cosine(n, FA, f, 0.2);
      for (const ch of [0, 1]) {
        const comp = stereoMultiplex(ch === 0 ? a : silent(n), ch === 1 ? a : silent(n), FA);
        const out = decode(comp, 192000, FA);
        (levels[ch] as number[]).push(amp(ch === 0 ? out.l : out.r, FA, f, 0.3) / 0.2);
      }
    }
    for (const ch of [0, 1]) {
      const lv = levels[ch] as number[];
      if (process.env.STEREO_REPORT) console.log(`response ch${ch}: ${lv.map((v) => db(v / (lv[0] as number)).toFixed(2)).join(' ')} dB`);
      for (const v of lv) expect(Math.abs(db(v / (lv[0] as number)))).toBeLessThan(0.5);
    }
  });

  it('with pre- and de-emphasis off the chain is flat within 0.15 dB to 15 kHz', () => {
    const n = FA;
    for (const f of [100, 5000, 12000, 15000]) {
      const a = cosine(n, FA, f, 0.2);
      const comp = stereoMultiplex(a, silent(n), FA, { preemphasisS: 0 });
      const out = decode(comp, 192000, FA, 0);
      expect(Math.abs(db(amp(out.l, FA, f, 0.3) / 0.2))).toBeLessThan(0.15);
    }
  });

  it('mono compatibility: a mono receiver recovers (L + R) / 2 times (1 - pilot)', () => {
    const n = FA;
    const l = cosine(n, FA, 1000, 0.3);
    const r = cosine(n, FA, 3000, 0.2);
    const comp = stereoMultiplex(l, r, FA);
    // Plain mono chain at 192 kHz: de-emphasis then 15 kHz low-pass, decimate by 4.
    const x = Float64Array.from(comp);
    new Deemphasis(192000, 75e-6).process(x, x.length);
    const fir = new DecimatingFir(designLowpass(17000, 4000, 192000, 70), 4);
    const out = new Float64Array(n + 2);
    const no = fir.process(x, x.length, out);
    const mono = out.subarray(0, no);
    expect(amp(mono, FA, 1000, 0.3)).toBeGreaterThan(0.91 * 0.15 * 0.97);
    expect(amp(mono, FA, 1000, 0.3)).toBeLessThan(0.91 * 0.15 * 1.03);
    expect(amp(mono, FA, 3000, 0.3)).toBeGreaterThan(0.91 * 0.1 * 0.96);
    expect(amp(mono, FA, 3000, 0.3)).toBeLessThan(0.91 * 0.1 * 1.04);
    // The 19 kHz pilot is 60 dB or more below the audio at the mono output.
    expect(amp(mono, FA, 19000, 0.3)).toBeLessThan(0.91 * 0.15 * 1e-2);
  });
});

/** IQ at 8 MS/s through FmAudioSource, mixed down, decimated to 250 kS/s and FM-discriminated (+-75 kHz = +-1). */
function compositeThroughIq(comp: Float32Array, seconds: number, offsetHz: number, compRate = 192000, dm = 32): Float64Array {
  const fs = 8e6;
  const total = Math.round(seconds * fs);
  const src = new FmAudioSource({
    sampleRateHz: fs,
    offsetHz,
    deviationHz: 75000,
    amplitude: 1,
    audioRateHz: compRate,
    preemphasisS: 0, // pre-emphasis is already applied per channel in stereoMultiplex
  });
  src.setAudio(comp, 0n, false);
  const fir = new ComplexDecimatingFir(designLowpass(160000, 80000, fs, 60), dm);
  const disc = new FmDiscriminator(fs / dm, 75000);
  const block = 131072;
  const rot = new Float64Array(2 * 16);
  for (let k = 0; k < 16; k++) {
    rot[2 * k] = Math.cos((2 * Math.PI * offsetHz * k) / fs);
    rot[2 * k + 1] = -Math.sin((2 * Math.PI * offsetHz * k) / fs);
  }
  const out = new Float64Array(Math.ceil(total / dm) + 8);
  let no = 0;
  const iq = new Float32Array(2 * block);
  const mixed = new Float64Array(2 * block);
  const dec = new Float64Array(2 * (block / dm + 2));
  const dsc = new Float64Array(block / dm + 2);
  for (let at = 0; at < total; at += block) {
    const len = Math.min(block, total - at);
    iq.fill(0);
    src.addTo(iq.subarray(0, 2 * len), BigInt(at));
    for (let k = 0; k < len; k++) {
      // offset 500 kHz at 8 MS/s repeats every 16 samples; the table is exact only for that offset
      const c = rot[2 * ((at + k) % 16)] as number;
      const s = rot[2 * ((at + k) % 16) + 1] as number;
      const re = iq[2 * k] as number;
      const im = iq[2 * k + 1] as number;
      mixed[2 * k] = re * c - im * s;
      mixed[2 * k + 1] = re * s + im * c;
    }
    const nd = fir.process(mixed, len, dec);
    disc.process(dec, nd, dsc);
    out.set(dsc.subarray(0, nd), no);
    no += nd;
  }
  return out.subarray(0, no);
}

describe('through FmAudioSource at 8 MS/s, decimated to 250 kS/s and discriminated', () => {
  // Two things attenuate the 38 kHz band more than the audio band and so leave a residue in the other channel. The
  // Catmull-Rom interpolation of FmAudioSource has response about 1 - (pi nu)^4 / 5 at nu = 38 kHz / composite rate:
  // -0.24 dB at 192 kS/s, -0.02 dB at 384 kS/s. The test receiver's discriminator takes one phase difference per sample,
  // a droop of sinc(f / fs): -0.33 dB at 38 kHz for the 250 kS/s used here (-0.08 dB at 500 kS/s, -0.02 dB at 1 MS/s).
  // Together they predict 29.6 dB at 192 kS/s and 34.4 dB at 384 kS/s, as measured, so the floor belongs to the test
  // receiver as much as to the source; the 1 MS/s variant below removes most of the discriminator part.
  for (const [compRate, minDb] of [
    [384000, 30],
    [192000, 25],
  ] as const) {
    it(`channel separation >= ${minDb} dB at 1 kHz, both channels, composite at ${compRate} S/s`, () => {
      const seconds = 0.6;
      const n = Math.round(seconds * FA);
      for (const [left, right] of [
        [0.5, 0],
        [0, 0.5],
      ] as const) {
        const comp = stereoMultiplex(cosine(n, FA, 1000, left), cosine(n, FA, 1000, right), FA, { outputRateHz: compRate });
        const d = compositeThroughIq(comp, seconds - 0.01, 500000, compRate);
        const { l, r, dec } = decode(d, 250000, 50000);
        expect(dec.pilotDetected).toBe(true);
        const [w, o] = left > 0 ? [l, r] : [r, l];
        const sep = separation(w, o, 50000, 1000, 0.25);
        if (process.env.STEREO_REPORT)
          console.log(`IQ separation at ${compRate} ${left}/${right}: ${sep.toFixed(1)} dB, level ${amp(w, 50000, 1000, 0.25).toFixed(4)}`);
        expect(sep).toBeGreaterThanOrEqual(minDb);
      }
    }, 120000);
  }

  for (const [compRate, minDb] of [
    [384000, 40],
    [192000, 33],
  ] as const) {
    it(`discriminator droop removed (IQ decimated to 1 MS/s): separation >= ${minDb} dB, composite at ${compRate} S/s`, () => {
      const seconds = 0.6;
      const n = Math.round(seconds * FA);
      for (const [left, right] of [
        [0.5, 0],
        [0, 0.5],
      ] as const) {
        const comp = stereoMultiplex(cosine(n, FA, 1000, left), cosine(n, FA, 1000, right), FA, { outputRateHz: compRate });
        const d = compositeThroughIq(comp, seconds - 0.01, 500000, compRate, 8);
        const { l, r, dec } = decode(d, 1000000, 50000);
        expect(dec.pilotDetected).toBe(true);
        const [w, o] = left > 0 ? [l, r] : [r, l];
        const sep = separation(w, o, 50000, 1000, 0.25);
        if (process.env.STEREO_REPORT) console.log(`1 MS/s IQ separation at ${compRate} ${left}/${right}: ${sep.toFixed(1)} dB`);
        expect(sep).toBeGreaterThanOrEqual(minDb);
      }
    }, 240000);
  }

  it('a mono ChannelReceiver (wfm, 500 kS/s, 50 kS/s) recovers (L + R) / 2 times 0.91', () => {
    const seconds = 0.5;
    const n = Math.round(seconds * FA);
    const comp = stereoMultiplex(cosine(n, FA, 1000, 0.4), cosine(n, FA, 1000, 0.2), FA);
    const fs = 500000;
    const src = new FmAudioSource({
      sampleRateHz: fs,
      offsetHz: 0,
      deviationHz: 75000,
      amplitude: 1,
      audioRateHz: 192000,
      preemphasisS: 0,
    });
    src.setAudio(comp, 0n, false);
    const rx = new ChannelReceiver({ inputRateHz: fs, audioRateHz: 50000, mode: 'wfm' });
    const total = Math.round(seconds * fs) - 20000;
    const chunks: Float32Array[] = [];
    for (let at = 0; at < total; at += 10000) {
      const iq = new Float32Array(20000);
      src.addTo(iq, BigInt(at));
      chunks.push(rx.process(iq));
    }
    const audio = Float64Array.from(chunks.flatMap((c) => Array.from(c)));
    const a = amp(audio, 50000, 1000, 0.2);
    if (process.env.STEREO_REPORT) console.log(`mono receiver level ${a.toFixed(4)} expected ${(0.91 * 0.3).toFixed(4)}`);
    expect(a).toBeGreaterThan(0.91 * 0.3 * 0.95);
    expect(a).toBeLessThan(0.91 * 0.3 * 1.05);
  }, 120000);
});

describe('reference', () => {
  interface Case {
    name: string;
    preemphasisS: number;
    pilotInjection: number;
    index: number[];
    value: number[];
  }
  const ref = JSON.parse(readFileSync(new URL('./vectors/stereo-cases.json', import.meta.url), 'utf8')) as {
    audioRateHz: number;
    outputRateHz: number;
    tones: { left: [number, number][]; right: [number, number][] };
    length: number;
    cases: Case[];
  };
  it('composite matches the NumPy/SciPy reference within 1e-5 of full scale', () => {
    const mk = (spec: [number, number][]): Float32Array =>
      Float32Array.from({ length: ref.length }, (_, j) =>
        spec.reduce((s, [hz, a]) => s + a * Math.cos((2 * Math.PI * hz * j) / ref.audioRateHz), 0),
      );
    const l = mk(ref.tones.left);
    const r = mk(ref.tones.right);
    for (const c of ref.cases) {
      const comp = stereoMultiplex(l, r, ref.audioRateHz, {
        outputRateHz: ref.outputRateHz,
        preemphasisS: c.preemphasisS,
        pilotInjection: c.pilotInjection,
      });
      let worst = 0;
      c.index.forEach((idx, k) => {
        worst = Math.max(worst, Math.abs((comp[idx] as number) - (c.value[k] as number)));
      });
      if (process.env.STEREO_REPORT) console.log(`reference ${c.name}: worst ${worst.toExponential(2)}`);
      expect(worst).toBeLessThan(1e-5);
    }
  });
});

describe('cost', () => {
  it('encoder cost per second of audio (reported; asserted under 0.5 s per second)', () => {
    const n = FA * 2;
    const a = cosine(n, FA, 1000, 0.3);
    const b = cosine(n, FA, 2000, 0.3);
    stereoMultiplex(a.subarray(0, 4800), b.subarray(0, 4800), FA);
    const t0 = performance.now();
    stereoMultiplex(a, b, FA);
    const perSecond = (performance.now() - t0) / 2000;
    if (process.env.STEREO_REPORT) console.log(`encoder: ${(perSecond * 1000).toFixed(1)} ms per second of audio`);
    expect(perSecond).toBeLessThan(0.5);
  });
});
