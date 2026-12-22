import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ChannelReceiver, type DemodMode, toneFit } from '../src/index.js';
import { makeSignal, type SignalSpec } from './gen.js';

interface Case {
  name: string;
  kind: 'positive' | 'negative';
  config: { mode: DemodMode; inputRateHz: number; audioRateHz: number; bandwidthHz?: number; offsetHz?: number };
  seconds: number;
  skipS: number;
  signal: SignalSpec;
  measureHz: number[];
  ref: { amplitude: Record<string, number>; sinadDb: number; excerpt?: { start: number; values: number[] } };
}

const cases = (JSON.parse(readFileSync(new URL('./vectors/cases.json', import.meta.url), 'utf8')) as { cases: Case[] }).cases;
const byName = (name: string): Case => {
  const c = cases.find((x) => x.name === name);
  if (!c) throw new Error(`missing case ${name}`);
  return c;
};

/** De-emphasis analog magnitude, for removing the receiver's de-emphasis from rejection ratios. */
const deemph = (hz: number) => 1 / Math.sqrt(1 + (2 * Math.PI * hz * 75e-6) ** 2);

interface Run {
  audio: Float32Array;
  seg: Float32Array;
  rx: ChannelReceiver;
  amp: (hz: number) => number;
  sinad: number;
}

const runCache = new Map<string, Run>();
function run(c: Case): Run {
  const hit = runCache.get(c.name);
  if (hit) return hit;
  const rx = new ChannelReceiver(c.config);
  const audio = Float32Array.from(rx.process(makeSignal(c.signal, c.config.inputRateHz, c.seconds)));
  const skip = Math.round(c.skipS * c.config.audioRateHz);
  const seg = audio.subarray(skip, audio.length - skip);
  const out: Run = {
    audio,
    seg,
    rx,
    amp: (hz) => toneFit(seg, c.config.audioRateHz, hz).amplitude,
    sinad: toneFit(seg, c.config.audioRateHz, c.measureHz[0]!).sinadDb,
  };
  runCache.set(c.name, out);
  return out;
}

const log: string[] = [];
const report = (name: string, text: string) => log.push(`${name}: ${text}`);

describe('fixtures are well formed', () => {
  it('every mode has a positive and a negative case', () => {
    for (const mode of ['wfm', 'nfm', 'am', 'usb', 'lsb', 'cw']) {
      for (const kind of ['positive', 'negative']) {
        expect(
          cases.some((c) => c.config.mode === mode && c.kind === kind),
          `${mode} ${kind}`,
        ).toBe(true);
      }
    }
  });
});

describe('positive fixtures: the right signal is recovered', () => {
  it('wfm 1 kHz tone, 75 kHz deviation, 100 kHz offset, 40 dB channel SNR: SINAD >= 40 dB and gain within 2 percent of the reference', () => {
    const c = byName('wfm_tone_1k_snr40');
    const r = run(c);
    report(
      c.name,
      `SINAD ${r.sinad.toFixed(1)} dB (reference ${c.ref.sinadDb.toFixed(1)}), amp ${r.amp(1000).toFixed(4)} (ref ${c.ref.amplitude['1000']!.toFixed(4)})`,
    );
    expect(r.sinad).toBeGreaterThanOrEqual(40);
    expect(Math.abs(r.amp(1000) / c.ref.amplitude['1000']! - 1)).toBeLessThan(0.02);
  });

  it('wfm 15 kHz tone at 75 kHz deviation: distortion-limited SINAD >= 40 dB (under 1 percent) and amplitude within 3 percent', () => {
    const c = byName('wfm_tone_15k_clean');
    const r = run(c);
    report(
      c.name,
      `SINAD ${r.sinad.toFixed(1)} dB (reference ${c.ref.sinadDb.toFixed(1)}), amp ${r.amp(15000).toFixed(5)} (ref ${c.ref.amplitude['15000']!.toFixed(5)})`,
    );
    expect(r.sinad).toBeGreaterThanOrEqual(40);
    expect(Math.abs(r.amp(15000) / c.ref.amplitude['15000']! - 1)).toBeLessThan(0.03);
  });

  it('nfm 1 kHz tone, 5 kHz deviation, 16 kHz channel, 30 dB channel SNR in 12.5 kHz: SINAD >= 40 dB', () => {
    const c = byName('nfm_tone_1k_snr30_bw16k');
    const r = run(c);
    report(
      c.name,
      `SINAD ${r.sinad.toFixed(1)} dB (reference ${c.ref.sinadDb.toFixed(1)}), amp ${r.amp(1000).toFixed(4)} (ref ${c.ref.amplitude['1000']!.toFixed(4)})`,
    );
    expect(r.sinad).toBeGreaterThanOrEqual(40);
    expect(Math.abs(r.amp(1000) / c.ref.amplitude['1000']! - 1)).toBeLessThan(0.02);
  });

  it('nfm default 12.5 kHz channel, 3 kHz deviation, noise free: SINAD >= 40 dB, amplitude within 2 percent', () => {
    const c = byName('nfm_tone_1k_default_bw');
    const r = run(c);
    report(
      c.name,
      `SINAD ${r.sinad.toFixed(1)} dB (reference ${c.ref.sinadDb.toFixed(1)}), amp ${r.amp(1000).toFixed(4)} (ref ${c.ref.amplitude['1000']!.toFixed(4)})`,
    );
    expect(r.sinad).toBeGreaterThanOrEqual(40);
    expect(Math.abs(r.amp(1000) / c.ref.amplitude['1000']! - 1)).toBeLessThan(0.02);
  });

  it('nfm at 48000 / 48000 (no decimation): SINAD >= 40 dB at 33 dB channel SNR', () => {
    const c = byName('nfm_tone_1k_48k');
    const r = run(c);
    report(
      c.name,
      `SINAD ${r.sinad.toFixed(1)} dB (reference ${c.ref.sinadDb.toFixed(1)}), amp ${r.amp(1000).toFixed(4)} (ref ${c.ref.amplitude['1000']!.toFixed(4)})`,
    );
    expect(r.sinad).toBeGreaterThanOrEqual(40);
    expect(Math.abs(r.amp(1000) / c.ref.amplitude['1000']! - 1)).toBeLessThan(0.02);
  });

  // Deviation each NFM width carries at 40 dB SINAD (noise free, 1 kHz tone); the numbers are in the README.
  for (const [name, minSinad] of [
    ['nfm_dev2k5_bw12k5', 40],
    ['nfm_dev5k_bw16k', 40],
    ['nfm_dev5k_bw25k', 40],
  ] as const) {
    it(`${name}: SINAD >= ${minSinad} dB and amplitude within 2 percent of the reference`, () => {
      const c = byName(name);
      const r = run(c);
      report(
        c.name,
        `SINAD ${r.sinad.toFixed(1)} dB (reference ${c.ref.sinadDb.toFixed(1)}), amp ${r.amp(1000).toFixed(4)} (ref ${c.ref.amplitude['1000']!.toFixed(4)})`,
      );
      expect(r.sinad).toBeGreaterThanOrEqual(minSinad);
      expect(Math.abs(r.amp(1000) / c.ref.amplitude['1000']! - 1)).toBeLessThan(0.02);
    });
  }

  it('nfm 5 kHz deviation in the default 12.5 kHz channel is below 40 dB SINAD (documented limit), in the receiver and in the reference', () => {
    const c = byName('nfm_dev5k_bw12k5');
    const r = run(c);
    report(c.name, `SINAD ${r.sinad.toFixed(1)} dB (reference ${c.ref.sinadDb.toFixed(1)})`);
    expect(r.sinad).toBeGreaterThan(30);
    expect(r.sinad).toBeLessThan(40);
    expect(c.ref.sinadDb).toBeLessThan(40);
  });

  it('am 100 percent modulation at a 30 kHz offset: amplitude 1.0 within 3 percent, SINAD >= 40 dB', () => {
    const c = byName('am_tone_1k_100pct');
    const r = run(c);
    report(c.name, `SINAD ${r.sinad.toFixed(1)} dB (reference ${c.ref.sinadDb.toFixed(1)}), amp ${r.amp(1000).toFixed(4)}`);
    expect(r.sinad).toBeGreaterThanOrEqual(40);
    expect(Math.abs(r.amp(1000) - 1)).toBeLessThan(0.03);
  });

  for (const name of ['usb_tone_1k', 'lsb_tone_1k', 'cw_carrier_700']) {
    it(`${name}: tone at the right audio frequency, SINAD within 3 dB of the reference and >= 35 dB, AGC peak amplitude 0.5 within 10 percent`, () => {
      const c = byName(name);
      const r = run(c);
      const hz = c.measureHz[0]!;
      report(c.name, `SINAD ${r.sinad.toFixed(1)} dB (reference ${c.ref.sinadDb.toFixed(1)}), amp ${r.amp(hz).toFixed(4)}`);
      expect(r.sinad).toBeGreaterThanOrEqual(35);
      expect(Math.abs(r.sinad - c.ref.sinadDb)).toBeLessThan(3);
      expect(Math.abs(r.amp(hz) / 0.5 - 1)).toBeLessThan(0.1);
    });
  }

  it('cw carrier 100 Hz above the tuned frequency is heard at 800 Hz', () => {
    const c = byName('cw_carrier_plus_100');
    const r = run(c);
    report(c.name, `SINAD ${r.sinad.toFixed(1)} dB, amp ${r.amp(800).toFixed(4)}`);
    expect(r.sinad).toBeGreaterThanOrEqual(40);
    expect(r.amp(700) / r.amp(800)).toBeLessThan(0.02);
  });
});

describe('waveform agreement with the reference after delay alignment', () => {
  /** Best fractional lag (audio samples) of ts relative to ref by parabolic interpolation of the correlation. */
  function alignedError(c: Case, normalise: boolean): { lag: number; err: number; predicted: number } {
    const r = run(c);
    const ex = c.ref.excerpt!;
    const n = ex.values.length;
    const ref = Float64Array.from(ex.values);
    const ts = r.audio;
    const ratio = c.config.inputRateHz / c.config.audioRateHz;
    // Absolute receiver delay in audio samples = FIR delays - (ratio - 1) / ratio (the first output uses the last input
    // sample of its group) + 0.5 discriminator-rate sample (backward difference: the value at n is the frequency at n - 1/2).
    // The reference is a forward difference at the input rate (0.5 / ratio audio sample earlier), so the fitted lag is the
    // receiver delay minus the reference delay.
    const fm = c.config.mode === 'wfm' || c.config.mode === 'nfm';
    const discHalf = fm ? 0.5 * (c.config.audioRateHz / r.rx.channelRateHz) + 0.5 / ratio : 0;
    const predicted = c.config.audioRateHz * r.rx.latencyS - (ratio - 1) / ratio + discHalf;
    // A CW tone has an arbitrary phase (the pitch oscillator starts at phase 0 after the filter delay), so its delay is
    // only defined modulo one pitch period: search a full period there, +-1.5 audio samples elsewhere.
    const span = c.config.mode === 'cw' ? 40 : 1.5;
    const lagMin = predicted - span;
    const lagMax = predicted + span;
    const sampleTs = (pos: number) => {
      // Lanczos-8 fractional-delay interpolation (linear interpolation is too coarse at 15 kHz / 50 kHz).
      const i0 = Math.floor(pos);
      const f = pos - i0;
      let acc = 0;
      let wsum = 0;
      for (let m = -7; m <= 8; m++) {
        const u = m - f;
        const w = u === 0 ? 1 : ((Math.sin(Math.PI * u) / (Math.PI * u)) * Math.sin((Math.PI * u) / 8)) / ((Math.PI * u) / 8);
        acc += w * ts[i0 + m]!;
        wsum += w;
      }
      return acc / wsum;
    };
    const cost = (lag: number): number => {
      let sxy = 0;
      let sxx = 0;
      let syy = 0;
      for (let k = 20; k < n - 20; k++) {
        const x = ref[k]!;
        const y = sampleTs(ex.start + k + lag);
        sxy += x * y;
        sxx += x * x;
        syy += y * y;
      }
      const g = normalise ? Math.sqrt(sxx / syy) : 1;
      return (sxx - 2 * g * sxy + g * g * syy) / sxx;
    };
    let best = lagMin;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let lag = lagMin; lag <= lagMax; lag += 0.05) {
      const v = cost(lag);
      if (v < bestCost) {
        bestCost = v;
        best = lag;
      }
    }
    return { lag: best, err: Math.sqrt(bestCost), predicted };
  }

  const waveTol: Record<string, number> = {
    wfm_tone_1k_snr40: 0.01,
    wfm_tone_15k_clean: 0.03,
    nfm_tone_1k_snr30_bw16k: 0.01,
    nfm_tone_1k_default_bw: 0.01,
    nfm_tone_1k_48k: 0.01,
    am_tone_1k_100pct: 0.01,
    usb_tone_1k: 0.02,
    lsb_tone_1k: 0.02,
    cw_carrier_700: 0.02,
    cw_carrier_plus_100: 0.01,
  };

  for (const c of cases.filter((x) => x.ref.excerpt)) {
    it(`${c.name}: relative rms error <= ${waveTol[c.name]} and the fitted delay matches the predicted delay within 0.1 audio sample (0.5 for AM, SSB)`, () => {
      const agc = ['am', 'usb', 'lsb', 'cw'].includes(c.config.mode);
      const { lag, err, predicted } = alignedError(c, agc);
      report(
        c.name,
        `waveform rms error ${(100 * err).toFixed(2)} percent, fitted lag ${lag.toFixed(2)} samples, predicted ${predicted.toFixed(2)}`,
      );
      expect(err).toBeLessThanOrEqual(waveTol[c.name]!);
      // The prediction includes the discriminator half-sample offsets (see above): FM lags match to the 0.05 sample search grid.
      if (c.config.mode !== 'cw')
        expect(Math.abs(lag - predicted)).toBeLessThan(c.config.mode === 'wfm' || c.config.mode === 'nfm' ? 0.1 : 0.5);
    });
  }
});

describe('negative fixtures: the wrong signal is rejected', () => {
  for (const [name, wantedHz, otherHz] of [
    ['usb_opposite_sideband', 700, 1300],
    ['lsb_opposite_sideband', 700, 1300],
    ['cw_outside_passband', 700, 2700],
  ] as const) {
    it(`${name}: the unwanted tone is at least 50 dB below the wanted tone`, () => {
      const c = byName(name);
      const r = run(c);
      const rej = 20 * Math.log10(r.amp(wantedHz) / r.amp(otherHz));
      report(c.name, `rejection ${rej.toFixed(1)} dB`);
      expect(rej).toBeGreaterThanOrEqual(50);
    });
  }

  it('wfm signal 200 kHz away (same power): audio of the adjacent signal at least 40 dB below the wanted signal', () => {
    const c = byName('wfm_adjacent_200k');
    const r = run(c);
    const rej = 20 * Math.log10(r.amp(1000) / deemph(1000) / (r.amp(2300) / deemph(2300)));
    report(c.name, `adjacent-channel rejection ${rej.toFixed(1)} dB`);
    expect(rej).toBeGreaterThanOrEqual(40);
  });

  it('nfm signal 12.5 kHz away (same power): audio of the adjacent signal at least 40 dB below the wanted signal', () => {
    const c = byName('nfm_adjacent_12k5');
    const r = run(c);
    const rej = 20 * Math.log10(r.amp(1000) / r.amp(2300));
    report(c.name, `adjacent-channel rejection ${rej.toFixed(1)} dB`);
    expect(rej).toBeGreaterThanOrEqual(40);
  });

  it('wfm and nfm given an amplitude-only modulated carrier produce no tone (< 0.001 of full deviation, 60 dB down)', () => {
    for (const name of ['wfm_am_only', 'nfm_am_only']) {
      const c = byName(name);
      const a = run(c).amp(1000);
      report(name, `tone amplitude ${a.toExponential(2)}`);
      expect(a).toBeLessThan(0.001);
    }
  });

  it('am given a constant-envelope FM signal produces no tone (< 0.01 of 100 percent modulation, 40 dB down)', () => {
    const c = byName('am_fm_only');
    const a = run(c).amp(1000);
    report(c.name, `tone amplitude ${a.toExponential(2)}`);
    expect(a).toBeLessThan(0.01);
  });
});

import { afterAll } from 'vitest';

afterAll(() => {
  if (process.env.DEMOD_REPORT) console.log(`\n${log.join('\n')}`);
});
