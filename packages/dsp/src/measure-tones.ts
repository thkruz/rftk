/** Production tone-frequency measurement: dispatches the joint-ml estimator to the chosen backend and reports its name. */
import type { BackendId } from '@rftk/dsp-types';
import { DspError } from '@rftk/dsp-types';
import { registeredBackend } from './backends/registry.js';
import { getWasmBackend } from './backends/wasm.js';
import { estimateTones, type ToneEstimate, unpackEstimate } from './estimator.js';

export interface ToneMeasurement {
  /** Estimator that produced the numbers; recorded with every result so a baseline (centroid) run is never mistaken for it. */
  estimator: 'joint-ml';
  backend: BackendId;
  /** Hz, ascending. */
  freqsHz: number[];
  /** Tone power in dBFS, 20 log10 |a| of the fitted complex amplitude. */
  powersDbfs: number[];
  converged: boolean;
  iterations: number;
}

type EstimatingImpl = { estimateTones(iq: Float32Array, count: number): Float64Array };

/** Runs the estimator on `backend` over interleaved full-scale f32 IQ. WASM and native run the Rust implementation. */
export function measureToneFrequencies(backend: BackendId, iq: Float32Array, count: number, sampleRateHz: number): ToneMeasurement {
  if (!(sampleRateHz > 0) || !Number.isFinite(sampleRateHz))
    throw new DspError('InvalidParameter', 'sampleRateHz must be positive and finite');
  let est: ToneEstimate;
  if (backend === 'ts') est = estimateTones(iq, count);
  else {
    const impl = (backend === 'native' ? registeredBackend('native')?.impl : getWasmBackend(backend)) as EstimatingImpl | undefined;
    if (!impl) throw new DspError('BackendUnavailable', `backend '${backend}' is not loaded`);
    est = unpackEstimate(impl.estimateTones(iq, count), count);
  }
  return {
    estimator: est.estimator,
    backend,
    freqsHz: Array.from(est.freqsCyclesPerSample, (f) => f * sampleRateHz),
    powersDbfs: Array.from(est.ampRe, (re, i) => 20 * Math.log10(Math.hypot(re, est.ampIm[i] as number))),
    converged: est.converged,
    iterations: est.iterations,
  };
}
