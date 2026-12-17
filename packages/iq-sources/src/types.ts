/**
 * Source-side contract (API.md 2.1 to 2.3). These types are kept here until the API owner moves them into @rftk/dsp-types:
 * dsp-types today carries only the frame, event and phase 1 stream-info subset.
 */
import type { DspError, Hz, IqFormat, IqFrame, IqStreamInfo } from '@rftk/dsp-types';

export type HardwareSettings = Readonly<Record<string, number | string | boolean>>;

export interface SourceCapabilities {
  readonly live: boolean;
  readonly seekable: boolean;
  readonly retunable: boolean;
  readonly finite: boolean;
  readonly exactLossCounts: boolean;
}

/** One SigMF captures segment as read; the three clocks stay separate (see `SigmfSegment`). */
export interface SourceProvenance {
  readonly kind: 'synthetic' | 'raw-file' | 'sigmf' | 'hackrf-webusb' | 'rtlsdr-webusb';
  /** Free text copied from the producer; never read by the DSP. */
  readonly meta?: Readonly<Record<string, string>>;
  /** True when a value was filled in from another segment (SigMF `inheritCaptureFields`). */
  readonly inferred?: boolean;
  readonly sigmfVersion?: string;
  /** Segments whose `core:datetime` disagrees with the sample-index step by more than one sample period (ns). */
  readonly clockMismatchNs?: ReadonlyArray<{ segment: number; ns: bigint }>;
  readonly extensions?: readonly unknown[];
}

export interface SourceInfo extends IqStreamInfo {
  readonly centerFrequencyKnown: boolean;
  /** Wall-clock (UTC ns) of absolute stream index 0, only if the source can state it. Never invented. */
  readonly originNs?: bigint;
  readonly calibration: { readonly state: 'uncalibrated' };
  readonly hardware?: HardwareSettings;
  readonly capabilities: SourceCapabilities;
  readonly provenance: SourceProvenance;
}

export type PushResult = { accepted: number; droppedSamples: bigint };
export interface IqSink {
  push(frame: IqFrame): PushResult;
  readonly pressure: 'ok' | 'slow' | 'full';
  whenReady(): Promise<void>;
  fail(error: DspError): void;
}
export interface SourceStats {
  framesOut: bigint;
  samplesOut: bigint;
  samplesLost: bigint;
  deviceOverruns: bigint;
  /** Bytes of an incomplete trailing IQ pair that were dropped under `allowTruncated` (never turned into a sample). */
  truncatedBytes: bigint;
}
export interface IqSource {
  readonly info: SourceInfo;
  start(sink: IqSink): Promise<void>;
  stop(): Promise<void>;
  dispose(): Promise<void>;
  seek?(sample: bigint): Promise<void>;
  retune?(centerFrequencyHz: Hz): Promise<void>;
  setSampleRate?(hz: Hz): Promise<void>;
  readonly stats: SourceStats;
  /** Resolves when the source has delivered its `end` frame (or failed). Not part of the API.md interface. */
  readonly completed: Promise<void>;
}

export interface RawFileOptions {
  format: IqFormat;
  sampleRateHz: Hz;
  /** Omitted or null: unknown, flagged, never 0. */
  centerFrequencyHz?: Hz | null;
}
export type { Hz, IqFormat };
