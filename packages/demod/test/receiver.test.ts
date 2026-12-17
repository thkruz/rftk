import { describe, expect, it } from 'vitest';
import {
  ChannelReceiver,
  type ChannelReceiverConfig,
  DEFAULT_BANDWIDTH_HZ,
  type DemodMode,
  designLowpass,
  responseMagnitude,
  sinad,
  toneFit,
} from '../src/index.js';
import { makeSignal, mulberry32, runAll } from './gen.js';

const MODES: DemodMode[] = ['wfm', 'nfm', 'am', 'usb', 'lsb', 'cw'];
const cfg = (mode: DemodMode, extra: Partial<ChannelReceiverConfig> = {}): ChannelReceiverConfig => ({
  inputRateHz: 500000,
  audioRateHz: 50000,
  mode,
  ...extra,
});

function tone(fs: number, hz: number, seconds: number, amp = 1): Float32Array {
  return makeSignal({ components: [{ type: 'cx', freqHz: hz, amp }] }, fs, seconds);
}

/** Channel filter amplitude response at hz (linear), measured through the receiver's channelPowerDbfs. */
function channelGain(c: ChannelReceiverConfig, hz: number): number {
  const rx = new ChannelReceiver(c);
  const iq = tone(c.inputRateHz, hz, 0.06);
  rx.process(iq.subarray(0, iq.length >> 1));
  rx.process(iq.subarray(iq.length >> 1));
  return 10 ** (rx.channelPowerDbfs / 20);
}

/** Frequency at which the channel amplitude response falls to half of its peak, found by bisection above peakHz. */
function minus6dbEdge(c: ChannelReceiverConfig, peakHz: number, maxHz: number): number {
  const ref = channelGain(c, peakHz);
  let lo = peakHz;
  let hi = maxHz;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (channelGain(c, mid) > ref / 2) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

describe('configuration', () => {
  it('exports the documented default bandwidths', () => {
    expect(DEFAULT_BANDWIDTH_HZ).toEqual({ wfm: 200000, nfm: 12500, am: 10000, usb: 2700, lsb: 2700, cw: 500 });
  });

  it('rejects an input/audio ratio that is not an integer >= 1', () => {
    expect(() => new ChannelReceiver(cfg('wfm', { audioRateHz: 48000 }))).toThrow(RangeError);
    expect(() => new ChannelReceiver(cfg('wfm', { audioRateHz: 1000000 }))).toThrow(RangeError);
    expect(() => new ChannelReceiver(cfg('wfm', { audioRateHz: 0 }))).toThrow(RangeError);
    for (const [fin, fa] of [
      [500000, 50000],
      [250000, 50000],
      [48000, 48000],
    ] as const) {
      expect(() => new ChannelReceiver({ inputRateHz: fin, audioRateHz: fa, mode: 'nfm' })).not.toThrow();
    }
  });

  it('exposes mode, bandwidth, offset and a positive latency, and updates them', () => {
    const rx = new ChannelReceiver(cfg('am', { offsetHz: 1234 }));
    expect([rx.mode, rx.bandwidthHz, rx.offsetHz]).toEqual(['am', 10000, 1234]);
    expect(rx.channelPowerDbfs).toBe(Number.NEGATIVE_INFINITY);
    rx.setMode('usb');
    expect([rx.mode, rx.bandwidthHz]).toEqual(['usb', 2700]);
    rx.setBandwidthHz(2400);
    rx.setOffsetHz(-50);
    expect([rx.bandwidthHz, rx.offsetHz]).toEqual([2400, -50]);
    expect(rx.latencyS).toBeGreaterThan(0);
  });

  it('latencyS at 500000 / 50000 is positive and under the 150 ms budget for every mode', () => {
    const lines: string[] = [];
    for (const m of MODES) {
      const l = new ChannelReceiver(cfg(m)).latencyS;
      lines.push(`${m} ${(1000 * l).toFixed(2)} ms`);
      expect(l).toBeGreaterThan(0);
      expect(l).toBeLessThan(0.15);
    }
    if (process.env.DEMOD_REPORT) console.log(`latencyS: ${lines.join(', ')}`);
  });
});

describe('channel filter', () => {
  const cases: [DemodMode, number, number][] = [
    ['wfm', 200000, 140000],
    ['wfm', 150000, 140000],
    ['nfm', 12500, 12500],
    ['nfm', 8000, 12500],
    ['nfm', 25000, 24000],
    ['am', 10000, 12000],
    ['am', 6000, 12000],
    ['cw', 500, 800],
    ['cw', 250, 800],
  ];
  for (const [mode, bw, maxHz] of cases) {
    it(`${mode} with bandwidthHz ${bw}: measured -6 dB bandwidth within 10 percent`, () => {
      const c = cfg(mode, { bandwidthHz: bw });
      const edge = minus6dbEdge(c, 0, maxHz);
      const measured = 2 * edge;
      if (process.env.DEMOD_REPORT)
        console.log(
          `-6 dB bandwidth ${mode} requested ${bw} measured ${measured.toFixed(0)} (${((100 * measured) / bw - 100).toFixed(2)} percent)`,
        );
      expect(Math.abs(measured / bw - 1)).toBeLessThan(0.1);
    });
  }

  it('usb and lsb reject the opposite sideband by at least 50 dB from 500 Hz to 20 kHz from the carrier (filter response)', () => {
    for (const mode of ['usb', 'lsb'] as const) {
      const sign = mode === 'usb' ? 1 : -1;
      const wanted = channelGain(cfg(mode), sign * 1000);
      let worst = Number.POSITIVE_INFINITY;
      for (const f of [500, 550, 600, 800, 1000, 1500, 2000, 3000, 5000, 10000, 20000, 100000]) {
        worst = Math.min(worst, 20 * Math.log10(wanted / channelGain(cfg(mode), -sign * f)));
      }
      if (process.env.DEMOD_REPORT) console.log(`${mode} worst opposite-sideband rejection ${worst.toFixed(1)} dB`);
      expect(worst).toBeGreaterThanOrEqual(50);
    }
  });

  it('reports unity (0 dBFS) power for a unit tone at the tuned frequency and -Infinity before input', () => {
    const rx = new ChannelReceiver(cfg('wfm', { offsetHz: 70000 }));
    expect(rx.channelPowerDbfs).toBe(Number.NEGATIVE_INFINITY);
    const iq = tone(500000, 70000, 0.05);
    rx.process(iq.subarray(0, iq.length >> 1));
    rx.process(iq.subarray(iq.length >> 1));
    expect(Math.abs(rx.channelPowerDbfs)).toBeLessThan(0.1);
  });

  it('designLowpass has unity DC gain, -6 dB at the cutoff and the requested stopband attenuation (Kaiser formula, within 3 dB)', () => {
    const h = designLowpass(5000, 2000, 48000, 70);
    expect(responseMagnitude(h, 0, 48000)).toBeCloseTo(1, 12);
    expect(responseMagnitude(h, 5000, 48000)).toBeCloseTo(0.5, 2);
    expect(20 * Math.log10(responseMagnitude(h, 6100, 48000))).toBeLessThan(-67);
    expect(20 * Math.log10(responseMagnitude(h, 20000, 48000))).toBeLessThan(-67);
  });
});

describe('robustness', () => {
  it('output is finite for silence, DC, full scale, alternating and very large input, in every mode', () => {
    const n = 4000;
    const rnd = mulberry32(5);
    const inputs: Record<string, Float32Array> = {
      silence: new Float32Array(2 * n),
      dc: new Float32Array(2 * n).fill(1),
      fullScaleNoise: Float32Array.from({ length: 2 * n }, () => (rnd() < 0.5 ? -1 : 1)),
      alternating: Float32Array.from({ length: 2 * n }, (_, i) => (i % 4 < 2 ? 1 : -1)),
      large: Float32Array.from({ length: 2 * n }, () => (rnd() - 0.5) * 2e6),
    };
    for (const m of MODES) {
      for (const [name, iq] of Object.entries(inputs)) {
        const rx = new ChannelReceiver(cfg(m, { offsetHz: 12345 }));
        for (let rep = 0; rep < 3; rep++) {
          const out = rx.process(iq);
          for (let k = 0; k < out.length; k++) {
            if (!Number.isFinite(out[k]!)) throw new Error(`${m} ${name}: non-finite output at ${k}`);
          }
        }
      }
    }
  });

  it('an empty block returns an empty array', () => {
    const rx = new ChannelReceiver(cfg('nfm'));
    expect(rx.process(new Float32Array(0)).length).toBe(0);
  });

  it('process() reuses its buffers: equal-size blocks return views of the same memory', () => {
    const rx = new ChannelReceiver(cfg('wfm'));
    const iq = tone(500000, 0, 0.01);
    const a = rx.process(iq).buffer;
    const b = rx.process(iq).buffer;
    expect(a).toBe(b);
  });
});

describe('streaming', () => {
  const chunkSets = [[1], [3, 1, 7, 1000, 2], [4097, 13], [999]];
  for (const m of MODES) {
    it(`${m}: irregular chunk sizes (including 1 and odd sizes) give bit-identical output`, () => {
      const c = cfg(m, { offsetHz: 31000 });
      const spec = {
        components: [
          { type: 'fm' as const, offsetHz: 31000, devHz: 4000, toneHz: 1000, amp: 0.4 },
          { type: 'cx' as const, freqHz: 32200, amp: 0.2 },
        ],
        noise: { seed: 3, snrDb: 30, refAmp: 0.4, bandwidthHz: 12500 },
      };
      const iq = makeSignal(spec, 500000, m === 'cw' || m === 'usb' || m === 'lsb' ? 0.02 : 0.04);
      const whole = runAll(new ChannelReceiver(c), iq);
      expect(whole.length).toBeGreaterThan(500);
      for (const chunks of chunkSets) {
        const parts = runAll(new ChannelReceiver(c), iq, chunks);
        expect(parts.length).toBe(whole.length);
        let maxDiff = 0;
        for (let k = 0; k < whole.length; k++) maxDiff = Math.max(maxDiff, Math.abs(whole[k]! - parts[k]!));
        expect(maxDiff).toBe(0);
      }
    });
  }

  it('setOffsetHz mid-stream is phase continuous: no click larger than 0.15 in usb (steady-state step is 0.063)', () => {
    const rx = new ChannelReceiver(cfg('usb', { offsetHz: 20000 }));
    // A carrier 1 kHz above 20 kHz, then retune by 100 Hz: the tone moves to 900 Hz without a phase jump.
    const iq = tone(500000, 21000, 0.4, 0.3);
    const half = iq.length / 2;
    const a = Float32Array.from(rx.process(iq.subarray(0, half)));
    rx.setOffsetHz(20100);
    const b = Float32Array.from(rx.process(iq.subarray(half)));
    const all = new Float32Array(a.length + b.length);
    all.set(a);
    all.set(b, a.length);
    let maxStep = 0;
    for (let k = 3000; k < all.length; k++) maxStep = Math.max(maxStep, Math.abs(all[k]! - all[k - 1]!));
    if (process.env.DEMOD_REPORT) console.log(`usb retune maximum sample step ${maxStep.toFixed(4)}`);
    expect(maxStep).toBeLessThan(0.15);
    const tail = b.subarray(b.length - 5000);
    expect(toneFit(tail, 50000, 900).sinadDb).toBeGreaterThan(40);
  });

  it('setMode mid-stream takes effect on the next call and the new mode demodulates correctly', () => {
    const rx = new ChannelReceiver(cfg('usb'));
    rx.process(tone(500000, 1000, 0.1, 0.3));
    rx.setMode('lsb');
    expect(rx.mode).toBe('lsb');
    const lsbTone = tone(500000, -1000, 0.3, 0.3);
    const out = Float32Array.from(rx.process(lsbTone));
    expect(sinad(out.subarray(out.length - 8000), 50000, 1000)).toBeGreaterThan(40);
    rx.setMode('nfm', 16000);
    const fm = makeSignal({ components: [{ type: 'fm', offsetHz: 0, devHz: 5000, toneHz: 1000, amp: 0.5 }] }, 500000, 0.3);
    const o2 = Float32Array.from(rx.process(fm));
    expect(rx.bandwidthHz).toBe(16000);
    expect(sinad(o2.subarray(o2.length - 8000), 50000, 1000)).toBeGreaterThan(40);
  });

  for (const m of MODES) {
    it(`${m}: reset() returns to the initial state (output identical to a fresh receiver)`, () => {
      const c = cfg(m);
      const iq = makeSignal({ components: [{ type: 'fm', offsetHz: 0, devHz: 3000, toneHz: 700, amp: 0.4 }] }, 500000, 0.03);
      const fresh = Float32Array.from(new ChannelReceiver(c).process(iq));
      const rx = new ChannelReceiver(c);
      rx.process(makeSignal({ components: [{ type: 'cx', freqHz: 5000, amp: 0.9 }] }, 500000, 0.05));
      rx.reset();
      expect(rx.channelPowerDbfs).toBe(Number.NEGATIVE_INFINITY);
      const again = rx.process(iq);
      expect(again.length).toBe(fresh.length);
      for (let k = 0; k < fresh.length; k++) expect(again[k]).toBe(fresh[k]);
    });
  }
});

describe('sinad helper', () => {
  it('measures a tone with known added noise to within 0.3 dB, independent of DC and tone phase', () => {
    const n = 40000;
    const rnd = mulberry32(8);
    const sigma = 0.01; // tone power 0.5, noise power 1e-4 -> SINAD 10 log10(0.5 / 1e-4) = 36.99 dB
    const x = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const g = Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
      x[k] = 0.3 + Math.cos((2 * Math.PI * 1234.5 * k) / 48000 + 0.7) + sigma * g;
    }
    expect(Math.abs(sinad(x, 48000, 1234.5) - 36.99)).toBeLessThan(0.3);
    const fit = toneFit(x, 48000, 1234.5);
    expect(fit.amplitude).toBeCloseTo(1, 2);
    expect(fit.phase).toBeCloseTo(0.7, 2);
  });
});

describe('nfm at the default 12.5 kHz channel with full 5 kHz deviation', () => {
  it('reports the distortion-limited SINAD (noise free) and keeps it above 30 dB', () => {
    const rx = new ChannelReceiver(cfg('nfm'));
    const iq = makeSignal({ components: [{ type: 'fm', offsetHz: 0, devHz: 5000, toneHz: 1000, amp: 0.5 }] }, 500000, 0.3);
    const out = Float32Array.from(rx.process(iq));
    const s = sinad(out.subarray(4000), 50000, 1000);
    if (process.env.DEMOD_REPORT) console.log(`nfm 12.5 kHz channel, 5 kHz deviation, noise free SINAD ${s.toFixed(1)} dB`);
    expect(s).toBeGreaterThan(30);
  });
});

describe('cost', () => {
  it('wfm at 500 kHz input, 50 kHz audio: CPU fraction of real time', () => {
    const rx = new ChannelReceiver(cfg('wfm', { offsetHz: 50000 }));
    const block = makeSignal({ components: [{ type: 'fm', offsetHz: 50000, devHz: 75000, toneHz: 1000, amp: 0.5 }] }, 500000, 0.02);
    for (let i = 0; i < 20; i++) rx.process(block); // warm-up
    const seconds = 10;
    const blocks = Math.round(seconds / 0.02);
    const t0 = performance.now();
    for (let i = 0; i < blocks; i++) rx.process(block);
    const frac = (performance.now() - t0) / 1000 / seconds;
    if (process.env.DEMOD_REPORT) console.log(`wfm CPU fraction of one core: ${(100 * frac).toFixed(2)} percent`);
    expect(frac).toBeLessThan(0.05);
  });
});
