import { type CMatrix, type ComplexBuffer, checkChannels } from './types.js';

export interface CovarianceOptions {
  /** Forward-backward averaging, R_fb = (R + J conj(R) J) / 2 with J the exchange matrix. Valid for a ULA only. */
  forwardBackward?: boolean;
}

/**
 * Sample covariance R = (1/N) sum_n x[n] x[n]^H, x[n] = [ch0[n], ..., ch(M-1)[n]]^T. Hermitian, M x M.
 * No mean removal. Throws on empty or mismatched channels.
 */
export function spatialCovariance(channels: readonly ComplexBuffer[], opts: CovarianceOptions = {}): CMatrix {
  const n = checkChannels(channels);
  if (n === 0) throw new RangeError('channels are empty');
  const m = channels.length;
  const d = new Float64Array(2 * m * m);
  for (let i = 0; i < m; i++) {
    const xi = channels[i] as ComplexBuffer;
    for (let j = i; j < m; j++) {
      const xj = channels[j] as ComplexBuffer;
      let re = 0;
      let im = 0;
      for (let t = 0; t < n; t++) {
        const ar = xi[2 * t] as number;
        const ai = xi[2 * t + 1] as number;
        const br = xj[2 * t] as number;
        const bi = xj[2 * t + 1] as number;
        re += ar * br + ai * bi;
        im += ai * br - ar * bi;
      }
      re /= n;
      im /= n;
      d[2 * (i * m + j)] = re;
      d[2 * (i * m + j) + 1] = im;
      d[2 * (j * m + i)] = re;
      d[2 * (j * m + i) + 1] = i === j ? 0 : -im;
    }
  }
  if (opts.forwardBackward) {
    const out = new Float64Array(d.length);
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) {
        const o = 2 * (i * m + j);
        const b = 2 * ((m - 1 - i) * m + (m - 1 - j));
        out[o] = 0.5 * ((d[o] as number) + (d[b] as number));
        out[o + 1] = 0.5 * ((d[o + 1] as number) - (d[b + 1] as number));
      }
    }
    return { n: m, data: out };
  }
  return { n: m, data: d };
}
