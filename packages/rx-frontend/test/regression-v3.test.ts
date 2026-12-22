/**
 * Regression against the 2026-12-17 characterisation of one RTL-SDR Blog V3 (measured on one unit, antenna
 * connected, uncalibrated; numbers only, see the profile's provenance notes). Synthetic input only: no recording is
 * read here. The full chain runs with every stage on, output decoded as (byte - 127.5) / 127.5, spectra with the
 * measurement's method (Hann, 4096 points, averaged periodogram, dBFS/Hz).
 *
 * Tolerances and why:
 *  - Floor per step: the model is built from the same floor table (raised by the passband response in the +450..+650 kHz
 *    window, -0.265 dB, so that the window reads the table), so the residual is the 8-bit quantiser (+0.1 dB at the
 *    lowest steps) and an unexplained -0.5 dB at 8.7 to 19.7 dB; from 28 dB up it is within 0.02 dB. Tolerances: 0.1 dB
 *    from 28 dB up (a dropped FIR noise-gain correction or window term shows as 0.3 to 0.8 dB), 0.6 dB below; the
 *    estimator adds < 0.05 dB. This is a check of the model's bookkeeping against the table it is built from, not
 *    independent evidence of the device.
 *  - rms per branch at 0.9 and 49.6 dB, +-10 %: measured 0.49 and 18.0 LSB on 10 s captures; the 49.6 dB capture holds
 *    whatever the antenna picked up at 435 MHz besides noise, not separated.
 *  - Clipping onset: first step whose byte rail fraction exceeds 0.1 % must be 32.8 dB +- one step (29.7 to 33.8 dB).
 *    The scene is fitted to one station at one step (29.7 dB) with nominal step sizes, while the measured station
 *    rose 0.7 to 3.8 dB more than nominal per step, so a one-step tolerance is the resolution the data supports.
 *  - Clip fit pinned: median envelope at 32.8, 36.4 and 49.6 dB within 4 % of the medians re-derived from the recordings
 *    (0.760, 0.967, 1.042; model 0.772, 0.983, 1.059, +1.6 to +1.7 %), and at 29.7 dB within 10 % of 0.568 (model 0.542,
 *    -4.6 %). These check the FIT of one parameter (c = 0.9) to one station on one unit, not the device: a refit or
 *    limiter change that moves a median by 4 % or more fails here.
 *  - Saturation at 49.6 dB: byte rail fraction within 10 % to 45 % (measured 27.8 %, model 26.7 %); the clip level was
 *    fitted on this scene, and the rail fraction depends on the unknown spectrum of the real other content.
 *  - Passband edges, +-1.0 dB at 50, 75 and 90 % of Nyquist for 1.024, 2.048 and 2.4 MS/s: the FIR is fitted within
 *    0.3 dB (unit test); the measured edges carry +-0.3 dB noise; estimator noise on noise-only input.
 */
import { describe, expect, it } from 'vitest';
import {
  fullScaleDbm,
  RTLSDR_BLOG_V3_ANTENNA_2026_12_17,
  RTLSDR_V3_FLOOR_435MHZ_DBFS_HZ,
  RTLSDR_V3_GAIN_STEPS_DB,
  RtlSdrFrontend,
} from '../src/index.js';
import { bandMeanDb, bandMedianDb, decodeCu8, fmCarrier, makeGauss, psd } from './helpers.js';

const FS = 2.4e6;
const NFFT = 4096;

function receiver(gainDb: number, centreHz: number, sampleRateHz = FS, seed = 1) {
  return new RtlSdrFrontend({
    profile: RTLSDR_BLOG_V3_ANTENNA_2026_12_17,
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
  it('reproduces the 435 MHz floor against gain (0.1 dB from 28 dB up, 0.6 dB below) at every step', () => {
    const n = NFFT * 256;
    const zero = new Float64Array(2 * n);
    RTLSDR_V3_GAIN_STEPS_DB.forEach((g, i) => {
      const y = decodeCu8(receiver(g, 435e6).process(zero));
      const got = bandMeanDb(psd(y, NFFT, FS), FS, 450e3, 650e3);
      const want = RTLSDR_V3_FLOOR_435MHZ_DBFS_HZ[i] as number;
      // Residual by construction (probe 2026-12-17): +0.07 to +0.15 dB up to 3.7 dB (8-bit quantiser adds to a floor
      // under 1 LSB), -0.1 to -0.5 dB between 7.7 and 19.7 dB (suspected: the quantiser and the flat-floor term
      // interact where the noise is 1 to 3 LSB; not isolated), and within 0.02 dB from 28.0 dB up, where the FIR
      // noise-gain bookkeeping alone decides. Dropping that correction or the window-response term moves the high
      // steps by 0.3 to 0.8 dB, so the high steps are held to 0.1 dB and the rest to 0.6 dB.
      const tol = g >= 28 ? 0.1 : 0.6;
      expect(Math.abs(got - want), `gain ${g}: ${got.toFixed(2)} dBFS/Hz vs ${want}`).toBeLessThan(tol);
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

  // Scene for the clipping test, fitted at 29.7 dB (nominal full scale -70.3 dBm): the 89.7 MHz station at -5.4 dBFS
  // (stage 0 report), +250 kHz, 75 kHz deviation, plus other content as ASSUMED-white Gaussian noise of -12.7 dBFS:
  // the total power of the 29.7 dB capture, -4.66 dBFS, re-derived from the recording on 2026-12-17 (the report does not
  // hold it), minus the station. Earlier value -12.9 dBFS; the change moves no model number by more than 0.03.
  const fs297 = fullScaleDbm(RTLSDR_BLOG_V3_ANTENNA_2026_12_17, 29.7, 89.45e6).dbm;
  function fmScene(n: number): Float64Array {
    const amp = Math.sqrt(10 ** ((fs297 - 5.4) / 10)); // amplitude in units of 0 dBm full scale
    const x = fmCarrier(n, FS, 250e3, amp, 75e3);
    const sigma = Math.sqrt(10 ** ((fs297 - 12.7) / 10) / 2);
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

  function medianEnvelope(gainDb: number, n: number): number {
    const y = decodeCu8(receiver(gainDb, 89.45e6).process(fmScene(n)));
    const env = new Float64Array(n);
    for (let j = 0; j < n; j++) env[j] = Math.hypot(y[2 * j] as number, y[2 * j + 1] as number);
    env.sort();
    return env[n >> 1] as number;
  }

  it('scene-fit check: the median envelope at 29.7 dB is within 10 % of 0.568 (station level plus total power; model 0.542)', () => {
    // 0.568 is the median of the 29.7 dB capture, re-derived 2026-12-17 (not in the stage 0 report). The device's own
    // clip plays no part below the onset, so this checks the scene (station level, white content), not the device.
    expect(Math.abs(medianEnvelope(29.7, 240_000) / 0.568 - 1)).toBeLessThan(0.1);
  });

  it('pins the clip fit: median envelope at 32.8, 36.4 and 49.6 dB within 4 % of the re-derived medians (a check of a fit)', () => {
    for (const [g, want] of [
      [32.8, 0.76],
      [36.4, 0.967],
      [49.6, 1.042],
    ] as const) {
      const got = medianEnvelope(g, 240_000);
      expect(Math.abs(got / want - 1), `gain ${g}: model ${got.toFixed(3)} vs ${want}`).toBeLessThan(0.04);
    }
  });

  it('reproduces the passband edges at three sample rates within 1 dB', () => {
    const table = new Map(RTLSDR_BLOG_V3_ANTENNA_2026_12_17.passband.map((t) => [t.sampleRateHz, t]));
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
