import type { HardwareSettings, IqFrame, IqStreamInfo } from '@rftk/dsp-types';

/** What the adapter knows about the device. Adapters supply identity and gain; they never supply calibration. */
export interface SourceIdentity {
  /** Adapter or reader kind, for example 'memory', 'synthetic' or 'fixture'. */
  readonly adapter: string;
  readonly device?: string;
  readonly serial?: string;
  /** Gain and tuner settings in effect at the start of the stream. Absent means the adapter does not know them. */
  readonly hardware?: HardwareSettings;
}

/**
 * The smallest source the receiver needs. `frames()` starts from the beginning every time it is called, so one source can feed
 * repeated starts, and two sources with the same `info` can be swapped without touching the graph. A source honours `signal`
 * by ending its iteration; it never invents samples, loss counts or timestamps.
 */
export interface Source {
  readonly info: IqStreamInfo;
  readonly identity: SourceIdentity;
  /** SHA-256 (hex) of the wire bytes the source will deliver, when the source can state it. */
  readonly inputSha256?: string;
  frames(signal?: AbortSignal): AsyncIterable<IqFrame>;
}
