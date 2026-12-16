/**
 * Backend-dispatched signal measurements (Experimental): tone phase, AM, FM, discontinuities, digital receiver and QPSK carrier.
 * `ts` runs packages/dsp/src/measurements.ts; `wasm`, `wasm-simd` and `native` run the Rust crate through `measure(kind, iq, params)`.
 * All frequencies are cycles per sample; multiply by the sample rate for hertz.
 */
import type { BackendId } from '@rftk/dsp-types';
import { DspError } from '@rftk/dsp-types';
import { registeredBackend } from './backends/registry.js';
import { getWasmBackend } from './backends/wasm.js';
import {
  type AmMeasurement,
  type DigitalConfig,
  type DigitalMeasurement,
  type FmMeasurement,
  type Jump,
  MEASURE_KIND,
  measureFlat,
  packDigitalConfig,
} from './measurements.js';

type MeasuringImpl = { measure(kind: number, iq: Float32Array, params: Float64Array): Float64Array };

/** Raw entry point: runs `kind` on `backend` and returns the flat result vector (layouts: crates/rftk-dsp/src/measure.rs). */
export function measureSignal(backend: BackendId, kind: number, iq: Float32Array, params: ArrayLike<number> = []): Float64Array {
  if (backend === 'ts') return measureFlat(kind, iq, params);
  const impl = (backend === 'native' ? registeredBackend('native')?.impl : getWasmBackend(backend)) as MeasuringImpl | undefined;
  if (!impl) throw new DspError('BackendUnavailable', `backend '${backend}' is not loaded`);
  return impl.measure(kind, iq, Float64Array.from(params));
}

export function measureTonePhase(backend: BackendId, iq: Float32Array): { freqCps: number; amplitude: number; phaseRad: number } {
  const v = measureSignal(backend, MEASURE_KIND.tonePhase, iq);
  return { freqCps: v[0] as number, amplitude: v[1] as number, phaseRad: v[2] as number };
}

export function measureAm(backend: BackendId, iq: Float32Array): AmMeasurement {
  const v = measureSignal(backend, MEASURE_KIND.am, iq);
  return {
    carrierCps: v[0] as number,
    carrierDbfs: v[1] as number,
    modIndex: v[2] as number,
    modFreqCps: v[3] as number,
    sidebandDbc: v[4] as number,
  };
}

/**
 * FM measurement of a constant-envelope signal (see `fm` in measurements.ts). Single-tone estimator: on multiplex broadcast FM it
 * measures the dominant tone, normally the 19 kHz stereo pilot, so the deviation it returns is the pilot deviation, not the
 * station peak deviation.
 */
export function measureFm(backend: BackendId, iq: Float32Array): FmMeasurement {
  const v = measureSignal(backend, MEASURE_KIND.fm, iq);
  return {
    carrierCps: v[0] as number,
    modFreqCps: v[1] as number,
    peakDeviationCps: v[2] as number,
    beta: v[3] as number,
    linesDbfs: Array.from(v.subarray(4, 15)),
  };
}

export function measureJumps(backend: BackendId, iq: Float32Array, thresholdRad = 0): Jump[] {
  const v = measureSignal(backend, MEASURE_KIND.jumps, iq, [thresholdRad]);
  const n = v[0] as number;
  return Array.from({ length: n }, (_, i) => ({ index: v[1 + i] as number, stepRad: v[1 + n + i] as number }));
}

export function measureDigital(backend: BackendId, iq: Float32Array, cfg: DigitalConfig): DigitalMeasurement {
  const v = measureSignal(backend, MEASURE_KIND.digital, iq, packDigitalConfig(cfg));
  return {
    symbolRateCps: v[0] as number,
    nSymbols: v[1] as number,
    evmRms: v[2] as number,
    bitErrors: v[3] as number,
    ber: v[4] as number,
  };
}

export function measureQpskCarrier(backend: BackendId, iq: Float32Array, cfg: DigitalConfig): { freqCps: number; phaseOffsetRad: number } {
  const v = measureSignal(backend, MEASURE_KIND.qpskCarrier, iq, packDigitalConfig(cfg));
  return { freqCps: v[0] as number, phaseOffsetRad: v[1] as number };
}
