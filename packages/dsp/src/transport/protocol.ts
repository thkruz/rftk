import type { IqFormat } from '@rftk/dsp-types';

export type TransportMode = 'sab' | 'transfer';
export type WasmVariantId = 'wasm' | 'wasm-simd';

export interface PipelineInit {
  format: IqFormat;
  sampleRateHz: number;
  mixHz: number;
  taps: number[];
  decimation: number;
  fftSize: number;
  window: 'rect' | 'hann' | 'blackman-harris-4';
  averages: number;
  maxFrameBytes: number;
}
export interface WorkerInit {
  mode: TransportMode;
  variant: WasmVariantId;
  wasmBytes: ArrayBuffer;
  expectedSha256?: string;
  pipeline: PipelineInit;
  ring?: SharedArrayBuffer;
  /** Fault injection for tests: per-frame delay in the worker, and skipping the post of every Nth output (its outSeq is still used). */
  debug?: { delayMs?: number; skipOutputEvery?: number; crashAfterFrames?: number };
}

export type ToWorker =
  | { type: 'init'; init: WorkerInit }
  | { type: 'iq'; id: number; buf: ArrayBuffer; bytes: number; start: string; samples: number }
  | { type: 'stop' }
  | { type: 'abort' };

export interface SpectrumMsg {
  type: 'spectrum';
  outSeq: number;
  segment: string;
  first: string;
  last: string;
  framesAveraged: number;
  dbfs: ArrayBuffer;
}
export type FromWorker =
  | { type: 'ready'; abi: number; variant: string; simd: boolean; buildInfo: string; sha256: string; isolated: boolean }
  | { type: 'init-error'; code: string; message: string }
  | SpectrumMsg
  | { type: 'recycle'; id: number; buf: ArrayBuffer }
  | { type: 'stopped'; reason: 'stop' | 'abort' | 'closed' | 'error'; processedFrames: number; processedSamples: string; message?: string }
  | { type: 'error'; code: string; message: string };

/** The part of Worker / worker_threads.Worker the client uses. */
export interface WorkerLike {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  // biome-ignore lint/suspicious/noConfusingVoidType: public interface return type; undefined would reject existing void implementers
  terminate(): void | Promise<unknown>;
  onmessage: ((ev: { data: FromWorker }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
