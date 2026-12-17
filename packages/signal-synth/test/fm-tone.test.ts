import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ChannelReceiver, sinad } from '../../demod/src/index.js';
import { type FmToneConfig, FmToneSource, fmTonePhase } from '../src/index.js';

interface Run {
  i: number[];
  q: number[];
}
interface Case {
  name: string;
  fs: number;
  offsetHz: number;
  deviationHz: number;
  toneHz: number;
  amplitude: number;
  start: string;
  beta: number;
  first: Run;
  mid: Run & { index: number };
  lines: Record<string, number>;
  farLine: number;
  farLineBessel: number;
  carsonK: number;
  carsonFraction: number;
  halfDeviationK: number;
  halfDeviationFraction: number | null;
}
const file = JSON.parse(readFileSync(new URL('./vectors/cases.json', import.meta.url), 'utf8')) as {
  block: number;
  run: number;
  cases: Case[];
};
const BLOCK = file.block;

const cfgOf = (c: Case): FmToneConfig => ({
  sampleRateHz: c.fs,
  offsetHz: c.offsetHz,
  deviationHz: c.deviationHz,
  toneHz: c.toneHz,
  amplitude: c.amplitude,
});

/** Documented bound on phase error inside a step, radians. */
const phaseBound = (c: FmToneConfig): number =>
  (1 / 8) * (2 * Math.PI * c.deviationHz) * (2 * Math.PI * c.toneHz) * (16 / c.sampleRateHz) ** 2;

const GRID_TOL = 5e-7; // float32 rounding of values up to 1
const FLOAT_TOL = 1e-6;

const render = (cfg: FmToneConfig, start: bigint, count: number): Float32Array => {
  const out = new Float32Array(count * 2);
  new FmToneSource(cfg).addTo(out, start);
  return out;
};

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

/** Magnitude of the Fourier sum of the complex buffer at integer frequency f, over its whole length, / count. */
function lineAmp(iq: Float32Array, fs: number, f: number): number {
  const n = iq.length >> 1;
  const fm = ((f % fs) + fs) % fs;
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * ((i * fm) % fs)) / fs;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const x = iq[2 * i] as number;
    const y = iq[2 * i + 1] as number;
    re += x * c + y * s; // (x + jy) * exp(-j a)
    im += y * c - x * s;
  }
  return Math.hypot(re, im) / n;
}

/** Window length that holds a whole number of periods of every line: fs / gcd(fs, tone, offset). */
const wholePeriods = (c: Case): number => c.fs / gcd(gcd(c.fs, c.toneHz), c.offsetHz);

describe('fixtures: exact samples', () => {
  for (const c of file.cases) {
    it(`${c.name}: first and middle samples match the independent reference`, () => {
      const cfg = cfgOf(c);
      const start = BigInt(c.start);
      const out = render(cfg, start, BLOCK);
      const bound = phaseBound(cfg);
      const check = (run: Run, at: number) => {
        for (let k = 0; k < file.run; k++) {
          const idx = at + k;
          const onGrid = (start + BigInt(idx)) % 16n === 0n;
          const err = Math.hypot((out[2 * idx] as number) - (run.i[k] as number), (out[2 * idx + 1] as number) - (run.q[k] as number));
          const limit = onGrid ? GRID_TOL : c.amplitude * bound + FLOAT_TOL;
          expect(err, `${c.name} sample ${idx}`).toBeLessThanOrEqual(limit);
        }
      };
      check(c.first, 0);
      check(c.mid, c.mid.index);
    });
  }

  it('negative: a deviation 1 percent too large does not match the reference', () => {
    const c = file.cases[0] as Case;
    const wrong = render({ ...cfgOf(c), deviationHz: c.deviationHz * 1.01 }, BigInt(c.start), 8000);
    const good = render(cfgOf(c), BigInt(c.start), 8000);
    let maxDiff = 0;
    for (let k = 0; k < wrong.length; k++) maxDiff = Math.max(maxDiff, Math.abs((wrong[k] as number) - (good[k] as number)));
    expect(maxDiff).toBeGreaterThan(0.1);
  });
});

describe('fixtures: spectrum', () => {
  for (const c of file.cases) {
    it(`${c.name}: Bessel line amplitudes, far line empty, Carson power`, () => {
      const cfg = cfgOf(c);
      const n = wholePeriods(c);
      const iq = render(cfg, BigInt(c.start), n);
      const lineAt = (k: number) => lineAmp(iq, c.fs, c.offsetHz + k * c.toneHz);
      for (let k = -3; k <= 3; k++) {
        expect(Math.abs(lineAt(k) - c.amplitude * (c.lines[String(k)] as number)), `line ${k}`).toBeLessThan(
          c.amplitude * (0.005 + phaseBound(cfg)),
        );
      }
      // Negative: far outside the band the line must be empty.
      expect(lineAt(c.farLine) / c.amplitude).toBeLessThan(1e-4);
      expect(lineAt(-c.farLine) / c.amplitude).toBeLessThan(1e-4);

      const bandPower = (kmax: number) => {
        let p = 0;
        for (let k = -kmax; k <= kmax; k++) p += lineAt(k) ** 2;
        return p / c.amplitude ** 2;
      };
      const carson = bandPower(c.carsonK);
      // Carson's rule is a rule of thumb: the Bessel expectation itself is 0.977 at beta = 22.5, so assert against the
      // fixture and a 0.97 floor rather than 0.98.
      expect(Math.abs(carson - c.carsonFraction)).toBeLessThan(0.005 + 2 * phaseBound(cfg));
      expect(carson).toBeGreaterThanOrEqual(0.97);
      if (c.halfDeviationFraction !== null) {
        const half = bandPower(c.halfDeviationK);
        expect(Math.abs(half - c.halfDeviationFraction)).toBeLessThan(0.005 + 2 * phaseBound(cfg));
        expect(half).toBeLessThan(0.6);
        expect(half).toBeLessThan(carson - 0.3);
      }
    });
  }
});

describe('determinism in absolute sample index', () => {
  const cfg: FmToneConfig = { sampleRateHz: 8_000_000, offsetHz: 500_000, deviationHz: 75_000, toneHz: 1_000, amplitude: 0.5 };
  const total = 131072 + 5;

  it('one long block equals the same range rendered in pieces of 1, 7, 16, 999 and 131072', () => {
    const start = 1234567n;
    const whole = render(cfg, start, total);
    for (const size of [1, 7, 16, 999, 131072]) {
      const src = new FmToneSource(cfg);
      const piece = new Float32Array(total * 2);
      for (let at = 0; at < total; at += size) {
        const len = Math.min(size, total - at);
        const buf = new Float32Array(len * 2);
        src.addTo(buf, start + BigInt(at));
        piece.set(buf, at * 2);
      }
      for (let i = 0; i < total; i++) {
        const onGrid = (start + BigInt(i)) % 16n === 0n;
        for (const d of [0, 1]) {
          const diff = Math.abs((piece[2 * i + d] as number) - (whole[2 * i + d] as number));
          if (onGrid) expect(diff, `size ${size} index ${i}`).toBe(0);
          else if (diff > 1e-6) expect.fail(`size ${size} index ${i} differs by ${diff}`);
        }
      }
    }
  });

  it('a block starting at 1e12 + 12345 matches the exact formula', () => {
    const start = 10n ** 12n + 12345n;
    const out = render(cfg, start, 4096);
    const bound = phaseBound(cfg);
    let worst = 0;
    for (let i = 0; i < 4096; i++) {
      const p = fmTonePhase(cfg, start + BigInt(i));
      const err = Math.hypot(
        (out[2 * i] as number) - cfg.amplitude * Math.cos(p),
        (out[2 * i + 1] as number) - cfg.amplitude * Math.sin(p),
      );
      worst = Math.max(worst, err);
    }
    expect(worst).toBeLessThanOrEqual(cfg.amplitude * bound + FLOAT_TOL);
  });
});

describe('behaviour', () => {
  const cfg: FmToneConfig = { sampleRateHz: 2_000_000, offsetHz: -250_000, deviationHz: 22_500, toneHz: 1_000, amplitude: 0.5 };

  it('keeps a constant envelope', () => {
    const out = render(cfg, 77n, 20000);
    for (let i = 0; i < 20000; i++) {
      const m = Math.hypot(out[2 * i] as number, out[2 * i + 1] as number);
      expect(Math.abs(m - cfg.amplitude)).toBeLessThan(FLOAT_TOL);
    }
  });

  it('adds into the buffer instead of overwriting it', () => {
    const src = new FmToneSource(cfg);
    const once = new Float32Array(2000);
    src.addTo(once, 0n);
    const twice = new Float32Array(2000);
    src.addTo(twice, 0n);
    src.addTo(twice, 0n);
    for (let i = 0; i < 2000; i++) expect(twice[i]).toBeCloseTo(2 * (once[i] as number), 6);
    const pre = new Float32Array(2000).fill(0.25);
    src.addTo(pre, 0n);
    for (let i = 0; i < 2000; i++) expect(pre[i]).toBeCloseTo(0.25 + (once[i] as number), 6);
  });

  it('setOffsetHz moves the carrier line; setAmplitude scales it', () => {
    const base: FmToneConfig = { sampleRateHz: 1_000_000, offsetHz: 100_000, deviationHz: 0, toneHz: 1_000, amplitude: 0.5 };
    const src = new FmToneSource(base);
    const a = new Float32Array(2 * 10000);
    src.addTo(a, 0n);
    expect(lineAmp(a, base.sampleRateHz, 100_000)).toBeCloseTo(0.5, 4);
    expect(lineAmp(a, base.sampleRateHz, -200_000)).toBeLessThan(1e-4);
    src.setOffsetHz(-200_000);
    src.setAmplitude(0.25);
    const b = new Float32Array(2 * 10000);
    src.addTo(b, 0n);
    expect(src.config.offsetHz).toBe(-200_000);
    expect(lineAmp(b, base.sampleRateHz, -200_000)).toBeCloseTo(0.25, 4);
    expect(lineAmp(b, base.sampleRateHz, 100_000)).toBeLessThan(1e-4);
  });

  it('throws RangeError on invalid parameters', () => {
    const ok: FmToneConfig = { sampleRateHz: 1_000_000, offsetHz: 1000, deviationHz: 100, toneHz: 100, amplitude: 1 };
    const bad: Partial<FmToneConfig>[] = [
      { offsetHz: 1000.5 },
      { toneHz: 100.5 },
      { toneHz: 0 },
      { sampleRateHz: 1_000_000.5 },
      { sampleRateHz: 0 },
      { sampleRateHz: Number.NaN },
      { offsetHz: Number.POSITIVE_INFINITY },
      { deviationHz: -1 },
      { deviationHz: Number.NaN },
      { offsetHz: 500_000 },
      { offsetHz: -500_000 },
      { amplitude: Number.NaN },
    ];
    for (const b of bad) expect(() => new FmToneSource({ ...ok, ...b }), JSON.stringify(b)).toThrow(RangeError);
    expect(() => new FmToneSource({ ...ok, offsetHz: 499_999 })).not.toThrow();
    const src = new FmToneSource(ok);
    expect(() => src.setOffsetHz(0.5)).toThrow(RangeError);
    expect(() => src.setOffsetHz(600_000)).toThrow(RangeError);
    expect(src.config.offsetHz).toBe(1000);
    expect(() => fmTonePhase({ ...ok, toneHz: 1.5 }, 0n)).toThrow(RangeError);
  });
});

describe('round trip through the demodulator', () => {
  it('a 75 kHz deviation, 1 kHz tone WFM signal is recovered with SINAD >= 60 dB', () => {
    const fs = 500_000;
    const src = new FmToneSource({ sampleRateHz: fs, offsetHz: 0, deviationHz: 75_000, toneHz: 1_000, amplitude: 0.5 });
    const rx = new ChannelReceiver({ mode: 'wfm', inputRateHz: fs, audioRateHz: 50_000 });
    const blockN = 10_000;
    const audio: number[] = [];
    for (let at = 0; at < fs; at += blockN) {
      const buf = new Float32Array(blockN * 2);
      src.addTo(buf, BigInt(at));
      audio.push(...rx.process(buf));
    }
    const skip = 5000; // 100 ms at 50 kHz
    const s = sinad(audio.slice(skip), 50_000, 1_000);
    expect(s).toBeGreaterThanOrEqual(60);
  });
});

describe('performance', () => {
  it('renders a 131072-sample block in under 1 ms (fastest quarter of 200 warmed-up blocks)', () => {
    const src = new FmToneSource({ sampleRateHz: 8_000_000, offsetHz: 500_000, deviationHz: 75_000, toneHz: 1_000, amplitude: 0.5 });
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
      `addTo 131072 samples: mean ${(total / 200).toFixed(3)} ms, fastest quarter ${quick.toFixed(3)} ms, worst ${worst.toFixed(3)} ms`,
    );
    expect(quick).toBeLessThan(1.0);
  });
});
