import { DspError, type IqFrame } from '@rftk/dsp-types';
import type { IqSink, IqSource } from '../src/index.js';

export interface Collected {
  frames: IqFrame[];
  error: DspError | null;
  /** Concatenated data of every non-end frame. */
  samples(): number[];
  events(): string[];
}
/** A sink that copies every frame (the pump may reuse buffers) and never applies backpressure. */
export function collector(): IqSink & Collected {
  const frames: IqFrame[] = [];
  const sink = {
    frames,
    error: null as DspError | null,
    pressure: 'ok' as const,
    whenReady: async () => {},
    fail(e: DspError) {
      sink.error = e;
    },
    push(f: IqFrame) {
      frames.push({ ...f, data: f.data.slice() as IqFrame['data'] });
      return { accepted: f.count, droppedSamples: 0n };
    },
    samples: () => frames.flatMap((f) => Array.from(f.data)),
    events: () => frames.flatMap((f) => (f.events ?? []).map((e) => e.kind)),
  };
  return sink;
}

export async function drain(src: IqSource): Promise<IqSink & Collected> {
  const c = collector();
  await src.start(c);
  await src.completed;
  return c;
}

export const code = async (fn: () => unknown): Promise<string> => {
  try {
    await fn();
  } catch (e) {
    if (e instanceof DspError) return e.code;
    throw e;
  }
  return 'no error';
};

/** Interleaved cu8 bytes for samples 0..n-1: I = 2k, Q = 2k+1 (mod 256). */
export const cu8Ramp = (n: number, from = 0): Uint8Array => Uint8Array.from({ length: 2 * n }, (_, i) => (2 * from + i) % 256);
