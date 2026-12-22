import { type ComplexBuffer, checkChannels, emptyLike } from './types.js';

/**
 * Narrowband beamformer y[n] = w^H x[n] = sum_k conj(w_k) x_k[n]. weights: interleaved Float64Array, length 2M.
 * For delay-and-sum towards theta use w = a(theta) / M; a signal from theta then comes out with unit gain and phase 0.
 * Output is interleaved, the type of channels[0].
 */
export function beamform(channels: readonly ComplexBuffer[], weights: Float64Array): ComplexBuffer {
  const n = checkChannels(channels);
  if (weights.length !== 2 * channels.length) throw new RangeError(`weights length ${weights.length}, expected ${2 * channels.length}`);
  const first = channels[0] as ComplexBuffer;
  const out = emptyLike(first, first.length);
  for (let t = 0; t < n; t++) {
    let re = 0;
    let im = 0;
    for (let k = 0; k < channels.length; k++) {
      const x = channels[k] as ComplexBuffer;
      const wr = weights[2 * k] as number;
      const wi = weights[2 * k + 1] as number;
      const xr = x[2 * t] as number;
      const xi = x[2 * t + 1] as number;
      re += wr * xr + wi * xi;
      im += wr * xi - wi * xr;
    }
    out[2 * t] = re;
    out[2 * t + 1] = im;
  }
  return out;
}
