/**
 * Unit tests, one stage at a time, against closed forms. Every other stage is switched off unless the test says so.
 */
import { describe, expect, it } from 'vitest';
import {
  ClockError,
  dbfsToDbm,
  dbmToDbfs,
  designPassbandFir,
  envelopeLimit,
  firResponse,
  fullScaleDbm,
  type GainCalibration,
  gainStepIndex,
  limiterSaturation,
  noiseKey,
  passbandTargetDb,
  quantise,
  ReceiverFrontend,
  type StageSwitches,
  snapGainDb,
} from '../src/index.js';
import { fmCarrier, makeGauss, normalCdf } from './helpers.js';
import { ANCHOR_DBM, INVENTED, INVENTED_RELATIVE_CALIBRATION, STEPS_DB, stationDbfs } from './invented-profile.js';

const ALL_OFF: StageSwitches = {
  gain: false,
  frequencyError: false,
  drift: false,
  spurs: false,
  frontEndNoise: false,
  adcNoise: false,
  limiter: false,
  passband: false,
  dcOffset: false,
  image: false,
  rails: false,
};
const FS = 2.4e6;

function fe(stages: Partial<StageSwitches>, extra: Partial<ConstructorParameters<typeof ReceiverFrontend>[0]> = {}) {
  return new ReceiverFrontend({
    profile: INVENTED,
    sampleRateHz: FS,
    centreHz: 435e6,
    gainDb: 30,
    seed: 1,
    reference: { kind: 'scale', scale: 1 },
    stages: { ...ALL_OFF, ...stages },
    ...extra,
  });
}

function gaussIq(n: number, sigma: number, seed: number): Float64Array {
  const g = makeGauss(seed);
  const x = new Float64Array(2 * n);
  for (let i = 0; i < 2 * n; i++) x[i] = sigma * g();
  return x;
}

describe('gain steps and levels', () => {
  it('snaps to the nearest step, ties to the lower one, and rejects non-finite requests', () => {
    expect(snapGainDb(INVENTED, 30.4)).toBe(30);
    expect(snapGainDb(INVENTED, 31.4)).toBe(30);
    expect(snapGainDb(INVENTED, 31.6)).toBe(33);
    expect(snapGainDb(INVENTED, 0.5)).toBe(0); // exact midpoint of 0 and 1 goes to the lower step
    expect(snapGainDb(INVENTED, 100)).toBe(45);
    expect(snapGainDb(INVENTED, -5)).toBe(0);
    expect(() => gainStepIndex(INVENTED, Number.NaN)).toThrow(RangeError);
  });

  it('changes the output level by exactly the nominal step difference', () => {
    const x = fmCarrier(4096, FS, 100e3, 1e-3, 5e3);
    const p = (gainDb: number) => {
      const f = fe({ gain: true }, { gainDb });
      const y = f.processFloat(x);
      let s = 0;
      for (const v of y) s += v * v;
      return 10 * Math.log10(s);
    };
    const p0 = p(0);
    for (const g of STEPS_DB) expect(p(g) - p0).toBeCloseTo(g, 9);
  });

  it('maps dBm to dBFS through the nominal full scale and back', () => {
    expect(fullScaleDbm(INVENTED, 45, 435e6)).toEqual({ dbm: ANCHOR_DBM - 45, source: 'nominal', anchor: 'assumed' });
    const d = dbmToDbfs(INVENTED, -100, 30, 435e6);
    expect(d.dbfs).toBeCloseTo(-100 - (ANCHOR_DBM - 30), 12);
    expect(dbfsToDbm(INVENTED, d.dbfs, 30, 435e6).dbm).toBeCloseTo(-100, 12);
  });

  it('uses calibration points for the snapped step and labels them', () => {
    const c = INVENTED_RELATIVE_CALIBRATION;
    const fs30 = fullScaleDbm(INVENTED, 30, 100e6, c);
    expect(fs30).toEqual({ dbm: ANCHOR_DBM - 30, source: 'calibrated', anchor: 'assumed' });
    // 1 dB is calibrated; a relative calibration leaves the absolute level on the assumed anchor, and says so.
    const fs1 = fullScaleDbm(INVENTED, 1, 100e6, c);
    expect(fs1).toEqual({ dbm: ANCHOR_DBM - 30 + (stationDbfs(30) - stationDbfs(1)), source: 'calibrated', anchor: 'assumed' });
    // 0 dB has no point: it is held to the 1 dB step plus the nominal 1 dB difference, not left at the nominal value.
    const fs0 = fullScaleDbm(INVENTED, 0, 100e6, c);
    expect(fs0.dbm).toBeCloseTo(fs1.dbm + 1, 12);
    expect(fs0.heldFromGainDb).toBe(1);
    // Above the last calibrated step the hold keeps the nominal offset from 30 dB.
    expect(fullScaleDbm(INVENTED, 45, 100e6, c).dbm).toBeCloseTo(ANCHOR_DBM - 45, 12);
    const f = fe({ gain: true }, { gainDb: 30, reference: { kind: 'dbm', fullScaleDbm: 0 }, calibration: c });
    expect(f.fullScale().source).toBe('calibrated');
    expect(f.dbfsOf(-80)).toBeCloseTo(-80 - fs30.dbm, 12);
  });

  it('keeps the full-scale level and the output monotonic across all steps, with and without the calibration', () => {
    const cal = INVENTED_RELATIVE_CALIBRATION;
    for (const calibration of [undefined, cal]) {
      for (const centre of [100e6, 435e6]) {
        let prev = Number.POSITIVE_INFINITY;
        for (const g of STEPS_DB) {
          const dbm = fullScaleDbm(INVENTED, g, centre, calibration).dbm;
          expect(dbm, `step ${g} dB, calibration ${calibration === undefined ? 'off' : 'on'}`).toBeLessThan(prev);
          prev = dbm;
        }
      }
      // The output level of a fixed 'scale'-referenced input rises with every step as well (checked through process).
      let prevDb = Number.NEGATIVE_INFINITY;
      for (const g of STEPS_DB) {
        const y = fe({ gain: true }, { gainDb: g, ...(calibration ? { calibration } : {}) }).processFloat(new Float64Array([1e-3, 0]));
        const db = 20 * Math.log10(y[0] as number);
        expect(db, `output at step ${g} dB`).toBeGreaterThan(prevDb);
        prevDb = db;
      }
    }
  });

  it('does not move uncalibrated steps against calibrated ones when a calibration is switched on (0 dB step)', () => {
    const y0 = (calibration?: GainCalibration) =>
      fe({ gain: true }, { gainDb: 0, ...(calibration ? { calibration } : {}) }).processFloat(new Float64Array([1, 0]));
    const y1 = (calibration?: GainCalibration) =>
      fe({ gain: true }, { gainDb: 1, ...(calibration ? { calibration } : {}) }).processFloat(new Float64Array([1, 0]));
    // 1 dB is 1 dB above 0 dB without the calibration, and still 1 dB with it.
    const nominal = 20 * Math.log10((y1()[0] as number) / (y0()[0] as number));
    expect(nominal).toBeCloseTo(1, 9);
    const c = INVENTED_RELATIVE_CALIBRATION;
    expect(20 * Math.log10((y1(c)[0] as number) / (y0(c)[0] as number))).toBeCloseTo(1, 9);
  });

  it('applies a dBm reference: an input of amplitude 1 at fullScaleDbm lands at fullScaleDbm - FS(g) dBFS', () => {
    const f = fe({ gain: true }, { gainDb: 21, reference: { kind: 'dbm', fullScaleDbm: -70 } });
    const y = f.processFloat(new Float64Array([1, 0]));
    expect(20 * Math.log10(y[0] as number)).toBeCloseTo(-70 - (ANCHOR_DBM - 21), 9);
  });
});

describe('8-bit quantiser', () => {
  it('quantisation error of a dense signal has variance 1/12 LSB^2 and zero mean', () => {
    const n = 200_000;
    const x = gaussIq(n, 0.15, 7);
    const b = fe({}).process(x);
    let s = 0;
    let s2 = 0;
    for (let i = 0; i < b.length; i++) {
      const e = (b[i] as number) - 127.5 - (x[i] as number) * 127.5;
      s += e;
      s2 += e * e;
    }
    const mean = s / b.length;
    const v = s2 / b.length - mean * mean;
    // Standard error of the variance estimate: sqrt(var(e^2)/N) = sqrt(1/180 / 4e5) = 1.2e-4; tolerance 5e-4.
    expect(Math.abs(v - 1 / 12)).toBeLessThan(5e-4);
    expect(Math.abs(mean)).toBeLessThan(3e-3);
  });

  it('rail fraction for Gaussian input equals 2 (1 - Phi(127/127.5 / sigma))', () => {
    const n = 250_000;
    for (const sigma of [0.3, 0.4, 0.6]) {
      const b = fe({}).process(gaussIq(n, sigma, 11));
      let r = 0;
      for (const v of b) if (v === 0 || v === 255) r++;
      const expected = 2 * (1 - normalCdf(127 / 127.5 / sigma));
      // Binomial standard error sqrt(p/N) relative; 5 sigma plus 1 % for the generator.
      const tol = 5 * Math.sqrt(expected / b.length) + 0.01 * expected;
      expect(Math.abs(r / b.length - expected)).toBeLessThan(tol);
    }
  });

  it('maps exact levels to bytes and clamps at the rails', () => {
    expect(quantise(-200)).toBe(0);
    expect(quantise(-127)).toBe(1);
    expect(quantise(-127.0001)).toBe(0);
    expect(quantise(0)).toBe(128);
    expect(quantise(-0.0001)).toBe(127);
    expect(quantise(127)).toBe(255);
    expect(quantise(126.9999)).toBe(254);
  });
});

describe('ADC-input noise and DC offset', () => {
  it('gives the rms and mean of Gaussian noise plus DC through the floor quantiser, with no input', () => {
    const n = 400_000;
    const f = fe({ adcNoise: true, dcOffset: true, passband: true });
    const b = f.process(new Float64Array(2 * n));
    for (const br of [0, 1]) {
      let s = 0;
      let s2 = 0;
      for (let j = br; j < b.length; j += 2) {
        const v = (b[j] as number) - 127.5;
        s += v;
        s2 += v * v;
      }
      const mean = s / n;
      const rms = Math.sqrt(s2 / n - mean * mean);
      // byte - 127.5 = floor(x + dc) + 0.5 with x Gaussian: exact sum over the quantiser cells.
      const sigma = INVENTED.adcInputNoiseLsbRms;
      const dc = INVENTED.dcOffsetLsb.i;
      let m1 = 0;
      let m2 = 0;
      for (let k = -6; k <= 6; k++) {
        const prob = normalCdf((k + 1 - dc) / sigma) - normalCdf((k - dc) / sigma);
        m1 += prob * (k + 0.5);
        m2 += prob * (k + 0.5) ** 2;
      }
      // Tolerances cover N = 4e5 samples.
      expect(Math.abs(rms - Math.sqrt(m2 - m1 * m1))).toBeLessThan(0.01);
      expect(Math.abs(mean - m1)).toBeLessThan(0.009);
    }
  });
});

describe('frequency error', () => {
  it('shifts the scene by offset ppm times the centre frequency', () => {
    const n = 48_000;
    const x = new Float64Array(2 * n);
    for (let j = 0; j < n; j++) x[2 * j] = 0.5;
    const f = fe({ frequencyError: true }, { frequencyErrorPpm: 1.3 });
    const y = f.processFloat(x);
    let re = 0;
    let im = 0;
    for (let j = 1; j < n; j++) {
      const ar = y[2 * j] as number;
      const ai = y[2 * j + 1] as number;
      const br = y[2 * j - 2] as number;
      const bi = y[2 * j - 1] as number;
      re += ar * br + ai * bi;
      im += ai * br - ar * bi;
    }
    const hz = (Math.atan2(im, re) * FS) / (2 * Math.PI);
    expect(hz).toBeCloseTo(1.3e-6 * 435e6, 6);
    expect(f.frequencyErrorPpm()).toBe(1.3);
  });

  it('keeps the drift within offset +- sum of amplitudes and the integral consistent with the rate', () => {
    const c = new ClockError(INVENTED.clock, noiseKey(5, 1));
    const bound = INVENTED.clock.drift.reduce((a, d) => a + Math.abs(d.amplitudePpm), 0);
    for (let t = 0; t < 7200; t += 13.7) {
      const e = c.errorPpm(t);
      expect(Math.abs(e - INVENTED.clock.offsetPpm)).toBeLessThanOrEqual(bound + 1e-12);
      const h = 1e-3;
      const d = (c.integralPpmS(t + h) - c.integralPpmS(t - h)) / (2 * h);
      expect(d).toBeCloseTo(e, 6);
    }
  });

  it('follows the drifting error over time (chunked phase stays exact)', () => {
    const fsLow = 250e3;
    const n = 250_000 * 4; // 4 s
    const f = new ReceiverFrontend({
      profile: INVENTED,
      sampleRateHz: fsLow,
      centreHz: 1.5e9,
      seed: 3,
      reference: { kind: 'scale', scale: 1 },
      stages: { ...ALL_OFF, frequencyError: true, drift: true },
    });
    const x = new Float64Array(2 * n);
    for (let j = 0; j < n; j++) x[2 * j] = 0.5;
    const y = f.processFloat(x);
    const clock = new ClockError(INVENTED.clock, noiseKey(3, 1));
    for (const j of [0, 4095, 4096, 100_000, 999_999]) {
      const p = 2 * Math.PI * clock.phaseCycles(j, 1.5e9, fsLow);
      const got = Math.atan2(y[2 * j + 1] as number, y[2 * j] as number);
      let d = got - p;
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      // Exact at chunk starts; inside a chunk the phase is linear, so the error is at most phi''max T^2 / 8 with
      // phi''max = 2 pi fc max|de/dt| and T the chunk length (about 1.5e-3 rad here).
      const rate = INVENTED.clock.drift.reduce((a, k) => a + (2 * Math.PI * k.amplitudePpm * 1e-6) / k.periodS, 0);
      const bound = (2 * Math.PI * 1.5e9 * rate * (4096 / fsLow) ** 2) / 8;
      expect(Math.abs(d)).toBeLessThan(j % 4096 === 0 ? 1e-6 : bound);
    }
  });
});

describe('envelope limiter (ADC clip of the real low-IF signal)', () => {
  it('matches the first harmonic of a hard-clipped cosine, computed numerically', () => {
    const c = INVENTED.adcClipLevel;
    for (const r of [0.5, 0.9, c, 1.2, 2, 5, 50]) {
      const m = 20_000;
      let s = 0;
      for (let k = 0; k < m; k++) {
        const th = ((k + 0.5) * 2 * Math.PI) / m;
        const v = Math.max(-c, Math.min(c, r * Math.cos(th)));
        s += v * Math.cos(th);
      }
      const a1 = (2 * s) / m;
      expect(envelopeLimit(r, c)).toBeCloseTo(a1, 6);
    }
    expect(limiterSaturation(c)).toBeCloseTo((4 * c) / Math.PI, 12);
  });

  it('leaves envelopes below the clip level untouched', () => {
    const f = fe({ limiter: true });
    const x = fmCarrier(1000, FS, 1e5, 0.8, 5e3);
    const y = f.processFloat(x);
    for (let i = 0; i < x.length; i++) expect(y[i]).toBe(x[i]);
    expect(f.stats.limitedSamples).toBe(0);
  });
});

describe('passband FIR', () => {
  it('follows the table roll-off within 0.3 dB at the table points, 0.25 to 0.98 of Nyquist', () => {
    for (const rate of [1e6, 2e6, 2.5e6]) {
      const taps = designPassbandFir(INVENTED.passband, rate);
      for (const frac of [0.1, 0.25, 0.5, 0.75, 0.9, 0.98]) {
        const got = 20 * Math.log10(Math.abs(firResponse(taps, frac / 2)));
        expect(Math.abs(got - passbandTargetDb(INVENTED.passband, rate, frac)), `${rate} ${frac}`).toBeLessThan(0.3);
      }
    }
  });

  it('reaches the 1.0 table point (linear extrapolation) within 0.4 dB', () => {
    for (const rate of [1e6, 2e6, 2.5e6]) {
      const taps = designPassbandFir(INVENTED.passband, rate);
      const got = 20 * Math.log10(Math.abs(firResponse(taps, 0.5)));
      expect(Math.abs(got - passbandTargetDb(INVENTED.passband, rate, 1))).toBeLessThan(0.4);
    }
  });

  it('holds the roll-off of the highest table rate above it', () => {
    for (const rate of [2.8e6, 3e6]) {
      for (const frac of [0.5, 0.9, 0.98]) {
        expect(passbandTargetDb(INVENTED.passband, rate, frac)).toBe(passbandTargetDb(INVENTED.passband, 2.5e6, frac));
      }
    }
  });
});

describe('internal spur', () => {
  it('puts the offset line at its level near the observed centre, scaled with gain', () => {
    const n = 2 ** 16;
    const level = (gainDb: number, centreHz: number) => {
      const f = fe({ gain: true, spurs: true }, { gainDb, centreHz });
      const y = f.processFloat(new Float64Array(2 * n));
      let re = 0;
      let im = 0;
      for (let j = 0; j < n; j++) {
        const ph = (-2 * Math.PI * 150e3 * j) / FS;
        re += (y[2 * j] as number) * Math.cos(ph) - (y[2 * j + 1] as number) * Math.sin(ph);
        im += (y[2 * j] as number) * Math.sin(ph) + (y[2 * j + 1] as number) * Math.cos(ph);
      }
      return 10 * Math.log10((re * re + im * im) / (n * n) + 1e-300);
    };
    expect(level(45, 60e6)).toBeCloseTo(-40, 6);
    expect(level(24, 60.2e6)).toBeCloseTo(-40 - 21, 6);
    expect(level(45, 62e6)).toBeLessThan(-200);
  });
});

describe('IQ image', () => {
  it('adds a mirror at the set rejection when enabled', () => {
    const profile = { ...INVENTED, imageRejectionDb: 25, imagePhaseRad: 0.3 };
    const f = new ReceiverFrontend({
      profile,
      sampleRateHz: FS,
      centreHz: 435e6,
      seed: 1,
      reference: { kind: 'scale', scale: 1 },
      stages: { ...ALL_OFF, image: true },
    });
    const n = 2400;
    const x = fmCarrier(n, FS, 100e3, 0.5, 0);
    const y = f.processFloat(x);
    let re = 0;
    let im = 0;
    for (let j = 0; j < n; j++) {
      const ph = (2 * Math.PI * 100e3 * j) / FS; // image at -100 kHz
      re += (y[2 * j] as number) * Math.cos(ph) - (y[2 * j + 1] as number) * Math.sin(ph);
      im += (y[2 * j] as number) * Math.sin(ph) + (y[2 * j + 1] as number) * Math.cos(ph);
    }
    const img = 20 * Math.log10(Math.hypot(re, im) / n / 0.5);
    expect(img).toBeCloseTo(-25, 6);
  });

  it('is off when the rejection is infinite', () => {
    expect(INVENTED.imageRejectionDb).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('direct sampling (Q branch)', () => {
  it('folds the scene above adcClock/2 into the span spectrally inverted', () => {
    const f = new ReceiverFrontend({
      profile: INVENTED,
      sampleRateHz: FS,
      centreHz: 7.2e6,
      mode: 'direct-q',
      seed: 1,
      reference: { kind: 'scale', scale: 1 },
      stages: { ...ALL_OFF, gain: true },
    });
    expect(f.fullScale()).toEqual({ dbm: INVENTED.directFullScaleDbm, source: 'assumed', anchor: 'assumed' });
    expect(f.gainDb).toBe(0);
    const n = 2400;
    const folded = fmCarrier(n, FS, 50e3, 0.25, 0);
    const y = f.processFloat(new Float64Array(2 * n), folded);
    // conj of a +50 kHz tone is a -50 kHz tone
    for (let j = 0; j < n; j += 97) {
      expect(y[2 * j]).toBeCloseTo(folded[2 * j] as number, 12);
      expect(y[2 * j + 1]).toBeCloseTo(-(folded[2 * j + 1] as number), 12);
    }
  });

  it('applies the clock error to a direct tone as +e*fc and to a folded tone as -e*(adcClock - fc)', () => {
    // From first principles (see ReceiverFrontend.run_): with apparent error e, a direct tone moves by +e*fc about the
    // centre; a component reaching the span by folding about adcClock/2 is the alias of a signal near adcClock - fc, and
    // moves by -e*(adcClock - fc) (the sample clock scales the alias, the fold reverses it).
    const e = 1.0; // ppm, fixed; drift off
    const fc = 7.2e6;
    const adcClock = INVENTED.adcClockHz;
    const n = 1 << 17;
    const tone = (hz: number) => {
      const x = new Float64Array(2 * n);
      for (let j = 0; j < n; j++) {
        const ph = (2 * Math.PI * hz * j) / FS;
        x[2 * j] = Math.cos(ph);
        x[2 * j + 1] = Math.sin(ph);
      }
      return x;
    };
    // Mean frequency from the phase advance of the lag-one product (Hz).
    const freq = (y: Float64Array) => {
      let re = 0;
      let im = 0;
      for (let j = 1; j < n; j++) {
        const ar = y[2 * j] as number;
        const ai = y[2 * j + 1] as number;
        const br = y[2 * j - 2] as number;
        const bi = y[2 * j - 1] as number;
        re += ar * br + ai * bi;
        im += ai * br - ar * bi;
      }
      return (Math.atan2(im, re) * FS) / (2 * Math.PI);
    };
    const make = () =>
      new ReceiverFrontend({
        profile: INVENTED,
        sampleRateHz: FS,
        centreHz: fc,
        mode: 'direct-q',
        seed: 1,
        reference: { kind: 'scale', scale: 1 },
        frequencyErrorPpm: e,
        stages: { ...ALL_OFF, frequencyError: true },
      });
    const o = 50e3;
    const direct = freq(make().processFloat(tone(o)));
    expect(direct).toBeCloseTo(o + e * 1e-6 * fc, 2);
    const foldedOut = freq(make().processFloat(new Float64Array(2 * n), tone(o)));
    // The conjugate of a +o tone is -o; the shift is -e*(adcClock - fc) = -32.8 Hz here (not +7.2 Hz).
    expect(foldedOut).toBeCloseTo(-o - e * 1e-6 * (adcClock - fc), 2);
    // Same result when the folded scene comes in blocks of another length, and in a block with no folded input between.
    const f = make();
    const t = tone(o);
    const parts = [
      f.processFloat(new Float64Array(2 * 5000), t.subarray(0, 2 * 5000)),
      f.processFloat(new Float64Array(2 * (n - 5000)), t.subarray(2 * 5000)),
    ];
    const joined = new Float64Array(2 * n);
    joined.set(parts[0] as Float64Array, 0);
    joined.set(parts[1] as Float64Array, 2 * 5000);
    expect(freq(joined)).toBeCloseTo(foldedOut, 6);
  });

  it('rejects tuner-only settings and folded input in tuner mode', () => {
    expect(
      () =>
        new ReceiverFrontend({
          profile: INVENTED,
          sampleRateHz: FS,
          centreHz: 40e6,
          mode: 'direct-q',
          seed: 1,
          reference: { kind: 'scale', scale: 1 },
        }),
    ).toThrow(RangeError);
    expect(() => fe({}).process(new Float64Array(4), new Float64Array(4))).toThrow(RangeError);
  });
});

describe('streaming determinism', () => {
  const full = (seed: number) =>
    new ReceiverFrontend({
      profile: INVENTED,
      sampleRateHz: FS,
      centreHz: 60.1e6,
      gainDb: 40,
      seed,
      reference: { kind: 'dbm', fullScaleDbm: -60 },
    });
  const n = 30_000;
  const x = fmCarrier(n, FS, 200e3, 0.7, 75e3);

  it('gives the same bytes whatever the block sizes', () => {
    const one = full(42).process(x);
    const f = full(42);
    const parts: Uint8Array[] = [];
    let i = 0;
    for (const len of [1, 7, 4089, 4096, 5000, 1]) {
      parts.push(f.process(x.subarray(2 * i, 2 * (i + len))));
      i += len;
    }
    parts.push(f.process(x.subarray(2 * i)));
    const joined = new Uint8Array(one.length);
    let o = 0;
    for (const p of parts) {
      joined.set(p, o);
      o += p.length;
    }
    expect(Buffer.from(joined).equals(Buffer.from(one))).toBe(true);
  });

  it('repeats for the same seed and differs for another', () => {
    const a = full(9).process(x);
    const b = full(9).process(x);
    const c = full(10).process(x);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(Buffer.from(a).equals(Buffer.from(c))).toBe(false);
  });
});

describe('input validation', () => {
  it('rejects bad settings', () => {
    const base = {
      profile: INVENTED,
      sampleRateHz: FS,
      centreHz: 435e6,
      seed: 1,
      reference: { kind: 'scale', scale: 1 } as const,
    };
    expect(() => new ReceiverFrontend({ ...base, sampleRateHz: 4e6 })).toThrow(RangeError);
    expect(() => new ReceiverFrontend({ ...base, centreHz: 10e6 })).toThrow(RangeError);
    expect(() => new ReceiverFrontend({ ...base, seed: 1.5 })).toThrow(RangeError);
    expect(() => new ReceiverFrontend({ ...base, reference: { kind: 'scale', scale: -1 } })).toThrow(RangeError);
    expect(() => new ReceiverFrontend({ ...base, passbandTaps: 64 })).toThrow(RangeError);
    expect(() => new ReceiverFrontend(base).process(new Float64Array(3))).toThrow(RangeError);
  });
});
