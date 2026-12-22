import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  alignChannels,
  applyCalibration,
  bartlettSpectrum,
  beamform,
  type CMatrix,
  caponSpectrum,
  estimatePhaseOffsets,
  estimateSampleDelay,
  hermitianEigen,
  invertComplex,
  musicSpectrum,
  peakAngles,
  spatialCovariance,
  steeringUca,
  steeringUla,
} from '../src/index.js';

const V = JSON.parse(readFileSync(new URL('./vectors/cases.json', import.meta.url), 'utf8')) as {
  delay: { trueLag: number; maxLag: number; ref: number[]; ch: number[]; lag: number; peakToSidelobeDb: number; correlationPeak: number }[];
  phase: { refIndex: number; gains: number[]; channels: number[][]; phaseRad: number[]; amplitudeRatio: number[]; coherence: number[] };
  eigen: { n: number; matrix: number[]; values: number[] }[];
  doa: {
    name: string;
    kind: 'ula' | 'uca';
    m: number;
    geometry: number;
    anglesDeg: number[];
    forwardBackward: boolean;
    loading: number;
    channels: number[][];
    covariance: number[];
    eigenvalues: number[];
    gridDeg: number[];
    bartlett: number[];
    capon: number[];
    music: number[];
  }[];
};

const f64 = (a: number[]): Float64Array => Float64Array.from(a);
const rad = (d: number): number => (d * Math.PI) / 180;
const maxAbsDiff = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs((a[i] as number) - (b[i] as number)));
  return m;
};
const maxRelDiff = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs((a[i] as number) - (b[i] as number)) / Math.abs(b[i] as number));
  return m;
};
// Deterministic LCG so property tests need no dependency.
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}
function noiseBuf(n: number, rnd: () => number): Float64Array {
  return Float64Array.from({ length: 2 * n }, () => rnd());
}
function matMul(a: CMatrix, b: CMatrix): Float64Array {
  const n = a.n;
  const out = new Float64Array(2 * n * n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      for (let k = 0; k < n; k++) {
        const ar = a.data[2 * (i * n + k)] as number,
          ai = a.data[2 * (i * n + k) + 1] as number;
        const br = b.data[2 * (k * n + j)] as number,
          bi = b.data[2 * (k * n + j) + 1] as number;
        out[2 * (i * n + j)] = (out[2 * (i * n + j)] as number) + ar * br - ai * bi;
        out[2 * (i * n + j) + 1] = (out[2 * (i * n + j) + 1] as number) + ar * bi + ai * br;
      }
  return out;
}

describe('estimateSampleDelay', () => {
  it('delayed copy: positive lag means ch is late', () => {
    const rnd = lcg(1);
    const s = noiseBuf(300, rnd);
    const ref = s.slice(2 * 20, 2 * 220);
    const ch = s.slice(2 * (20 - 5), 2 * (220 - 5)); // ch[n] = ref[n - 5]
    const r = estimateSampleDelay(ref, ch, 10);
    expect(r.lagSamples).toBe(5);
    expect(r.correlationPeak).toBeGreaterThan(0.95);
    expect(estimateSampleDelay(ch, ref, 10).lagSamples).toBe(-5);
  });
  it('works on Float32 input and zero lag', () => {
    const x = Float32Array.from(noiseBuf(100, lcg(2)));
    const r = estimateSampleDelay(x, x, 4);
    expect(r.lagSamples).toBe(0);
    expect(r.correlationPeak).toBeCloseTo(1, 6);
  });
  it('rejects bad arguments', () => {
    expect(() => estimateSampleDelay(new Float64Array(8), new Float64Array(10), 1)).toThrow(/length/);
    expect(() => estimateSampleDelay(new Float64Array(8), new Float64Array(8), 4)).toThrow(/maxLag/);
    expect(() => estimateSampleDelay(new Float64Array(7), new Float64Array(7), 1)).toThrow(/odd/);
  });
  V.delay.forEach((c, i) => {
    it(`numpy vector ${i}: true lag ${c.trueLag} recovered in noise`, () => {
      const r = estimateSampleDelay(f64(c.ref), f64(c.ch), c.maxLag);
      expect(r.lagSamples).toBe(c.trueLag === 0 ? c.lag : c.trueLag);
      expect(r.lagSamples).toBe(c.lag);
      expect(Math.abs(r.peakToSidelobeDb - c.peakToSidelobeDb)).toBeLessThan(1e-9);
      expect(Math.abs(r.correlationPeak - c.correlationPeak)).toBeLessThan(1e-12);
    });
  });
});

describe('alignChannels', () => {
  it('returns equal-length views with the same instants', () => {
    const rnd = lcg(3);
    const s = noiseBuf(100, rnd);
    const lags = [0, 3, -4];
    const chans = lags.map((l) => {
      const c = new Float64Array(200);
      for (let n = 0; n < 100; n++) {
        const src = n - l;
        if (src >= 0 && src < 100) {
          c[2 * n] = s[2 * src] as number;
          c[2 * n + 1] = s[2 * src + 1] as number;
        }
      }
      return c;
    });
    const al = alignChannels(chans, lags);
    expect(al[0]?.length).toBe(al[1]?.length);
    expect(al[0]?.length).toBe(al[2]?.length);
    expect((al[0]?.length ?? 0) / 2).toBe(100 - 4 - 3);
    expect(maxAbsDiff(al[1] as Float64Array, al[0] as Float64Array)).toBe(0);
    expect(maxAbsDiff(al[2] as Float64Array, al[0] as Float64Array)).toBe(0);
    expect(al[1]?.buffer).toBe(chans[1]?.buffer); // view, not copy
  });
  it('rejects bad input', () => {
    expect(() => alignChannels([new Float64Array(8)], [0, 1])).toThrow(/lags/);
    expect(() => alignChannels([new Float64Array(8), new Float64Array(8)], [0, 4])).toThrow(/overlap/);
    expect(() => alignChannels([new Float64Array(8), new Float64Array(6)], [0, 0])).toThrow(/length/);
    expect(() => alignChannels([new Float64Array(8)], [0.5])).toThrow(/integer/);
  });
});

describe('estimatePhaseOffsets / applyCalibration', () => {
  it('numpy vector: phase, amplitude ratio, coherence', () => {
    const p = V.phase;
    const r = estimatePhaseOffsets(p.channels.map(f64), p.refIndex);
    expect(
      maxAbsDiff(
        r.map((x) => x.phaseRad),
        p.phaseRad,
      ),
    ).toBeLessThan(1e-12);
    expect(
      maxAbsDiff(
        r.map((x) => x.amplitudeRatio),
        p.amplitudeRatio,
      ),
    ).toBeLessThan(1e-12);
    expect(
      maxAbsDiff(
        r.map((x) => x.coherence),
        p.coherence,
      ),
    ).toBeLessThan(1e-12);
    // planted gains recovered within the noise: 20 dB SNR, N=1024 -> well under 0.01 rad / 1 percent
    for (let k = 0; k < 4; k++) {
      const g = { re: p.gains[2 * k] as number, im: p.gains[2 * k + 1] as number };
      const g0 = { re: p.gains[0] as number, im: p.gains[1] as number };
      const rel = Math.atan2(g.im, g.re) - Math.atan2(g0.im, g0.re);
      const d = Math.atan2(Math.sin((r[k]?.phaseRad ?? 0) - rel), Math.cos((r[k]?.phaseRad ?? 0) - rel));
      expect(Math.abs(d)).toBeLessThan(0.02);
      expect(Math.abs((r[k]?.amplitudeRatio ?? 0) / (Math.hypot(g.re, g.im) / Math.hypot(g0.re, g0.im)) - 1)).toBeLessThan(0.02);
    }
  });
  it('property: calibrate then estimate gives zero phase and unit amplitude', () => {
    const chans = V.phase.channels.map(f64);
    const cal = estimatePhaseOffsets(chans, 2);
    const out = applyCalibration(chans, cal);
    const again = estimatePhaseOffsets(out, 2);
    for (const a of again) {
      expect(Math.abs(a.phaseRad)).toBeLessThan(1e-12);
      expect(Math.abs(a.amplitudeRatio - 1)).toBeLessThan(1e-12);
    }
    // calibration is a per-channel complex gain, so coherence with the reference is unchanged
    expect(
      maxAbsDiff(
        again.map((a) => a.coherence),
        cal.map((a) => a.coherence),
      ),
    ).toBeLessThan(1e-12);
  });
  it('perfectly coherent channels give coherence 1; independent noise gives about 0', () => {
    const a = noiseBuf(4000, lcg(5));
    const b = noiseBuf(4000, lcg(6));
    expect(estimatePhaseOffsets([a, a], 0)[1]?.coherence).toBeCloseTo(1, 12);
    expect(estimatePhaseOffsets([a, b], 0)[1]?.coherence).toBeLessThan(0.01);
  });
  it('keeps Float32 type and rejects bad calibration', () => {
    const x = Float32Array.from(noiseBuf(10, lcg(7)));
    const out = applyCalibration([x], [{ phaseRad: 0.3, amplitudeRatio: 2 }]);
    expect(out[0]).toBeInstanceOf(Float32Array);
    expect(() => applyCalibration([x], [{ phaseRad: 0, amplitudeRatio: 0 }])).toThrow(/calibration/);
    expect(() => applyCalibration([x], [])).toThrow(/calibration/);
    expect(() => estimatePhaseOffsets([x], 1)).toThrow(/refIndex/);
  });
});

describe('spatialCovariance', () => {
  it('known values and Hermitian', () => {
    // ch0 = [1, j], ch1 = [j, 1]
    const R = spatialCovariance([Float64Array.of(1, 0, 0, 1), Float64Array.of(0, 1, 1, 0)]);
    // R01 = mean(x0 conj(x1)) = (1 * -j + j * 1)/2 = 0
    expect(maxAbsDiff(R.data, [1, 0, 0, 0, 0, 0, 1, 0])).toBe(0);
    const R2 = spatialCovariance([Float64Array.of(1, 0, 1, 0), Float64Array.of(0, 1, 0, 1)]);
    expect(R2.data[2]).toBeCloseTo(0, 15); // R01 = 1 * conj(j) = -j
    expect(R2.data[3]).toBeCloseTo(-1, 15);
    expect(R2.data[4]).toBeCloseTo(0, 15); // R10 = +j
    expect(R2.data[5]).toBeCloseTo(1, 15);
  });
  it('forward-backward is persymmetric Hermitian', () => {
    const chans = V.doa[1]?.channels.map(f64) ?? [];
    const R = spatialCovariance(chans, { forwardBackward: true });
    const m = R.n;
    for (let i = 0; i < m; i++)
      for (let j = 0; j < m; j++) {
        const a = 2 * (i * m + j),
          b = 2 * ((m - 1 - i) * m + (m - 1 - j)),
          t = 2 * (j * m + i);
        expect(R.data[a]).toBeCloseTo(R.data[t] as number, 14);
        expect(R.data[a + 1]).toBeCloseTo(-(R.data[t + 1] as number), 14);
        expect(R.data[a]).toBeCloseTo(R.data[b] as number, 14);
        expect(R.data[a + 1]).toBeCloseTo(-(R.data[b + 1] as number), 14);
      }
  });
  it('rejects empty and mismatched channels', () => {
    expect(() => spatialCovariance([new Float64Array(0)])).toThrow(/empty/);
    expect(() => spatialCovariance([new Float64Array(4), new Float64Array(6)])).toThrow(/length/);
    expect(() => spatialCovariance(Array.from({ length: 9 }, () => new Float64Array(4)))).toThrow(/channels/);
  });
  for (const c of V.doa) {
    it(`numpy vector ${c.name}`, () => {
      const R = spatialCovariance(c.channels.map(f64), { forwardBackward: c.forwardBackward });
      expect(maxAbsDiff(R.data, c.covariance)).toBeLessThan(1e-12);
    });
  }
});

describe('steering vectors', () => {
  const tone = (): Float64Array => {
    const x = new Float64Array(2 * 64);
    for (let t = 0; t < 64; t++) {
      x[2 * t] = Math.cos(0.37 * t);
      x[2 * t + 1] = Math.sin(0.37 * t);
    }
    return x;
  };
  it('ULA: broadside is all ones; positive theta leads with growing phase', () => {
    expect(Array.from(steeringUla(4, 0.5, 0))).toEqual([1, 0, 1, 0, 1, 0, 1, 0]);
    const a = steeringUla(4, 0.5, rad(30)); // phase per element = pi * sin(30deg) = pi/2
    expect(a[2]).toBeCloseTo(0, 12);
    expect(a[3]).toBeCloseTo(1, 12);
    expect(a[4]).toBeCloseTo(-1, 12);
  });
  it('ULA plane wave: covariance of a synthetic wave matches a a^H', () => {
    const s = tone();
    const th = rad(-35);
    const a = steeringUla(4, 0.5, th);
    const chans = [0, 1, 2, 3].map((k) => {
      const c = new Float64Array(s.length);
      for (let t = 0; t < 64; t++) {
        const sr = s[2 * t] as number,
          si = s[2 * t + 1] as number;
        const ar = a[2 * k] as number,
          ai = a[2 * k + 1] as number;
        c[2 * t] = sr * ar - si * ai;
        c[2 * t + 1] = sr * ai + si * ar;
      }
      return c;
    });
    const R = spatialCovariance(chans);
    const sp = bartlettSpectrum(R, [steeringUla(4, 0.5, th), steeringUla(4, 0.5, 0)]);
    expect(sp[0]).toBeCloseTo(4, 12); // |a^H a|^2 / (a^H a) = M for unit-power source
    expect(sp[1] as number).toBeLessThan(sp[0] as number);
    // delay-and-sum with w = a/M restores the source exactly
    const y = beamform(
      chans,
      a.map((v) => v / 4),
    );
    expect(maxAbsDiff(y, s)).toBeLessThan(1e-12);
  });
  it('UCA: m=4 azimuth 0 gives the element on +x the largest phase; vectors are unit modulus', () => {
    const a = steeringUca(4, 0.5, 0);
    for (let k = 0; k < 4; k++) expect(Math.hypot(a[2 * k] as number, a[2 * k + 1] as number)).toBeCloseTo(1, 12);
    // element 0 at angle 0: phase = 2 pi 0.5 cos 0 = pi; element 2 at pi: phase -pi; elements 1,3 at +-pi/2: 0
    expect(a[0]).toBeCloseTo(-1, 12);
    expect(a[2]).toBeCloseTo(1, 12);
    expect(a[3]).toBeCloseTo(0, 12);
    const b = steeringUca(4, 0.25, 0); // element 0: phase pi/2
    expect(b[0]).toBeCloseTo(0, 12);
    expect(b[1]).toBeCloseTo(1, 12);
  });
  it('UCA plane wave peaks at its azimuth', () => {
    const th = rad(75);
    const a = steeringUca(4, 0.5, th);
    const R: CMatrix = { n: 4, data: new Float64Array(32) };
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) {
        R.data[2 * (i * 4 + j)] = (a[2 * i] as number) * (a[2 * j] as number) + (a[2 * i + 1] as number) * (a[2 * j + 1] as number);
        R.data[2 * (i * 4 + j) + 1] = (a[2 * i + 1] as number) * (a[2 * j] as number) - (a[2 * i] as number) * (a[2 * j + 1] as number);
      }
    const grid = Array.from({ length: 360 }, (_, d) => rad(d));
    const sp = bartlettSpectrum(
      R,
      grid.map((g) => steeringUca(4, 0.5, g)),
    );
    expect(peakAngles(sp, grid, 1)[0]).toBeCloseTo(th, 12);
  });
  it('rejects bad element counts', () => {
    expect(() => steeringUla(0, 0.5, 0)).toThrow(RangeError);
    expect(() => steeringUca(9, 0.5, 0)).toThrow(RangeError);
  });
});

describe('hermitianEigen', () => {
  for (const [i, c] of V.eigen.entries()) {
    it(`numpy eigh case ${i} (n=${c.n})`, () => {
      const A: CMatrix = { n: c.n, data: f64(c.matrix) };
      const { values, vectors } = hermitianEigen(A);
      const scale = Math.max(...c.values.map(Math.abs));
      expect(maxAbsDiff(values, c.values)).toBeLessThan(1e-12 * scale);
      // V^H V = I and A V = V diag(values)
      const n = c.n;
      const vh = new Float64Array(2 * n * n);
      for (let r = 0; r < n; r++)
        for (let q = 0; q < n; q++) {
          vh[2 * (r * n + q)] = vectors.data[2 * (q * n + r)] as number;
          vh[2 * (r * n + q) + 1] = -(vectors.data[2 * (q * n + r) + 1] as number);
        }
      const id = matMul({ n, data: vh }, vectors);
      for (let r = 0; r < n; r++)
        for (let q = 0; q < n; q++) {
          expect(Math.abs((id[2 * (r * n + q)] as number) - (r === q ? 1 : 0))).toBeLessThan(1e-12);
          expect(Math.abs(id[2 * (r * n + q) + 1] as number)).toBeLessThan(1e-12);
        }
      const av = matMul(A, vectors);
      for (let r = 0; r < n; r++)
        for (let q = 0; q < n; q++) {
          expect(
            Math.abs((av[2 * (r * n + q)] as number) - (values[q] as number) * (vectors.data[2 * (r * n + q)] as number)),
          ).toBeLessThan(1e-11 * scale);
          expect(
            Math.abs((av[2 * (r * n + q) + 1] as number) - (values[q] as number) * (vectors.data[2 * (r * n + q) + 1] as number)),
          ).toBeLessThan(1e-11 * scale);
        }
    });
  }
  it('diagonal, zero and 1x1 matrices', () => {
    expect(Array.from(hermitianEigen({ n: 2, data: Float64Array.of(3, 0, 0, 0, 0, 0, 1, 0) }).values)).toEqual([1, 3]);
    expect(Array.from(hermitianEigen({ n: 2, data: new Float64Array(8) }).values)).toEqual([0, 0]);
    expect(Array.from(hermitianEigen({ n: 1, data: Float64Array.of(5, 0) }).values)).toEqual([5]);
    expect(() => hermitianEigen({ n: 9, data: new Float64Array(162) })).toThrow(RangeError);
  });
});

describe('invertComplex', () => {
  it('A A^-1 = I', () => {
    const A: CMatrix = { n: 4, data: f64(V.eigen[1]?.matrix ?? []) };
    const P = matMul(A, invertComplex(A));
    for (let r = 0; r < 4; r++)
      for (let q = 0; q < 4; q++) {
        expect(Math.abs((P[2 * (r * 4 + q)] as number) - (r === q ? 1 : 0))).toBeLessThan(1e-12);
        expect(Math.abs(P[2 * (r * 4 + q) + 1] as number)).toBeLessThan(1e-12);
      }
  });
  it('throws on a singular matrix', () => {
    expect(() => invertComplex({ n: 2, data: new Float64Array(8) })).toThrow(/singular/);
  });
});

describe('spectra vs numpy (Bartlett, Capon, MUSIC)', () => {
  for (const c of V.doa) {
    it(c.name, () => {
      const R: CMatrix = { n: c.m, data: f64(c.covariance) };
      const grid = c.gridDeg.map(rad);
      const A = grid.map((g) => (c.kind === 'ula' ? steeringUla(c.m, c.geometry, g) : steeringUca(c.m, c.geometry, g)));
      const ns = c.anglesDeg.length;
      expect(maxRelDiff(bartlettSpectrum(R, A), c.bartlett)).toBeLessThan(1e-9);
      expect(maxRelDiff(caponSpectrum(R, A, c.loading), c.capon)).toBeLessThan(1e-9);
      expect(maxRelDiff(musicSpectrum(R, A, ns), c.music)).toBeLessThan(1e-9);
      expect(maxAbsDiff(hermitianEigen(R).values, c.eigenvalues)).toBeLessThan(1e-12);
    });
  }
  it('MUSIC and Capon resolve the sources (angles within 2 degrees), Bartlett finds the single source', () => {
    for (const c of V.doa) {
      const R: CMatrix = { n: c.m, data: f64(c.covariance) };
      const A = c.gridDeg.map((g) => (c.kind === 'ula' ? steeringUla(c.m, c.geometry, rad(g)) : steeringUca(c.m, c.geometry, rad(g))));
      const ns = c.anglesDeg.length;
      const truth = [...c.anglesDeg].sort((a, b) => a - b);
      for (const sp of [musicSpectrum(R, A, ns), caponSpectrum(R, A, 1e-3)]) {
        const got = peakAngles(sp, c.gridDeg, ns).sort((a, b) => a - b);
        expect(got).toHaveLength(ns);
        got.forEach((g, i) => {
          expect(Math.abs(g - (truth[i] as number))).toBeLessThanOrEqual(2);
        });
      }
      if (ns === 1)
        expect(Math.abs((peakAngles(bartlettSpectrum(R, A), c.gridDeg, 1)[0] as number) - (truth[0] as number))).toBeLessThanOrEqual(2);
    }
  });
  it('ULA front-back ambiguity: theta and 180 - theta are the same vector', () => {
    const a = steeringUla(4, 0.5, rad(20));
    const b = steeringUla(4, 0.5, Math.PI - rad(20));
    expect(maxAbsDiff(a, b)).toBeLessThan(1e-12);
  });
  it('argument checks', () => {
    const R: CMatrix = { n: 4, data: new Float64Array(32) };
    expect(() => bartlettSpectrum(R, [new Float64Array(6)])).toThrow(/steering/);
    expect(() => musicSpectrum(R, [new Float64Array(8)], 4)).toThrow(/nSources/);
    expect(() => musicSpectrum(R, [new Float64Array(8)], 0)).toThrow(/nSources/);
    expect(() => caponSpectrum(R, [new Float64Array(8)], -1)).toThrow(/diagonalLoading/);
  });
});

describe('peakAngles', () => {
  it('orders by height, handles ends, plateaus and short results', () => {
    const grid = [0, 1, 2, 3, 4, 5, 6];
    expect(peakAngles([1, 3, 1, 5, 1, 2, 2], grid, 2)).toEqual([3, 1]);
    expect(peakAngles([9, 1, 1, 1, 1, 1, 8], grid, 5)).toEqual([0, 6]);
    expect(peakAngles([1, 1, 1], [0, 1, 2], 2)).toEqual([0]); // flat: only the first point beats its (absent) left side
    expect(() => peakAngles([1, 2], [0], 1)).toThrow(/grid/);
  });
});

describe('beamform', () => {
  it('weights are conjugated (y = w^H x) and lengths are checked', () => {
    const x0 = Float64Array.of(1, 0);
    const x1 = Float64Array.of(0, 1);
    // w = [1, j]: y = 1*x0 + conj(j) x1 = 1 + (-j)(j) = 2
    const y = beamform([x0, x1], Float64Array.of(1, 0, 0, 1));
    expect(Array.from(y)).toEqual([2, 0]);
    expect(() => beamform([x0, x1], new Float64Array(2))).toThrow(/weights/);
    expect(() => beamform([x0, new Float64Array(4)], new Float64Array(4))).toThrow(/length/);
  });
  it('steered beamformer gains M on its own angle power and rejects a far-off angle, UCA', () => {
    const rnd = lcg(11);
    const s = noiseBuf(512, rnd);
    const th = rad(60);
    const a = steeringUca(4, 0.5, th);
    const chans = [0, 1, 2, 3].map((k) => {
      const c = new Float64Array(s.length);
      for (let t = 0; t < 512; t++) {
        c[2 * t] = (s[2 * t] as number) * (a[2 * k] as number) - (s[2 * t + 1] as number) * (a[2 * k + 1] as number);
        c[2 * t + 1] = (s[2 * t] as number) * (a[2 * k + 1] as number) + (s[2 * t + 1] as number) * (a[2 * k] as number);
      }
      return c;
    });
    const power = (y: ArrayLike<number>): number => Array.from(y).reduce((p, v) => p + v * v, 0) / (y.length / 2);
    const on = beamform(
      chans,
      a.map((v) => v / 4),
    );
    const off = beamform(
      chans,
      steeringUca(4, 0.5, rad(240)).map((v) => v / 4),
    );
    expect(power(on)).toBeCloseTo(power(s), 10);
    expect(power(off)).toBeLessThan(0.6 * power(s));
  });
});
