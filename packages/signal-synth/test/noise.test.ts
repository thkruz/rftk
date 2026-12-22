import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GaussianNoiseConfig, GaussianNoiseSource, type NoiseMethod, noiseHash, noiseRoundKeys, noiseTable } from '../src/noise.js';

interface FixtureFile {
  numberHashes: { seed: number; n: string; a: number; b: number }[];
  numberCases: { seed: number; powerDbfs: number; exact: number[][]; fast: number[][] }[];
  hashes: { seed: string; n: string; a: number; b: number }[];
  cases: { seed: string; powerDbfs: number; start: string; exact: number[][]; fast: number[][] }[];
  tableSample: Record<string, number>;
}
const fx = JSON.parse(readFileSync(new URL('./vectors/noise-cases.json', import.meta.url), 'utf8')) as FixtureFile;

const METHODS: NoiseMethod[] = ['exact', 'fast'];
const M64 = (1n << 64n) - 1n;

/** Standard normal CDF (Abramowitz and Stegun 7.1.26 erf, absolute error 1.5e-7; far below the test's resolution). */
function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Unit-variance noise (power -3.0103 dBFS makes I and Q variance 1/2 each... so use +3.0103 for variance 1 each). */
const UNIT_DB = 10 * Math.log10(2);
function unit(method: NoiseMethod, seed: number | bigint, n: number, start = 0n): { i: Float64Array; q: Float64Array } {
  const src = new GaussianNoiseSource({ seed, powerDbfs: UNIT_DB, method });
  const buf = new Float32Array(2 * n);
  src.fill(buf, start);
  const i = new Float64Array(n);
  const q = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    i[k] = buf[2 * k] as number;
    q[k] = buf[2 * k + 1] as number;
  }
  return { i, q };
}

function corr(a: Float64Array, b: Float64Array, lag = 0): number {
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let k = 0; k + lag < a.length; k++) {
    const x = a[k] as number;
    const y = b[k + lag] as number;
    sab += x * y;
    saa += x * x;
    sbb += y * y;
  }
  return sab / Math.sqrt(saa * sbb);
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = (re[b] as number) * wr - (im[b] as number) * wi;
        const xi = (re[b] as number) * wi + (im[b] as number) * wr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
      }
    }
  }
}

const N = 1 << 20;

describe('hash and reference', () => {
  it('reproduces the reference hash words exactly (5 seeds x 10 counters)', () => {
    expect(fx.hashes).toHaveLength(50);
    for (const h of fx.hashes) {
      const [a, b] = noiseHash(noiseRoundKeys(BigInt(h.seed)), Number(BigInt(h.n) >> 32n), Number(BigInt(h.n) & 0xffffffffn));
      expect([a, b]).toEqual([h.a, h.b]);
    }
  });

  it('number seeds follow the documented key rule (k1 = fmix32(k0 ^ 0xA5A5A5A5)): hash words and samples equal the reference', () => {
    expect(fx.numberHashes).toHaveLength(20);
    for (const h of fx.numberHashes) {
      const [a, b] = noiseHash(noiseRoundKeys(h.seed), Number(BigInt(h.n) >> 32n), Number(BigInt(h.n) & 0xffffffffn));
      expect([a, b]).toEqual([h.a, h.b]);
    }
    for (const c of fx.numberCases)
      for (const method of METHODS) {
        const buf = new Float32Array(32);
        new GaussianNoiseSource({ seed: c.seed, powerDbfs: c.powerDbfs, method }).fill(buf, 0n);
        const want = c[method];
        for (let k = 0; k < 32; k++) {
          const w = (want[k >> 1] as number[])[k & 1] as number;
          expect(Math.abs((buf[k] as number) - w)).toBeLessThanOrEqual(2e-6 * Math.abs(w) + 1e-12);
        }
      }
  });

  it('reproduces the reference samples (both methods, starts near 2^32, 2^53, 2^64)', () => {
    for (const c of fx.cases) {
      for (const method of METHODS) {
        const src = new GaussianNoiseSource({ seed: BigInt(c.seed), powerDbfs: c.powerDbfs, method });
        const buf = new Float32Array(32);
        src.fill(buf, BigInt(c.start));
        const want = c[method];
        for (let k = 0; k < 16; k++) {
          const wi = (want[k] as number[])[0] as number;
          const wq = (want[k] as number[])[1] as number;
          expect(Math.abs((buf[2 * k] as number) - wi)).toBeLessThanOrEqual(2e-6 * Math.abs(wi) + 1e-12);
          expect(Math.abs((buf[2 * k + 1] as number) - wq)).toBeLessThanOrEqual(2e-6 * Math.abs(wq) + 1e-12);
        }
      }
    }
  });

  it('table entries match scipy norm.ppf scaled to unit variance', () => {
    const t = noiseTable();
    for (const [k, v] of Object.entries(fx.tableSample))
      expect(Math.abs((t[Number(k)] as number) - v)).toBeLessThan(2e-6 * Math.max(1, Math.abs(v)));
  });
});

describe('determinism', () => {
  const starts = [0n, 1n, 4294967296n - 100n, 4294967296n * 3n + 1n, 2n ** 53n - 100n, 2n ** 53n + 7n, 2n ** 63n - 3n, M64 - 99n];
  for (const method of METHODS) {
    it(`${method}: any block cut and any seek gives bit-identical samples`, () => {
      for (const start of starts) {
        const src = new GaussianNoiseSource({ seed: 7, powerDbfs: -12, method });
        const total = 1001;
        const whole = new Float32Array(2 * total);
        src.fill(whole, start);
        const cuts = [1, 2, 3, 7, 64, 333, 591];
        const pieced = new Float32Array(2 * total);
        let pos = 0;
        let c = 0;
        while (pos < total) {
          const len = Math.min(cuts[c++ % cuts.length] as number, total - pos);
          const piece = new Float32Array(2 * len);
          new GaussianNoiseSource({ seed: 7, powerDbfs: -12, method }).fill(piece, (start + BigInt(pos)) & M64);
          pieced.set(piece, 2 * pos);
          pos += len;
        }
        expect(Buffer.from(pieced.buffer)).toEqual(Buffer.from(whole.buffer));
      }
    });
  }

  it('addTo adds exactly what fill writes; fill overwrites', () => {
    const src = new GaussianNoiseSource({ seed: 3, powerDbfs: -20 });
    const a = new Float32Array(200);
    src.fill(a, 12345n);
    const b = new Float32Array(200).fill(0.25);
    src.addTo(b, 12345n);
    for (let k = 0; k < 200; k++) expect(Math.abs((b[k] as number) - 0.25 - (a[k] as number))).toBeLessThan(1e-7);
    const c = new Float32Array(200).fill(9);
    src.fill(c, 12345n);
    expect(Buffer.from(c.buffer)).toEqual(Buffer.from(a.buffer));
  });

  it('number seeds are 32-bit (negative wraps), bigint seeds use 64 bits, bad input throws', () => {
    expect(noiseRoundKeys(-1)).toEqual(noiseRoundKeys(0xffffffff));
    // a number seed has four distinct round keys (the high key word is derived from the low one, not zero)
    expect(new Set(noiseRoundKeys(5)).size).toBe(4);
    expect(new Set(noiseRoundKeys(0)).size).toBe(4);
    expect(noiseRoundKeys(5)).not.toEqual(noiseRoundKeys(5n));
    expect(new GaussianNoiseSource({ seed: 1, powerDbfs: 0, method: undefined } as unknown as GaussianNoiseConfig).config.method).toBe(
      'exact',
    );
    expect(noiseRoundKeys(5n + (1n << 32n))).not.toEqual(noiseRoundKeys(5));
    expect(() => noiseRoundKeys(1.5)).toThrow(RangeError);
    expect(() => noiseRoundKeys(2 ** 32)).toThrow(RangeError);
    expect(() => new GaussianNoiseSource({ seed: 1, powerDbfs: Number.NaN })).toThrow(RangeError);
    expect(() => new GaussianNoiseSource({ seed: 1, powerDbfs: 0 }).fill(new Float32Array(4), -1n)).toThrow(RangeError);
  });

  it('setPowerDbfs rescales the same underlying sequence', () => {
    const src = new GaussianNoiseSource({ seed: 3, powerDbfs: -20 });
    const a = new Float32Array(64);
    src.fill(a, 0n);
    src.setPowerDbfs(-26.0206); // factor 0.5 in amplitude
    const b = new Float32Array(64);
    src.fill(b, 0n);
    for (let k = 0; k < 64; k++) expect(Math.abs((b[k] as number) - 0.5 * (a[k] as number))).toBeLessThan(1e-6);
  });
});

describe('statistics (fixed seeds, 2^20 complex samples)', () => {
  for (const method of METHODS) {
    describe(method, () => {
      const { i, q } = unit(method, 20240601, N);
      const sigma = 1 / Math.sqrt(N);

      it('mean, variance, I/Q correlation (5 sigma limits)', () => {
        for (const x of [i, q]) {
          let s = 0;
          let s2 = 0;
          for (const v of x) {
            s += v;
            s2 += v * v;
          }
          expect(Math.abs(s / N)).toBeLessThan(5 * sigma);
          expect(Math.abs(s2 / N - 1)).toBeLessThan(5 * Math.sqrt(2 / N));
        }
        expect(Math.abs(corr(i, q))).toBeLessThan(5 * sigma);
      });

      it('autocorrelation at lags 1..64 within 5 sigma, I and Q, and I/Q cross-correlation at lags', () => {
        for (let lag = 1; lag <= 64; lag++) {
          expect(Math.abs(corr(i, i, lag))).toBeLessThan(5 * sigma);
          expect(Math.abs(corr(q, q, lag))).toBeLessThan(5 * sigma);
          expect(Math.abs(corr(i, q, lag))).toBeLessThan(5 * sigma);
        }
      });

      it('kurtosis 3 within 0.03 (standard error 0.0034 over 2^21 values); tail limit', () => {
        let m2 = 0;
        let m4 = 0;
        let max = 0;
        for (const x of [i, q])
          for (const v of x) {
            m2 += v * v;
            m4 += v ** 4;
            max = Math.max(max, Math.abs(v));
          }
        const kurt = m4 / (2 * N) / (m2 / (2 * N)) ** 2;
        expect(Math.abs(kurt - 3)).toBeLessThan(0.03);
        // exact: radius <= sqrt(-2 ln(2^-33)) = sqrt(66 ln 2) = 6.764; fast: table end 4.32 sigma
        expect(max).toBeLessThan(method === 'exact' ? 6.77 : 4.33);
        expect(max).toBeGreaterThan(4.2);
      });

      it('Kolmogorov-Smirnov D below the 0.001 critical value 1.95 / sqrt(n) (n = 2^21) and chi-square (100 bins) below 148.2 (0.001, 99 df)', () => {
        const all = new Float64Array(2 * N);
        all.set(i);
        all.set(q, N);
        const bins = new Array<number>(100).fill(0);
        for (const v of all) {
          const b = Math.min(99, Math.floor(100 * normalCdf(v)));
          bins[b] = (bins[b] as number) + 1;
        }
        const expected = all.length / 100;
        const chi = bins.reduce((s, b) => s + (b - expected) ** 2 / expected, 0);
        expect(chi).toBeLessThan(148.2);
        all.sort();
        let d = 0;
        for (let k = 0; k < all.length; k += 7) {
          const f = normalCdf(all[k] as number);
          d = Math.max(d, Math.abs(f - k / all.length), Math.abs(f - (k + 1) / all.length));
        }
        expect(d).toBeLessThan(1.95 / Math.sqrt(all.length));
      });

      it('spectral flatness of an averaged periodogram (512 segments of 1024) above 0.995 and no bin 25 percent off', () => {
        const nfft = 1024;
        const segs = 512;
        const psd = new Float64Array(nfft);
        const re = new Float64Array(nfft);
        const im = new Float64Array(nfft);
        for (let s = 0; s < segs; s++) {
          for (let k = 0; k < nfft; k++) {
            re[k] = i[s * nfft + k] as number;
            im[k] = q[s * nfft + k] as number;
          }
          fft(re, im);
          for (let k = 0; k < nfft; k++) psd[k] = (psd[k] as number) + ((re[k] as number) ** 2 + (im[k] as number) ** 2) / (nfft * segs);
        }
        let logSum = 0;
        let sum = 0;
        let worst = 0;
        for (const p of psd) {
          logSum += Math.log(p);
          sum += p;
          worst = Math.max(worst, Math.abs(p / 2 - 1));
        }
        expect(Math.exp(logSum / nfft) / (sum / nfft)).toBeGreaterThan(0.995);
        expect(worst).toBeLessThan(0.25);
      });

      it('different seeds are uncorrelated (including seeds differing only in the high 32 bits)', () => {
        const seeds: (number | bigint)[] = [1, 2, 0, 0xffffffff, 1n + (1n << 32n), 1n + (1n << 63n)];
        const streams = seeds.map((s) => unit(method, s, 1 << 18));
        const L = 1 << 18;
        for (let a = 0; a < streams.length; a++)
          for (let b = a + 1; b < streams.length; b++) {
            const lim = 5 / Math.sqrt(L);
            expect(Math.abs(corr((streams[a] as { i: Float64Array }).i, (streams[b] as { i: Float64Array }).i))).toBeLessThan(lim);
            expect(Math.abs(corr((streams[a] as { q: Float64Array }).q, (streams[b] as { q: Float64Array }).q))).toBeLessThan(lim);
          }
      });

      it('blocks starting at 2^k (k = 0..62) and at 2^k + 1 are uncorrelated with the block at 0', () => {
        const L = 1 << 14;
        const lim = 5 / Math.sqrt(L);
        const ref = unit(method, 5, L, 0n);
        for (let k = 0; k <= 62; k++) {
          for (const off of [0n, 1n]) {
            const start = (1n << BigInt(k)) + off;
            if (start < BigInt(L)) continue; // overlaps the reference block itself
            const b = unit(method, 5, L, start);
            expect(Math.abs(corr(ref.i, b.i))).toBeLessThan(lim);
            expect(Math.abs(corr(ref.q, b.q))).toBeLessThan(lim);
          }
        }
      });

      it('total power within 0.05 dB of powerDbfs over 2^22 samples, at three settings', () => {
        for (const db of [-3, -20, -61.7]) {
          const src = new GaussianNoiseSource({ seed: 11, powerDbfs: db, method });
          const buf = new Float32Array(1 << 21);
          let sum = 0;
          const blocks = 8;
          for (let b = 0; b < blocks; b++) {
            src.fill(buf, BigInt(b) * 1048576n + 5n);
            for (let k = 0; k < buf.length; k++) sum += (buf[k] as number) ** 2;
          }
          const measured = 10 * Math.log10(sum / (blocks * (buf.length / 2)));
          expect(Math.abs(measured - db)).toBeLessThan(0.05);
        }
      });
    });
  }
});

describe('performance', () => {
  for (const method of METHODS) {
    it(`${method}: renders a 131072-sample block (fastest quarter of 200 warmed-up blocks)`, () => {
      const src = new GaussianNoiseSource({ seed: 1, powerDbfs: -20, method });
      const buf = new Float32Array(131072 * 2);
      for (let w = 0; w < 30; w++) src.fill(buf, BigInt(w) * 131072n);
      const times: number[] = [];
      for (let b = 0; b < 200; b++) {
        const t0 = performance.now();
        src.fill(buf, BigInt(b + 30) * 131072n);
        times.push(performance.now() - t0);
      }
      times.sort((x, y) => x - y);
      const quick = times.slice(0, 50).reduce((x, y) => x + y, 0) / 50;
      const mean = times.reduce((x, y) => x + y, 0) / 200;
      console.log(
        `noise ${method} 131072 samples: mean ${mean.toFixed(3)} ms, fastest quarter ${quick.toFixed(3)} ms, worst ${(times[199] as number).toFixed(3)} ms`,
      );
      // 1.0 ms is the figure for an idle machine (TOLERANCES.md); the assertion allows 2.5 ms so that load does not fail it.
      expect(quick).toBeLessThan(method === 'fast' ? 2.5 : 20);
    });
  }
});
