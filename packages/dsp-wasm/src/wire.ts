import { DspError, type EndReport, type SegmentReason, type SegmentRecord, type StreamEvent } from '@rftk/dsp-types';

/**
 * Fixed-width codec shared by the WASM and Node-addon wrappers; the Rust side is crates/rftk-dsp/src/wire.rs.
 * Events go in as 4 u64 words each, segment records / counters / end report come out as u64 words.
 */
export const EVENT_WORDS = 4;
export const SEGMENT_WORDS = 32;
export const COUNTER_WORDS = 10;
export const END_WORDS = 4;
export const SPECTRUM_META_WORDS = 8;
export const MAX_EVENTS = 64;

const KNOWN_CAUSE = ['overrun', 'usb-drop', 'file-gap', 'ring-overflow'] as const;
const UNKNOWN_CAUSE = ['overrun', 'usb-drop', 'ring-overflow', 'unknown'] as const;
const REASONS: SegmentReason[] = ['start', 'known-loss', 'unknown-loss', 'seek', 'retune', 'gain-change'];
const KINDS = ['loss', 'loss', 'seek', 'retune', 'gain-change', 'rate-change', 'end'] as const;

const f64bits = (v: number): bigint => {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, v, true);
  return b.getBigUint64(0, true);
};
const bitsF64 = (v: bigint): number => {
  const b = new DataView(new ArrayBuffer(8));
  b.setBigUint64(0, v, true);
  return b.getFloat64(0, true);
};
const u64 = (v: bigint, what: string): bigint => {
  if (v < 0n || v > 0xffff_ffff_ffff_ffffn) throw new DspError('MalformedFrame', `${what} outside u64`);
  return v;
};

/** Encodes events as little-endian u64 words (EVENT_WORDS each). */
export function encodeEvents(events: readonly StreamEvent[]): BigUint64Array {
  if (events.length > MAX_EVENTS)
    throw new DspError('ResourceLimitExceeded', `${events.length} events in one frame; the limit is ${MAX_EVENTS}`);
  const w = new BigUint64Array(events.length * EVENT_WORDS);
  events.forEach((e, i) => {
    const o = i * EVENT_WORDS;
    switch (e.kind) {
      case 'loss':
        if (e.count === 'known') {
          const c = KNOWN_CAUSE.indexOf(e.cause as (typeof KNOWN_CAUSE)[number]);
          if (c < 0) throw new DspError('MalformedFrame', `unknown loss cause '${e.cause}'`);
          w.set([0n, u64(e.lostSamples, 'lostSamples'), BigInt(c), 0n], o);
        } else {
          const c = UNKNOWN_CAUSE.indexOf(e.cause);
          if (c < 0) throw new DspError('MalformedFrame', `unknown loss cause '${e.cause}'`);
          w.set(
            [
              1n,
              BigInt(c),
              e.minLostSamples === undefined ? 0n : 1n,
              e.minLostSamples === undefined ? 0n : u64(e.minLostSamples, 'minLostSamples'),
            ],
            o,
          );
        }
        break;
      case 'seek':
        w.set([2n, u64(e.toSample, 'toSample'), e.indexAuthoritative ? 1n : 0n, 0n], o);
        break;
      case 'retune':
        w.set([3n, e.centerFrequencyHz === null ? 0n : 1n, e.centerFrequencyHz === null ? 0n : f64bits(e.centerFrequencyHz), 0n], o);
        break;
      case 'gain-change':
        w.set([4n, 0n, 0n, 0n], o);
        break;
      case 'rate-change':
        w.set([5n, f64bits(e.sampleRateHz), 0n, 0n], o);
        break;
      case 'end':
        w.set([6n, 0n, 0n, 0n], o);
        break;
    }
  });
  return w;
}

/** A segment record as the wire carries it: events are kinds only (the host already holds the full events). */
export interface WireSegment extends Omit<SegmentRecord, 'events'> {
  readonly eventKinds: string[];
}

export function decodeSegment(w: BigUint64Array, at = 0): WireSegment {
  const g = (i: number): bigint => w[at + i]!;
  const n = Number(g(14));
  const eventKinds: string[] = [];
  for (let i = 0; i < Math.min(n, 16); i++) eventKinds.push(KINDS[Number(g(15 + i))]!);
  return {
    segment: Number(g(0)),
    reason: REASONS[Number(g(1))]!,
    startSample: g(2),
    ncoAnchor: g(3) === 1n ? 'index' : 'phase0',
    centerFrequencyHz: g(4) === 1n ? bitsF64(g(5)) : null,
    firstOutputSample: g(6),
    firstValidOutputSample: g(7),
    firstValidSpectrumSample: g(8) === 1n ? g(9) : null,
    discarded: { spectra: Number(g(10)), fftFrames: Number(g(11)), windowSamples: Number(g(12)), inputSamples: g(13) },
    eventKinds,
  };
}

export interface WireCounters {
  framesProcessed: bigint;
  samplesProcessed: bigint;
  firstSample: bigint | null;
  nextSample: bigint | null;
  discontinuities: bigint;
  lostSamplesKnown: bigint;
  unknownLossEvents: bigint;
  spectraEmitted: bigint;
}
export function decodeCounters(w: BigUint64Array): WireCounters {
  return {
    framesProcessed: w[0]!,
    samplesProcessed: w[1]!,
    firstSample: w[2] === 1n ? w[3]! : null,
    nextSample: w[4] === 1n ? w[5]! : null,
    discontinuities: w[6]!,
    lostSamplesKnown: w[7]!,
    unknownLossEvents: w[8]!,
    spectraEmitted: w[9]!,
  };
}
export function decodeEnd(w: BigUint64Array): EndReport | null {
  return w[0] === 1n
    ? { policy: 'discard', discardedFftFrames: Number(w[1]!), discardedWindowSamples: Number(w[2]!), discardedInputSamples: w[3]! }
    : null;
}
export const wordsOf = (b: Uint8Array): BigUint64Array =>
  new BigUint64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
export const bitsToF64 = bitsF64;
