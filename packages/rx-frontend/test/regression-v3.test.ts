/**
 * Regression against the 2026-12-17 characterisation of one RTL-SDR Blog V3 (measured on one unit, antenna
 * connected, uncalibrated; numbers only, see the profile's provenance notes). Synthetic input only: no recording is
 * read here. The full chain runs with every stage on, output decoded as (byte - 127.5) / 127.5, spectra with the
 * measurement's method (Hann, 4096 points, averaged periodogram, dBFS/Hz).
 *
 * Tolerances and why:
 *  - Floor per step, +-1.0 dB: the model is built from the same floor table, so the residual is the passband ripple in
 *    the +450..+650 kHz window (the FIR is normalised at +-0.05 cycles/sample, the window sits about 0.2 dB lower), the
 *    8-bit floor quantiser (which adds about 0.3 dB at the lowest steps where the noise is below 1 LSB) and the
 *    estimator (256 averaged spectra x 341 bins: < 0.05 dB). 1 dB matches the passband measurement's own +-0.3 dB noise
 *    plus 0.7 dB for the 0.0 dB step being assumed and for the steps below the 1 dB resolution being extrapolated.
 *  - rms per branch at 0.9 and 49.6 dB, +-10 %: measured 0.49 and 18.0 LSB on 10 s captures; the 49.6 dB capture holds
 *    whatever the antenna picked up at 435 MHz besides noise, not separated.
 *  - Clipping onset: first step whose byte rail fraction exceeds 0.1 % must be 32.8 dB +- one step (29.7 to 33.8 dB).
 *    The scene is fitted to one station at one step (29.7 dB) with nominal step sizes, while the measured station
 *    rose 0.7 to 3.8 dB more than nominal per step, so a one-step tolerance is the resolution the data supports.
 *  - Saturation at 49.6 dB: byte rail fraction within 10 % to 45 % (measured 27.8 %, model 26.9 %); the clip level was
 *    fitted on this scene, and the rail fraction depends on the unknown spectrum of the real other content.
 *  - Passband edges, +-1.0 dB at 50, 75 and 90 % of Nyquist for 1.024, 2.048 and 2.4 MS/s: the FIR is fitted within
 *    0.3 dB (unit test); the measured edges carry +-0.3 dB noise; estimator noise on noise-only input.
 */
import { describe, expect, it } from 'vitest';
import { fullScaleDbm, RTLSDR_BLOG_V3, RTLSDR_V3_FLOOR_435MHZ_DBFS_HZ, RTLSDR_V3_GAIN_STEPS_DB, RtlSdrFrontend } from '../src/index.js';
import { bandMeanDb, bandMedianDb, decodeCu8, fmCarrier, makeGauss, psd } from './helpers.js';

const FS = 2.4e6;
const NFFT = 4096;

function receiver(gainDb: number, centreHz: number, sampleRateHz = FS, seed = 1) {
  return new RtlSdrFrontend({
    profile: RTLSDR_BLOG_V3,
    sampleRateHz,
    centreHz,
    gainDb,
    seed,
    reference: { kind: 'dbm', fullScaleDbm: 0 },
  });
}

function rmsLsb(b: Uint8Array, branch: 0 | 1): number {
  let s = 0;
  let s2 = 0;
  const n = b.length / 2;
  for (let j = branch; j < b.length; j += 2) {
    s += b[j] as number;
    s2 += (b[j] as number) ** 2;
  }
  const m = s / n;
  return Math.sqrt(s2 / n - m * m);
}

describe('RTL-SDR Blog V3 regression (synthetic input)', () => {
  it('reproduces the 435 MHz floor against gain within 1 dB at every step', () => {
    const n = NFFT * 256;
    const zero = new Float64Array(2 * n);
    RTLSDR_V3_GAIN_STEPS_DB.forEach((g, i) => {
      const y = decodeCu8(receiver(g, 435e6).process(zero));
      const got = bandMeanDb(psd(y, NFFT, FS), FS, 450e3, 650e3);
      const want = RTLSDR_V3_FLOOR_435MHZ_DBFS_HZ[i] as number;
      expect(Math.abs(got - want), `gain ${g}: ${got.toFixed(2)} dBFS/Hz vs ${want}`).toBeLessThan(1.0);
    });
  });

  it('reproduces the rms per branch at 0.9 and 49.6 dB within 10 %', () => {
    const n = 1_200_000;
    const zero = new Float64Array(2 * n);
    for (const [g, want] of [
      [0.9, 0.49],
      [49.6, 18.0],
    ] as const) {
      const b = receiver(g, 435e6).process(zero);
      for (const br of [0, 1] as const) expect(Math.abs(rmsLsb(b, br) / want - 1)).toBeLessThan(0.1);
    }
  });

  // Scene for the clipping test, fitted at 29.7 dB (nominal full scale -70.3 dBm): the 89.7 MHz station at -5.4 dBFS,
  // +250 kHz, 75 kHz deviation, plus other content as white Gaussian noise totalling -12.9 dBFS.
  const fs297 = fullScaleDbm(RTLSDR_BLOG_V3, 29.7, 89.45e6).dbm;
  function fmScene(n: number): Float64Array {
    const amp = Math.sqrt(10 ** ((fs297 - 5.4) / 10)); // amplitude in units of 0 dBm full scale
    const x = fmCarrier(n, FS, 250e3, amp, 75e3);
    const sigma = Math.sqrt(10 ** ((fs297 - 12.9) / 10) / 2);
    const g = makeGauss(2024);
    for (let i = 0; i < x.length; i++) x[i] = (x[i] as number) + sigma * g();
    return x;
  }

  it('starts clipping (byte rail fraction > 0.1 %) at 32.8 dB +- one step and saturates at 49.6 dB', () => {
    const n = 600_000;
    const x = fmScene(n);
    const frac = new Map<number, number>();
    for (const g of RTLSDR_V3_GAIN_STEPS_DB.filter((v) => v >= 20.7)) {
      const b = receiver(g, 89.45e6).process(x);
      let r = 0;
      for (const v of b) if (v === 0 || v === 255) r++;
      frac.set(g, r / b.length);
    }
    const first = [...frac.entries()].find(([, f]) => f > 1e-3)?.[0];
    const table = [...frac.entries()].map(([g, f]) => `${g}:${(100 * f).toFixed(3)}%`).join(' ');
    expect(first, table).toBeGreaterThanOrEqual(29.7);
    expect(first, table).toBeLessThanOrEqual(33.8);
    const top = frac.get(49.6) as number;
    expect(top, table).toBeGreaterThan(0.1);
    expect(top, table).toBeLessThan(0.45);
  });

  it('reproduces the median envelope of the station scene at 29.7 dB (measured 0.566) within 10 %', () => {
    const n = 240_000;
    const y = decodeCu8(receiver(29.7, 89.45e6).process(fmScene(n)));
    const env = new Float64Array(n);
    for (let j = 0; j < n; j++) env[j] = Math.hypot(y[2 * j] as number, y[2 * j + 1] as number);
    env.sort();
    expect(Math.abs((env[n >> 1] as number) / 0.566 - 1)).toBeLessThan(0.1);
  });

  it('reproduces the passband edges at three sample rates within 1 dB', () => {
    const table = new Map(RTLSDR_BLOG_V3.passband.map((t) => [t.sampleRateHz, t]));
    for (const rate of [1.024e6, 2.048e6, 2.4e6]) {
      const n = NFFT * 256;
      const y = decodeCu8(receiver(49.6, 1420e6, rate).process(new Float64Array(2 * n)));
      const p = psd(y, NFFT, rate);
      const ny = rate / 2;
      // Reference: mean over +-10 % of Nyquist with the DC region (+-2 %) excluded, as in the measurement.
      const refLin = (10 ** (bandMeanDb(p, rate, -0.1 * ny, -0.02 * ny) / 10) + 10 ** (bandMeanDb(p, rate, 0.02 * ny, 0.1 * ny) / 10)) / 2;
      const ref = 10 * Math.log10(refLin);
      const t = table.get(rate);
      if (t === undefined) throw new Error('missing passband table');
      for (const frac of [0.5, 0.75, 0.9]) {
        const want = t.responseDb[t.fractionOfNyquist.indexOf(frac)] as number;
        for (const sign of [-1, 1]) {
          const c = sign * frac * ny;
          const got = bandMedianDb(p, rate, c - 0.01 * ny, c + 0.01 * ny) - ref;
          expect(Math.abs(got - want), `${rate} ${sign * frac}: ${got.toFixed(2)} vs ${want}`).toBeLessThan(1.0);
        }
      }
    }
  });
});
