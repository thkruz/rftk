import { DspError, IQ_FORMATS, type IqFormat } from '@rftk/dsp-types';
import { type ByteSource, toByteSource } from './bytes.js';
import { bytesPerSample, decodeBytes } from './format.js';
import { type Plan, RunSource } from './pump.js';
import type { RawFileOptions, SourceInfo } from './types.js';

export interface FileSourceOptions extends RawFileOptions {
  frameSamples?: number;
  loop?: boolean;
  /** Drop an incomplete trailing IQ pair (counted in stats.truncatedBytes) instead of failing. Default false. */
  allowTruncated?: boolean;
}

export function checkRate(hz: unknown): number {
  if (typeof hz !== 'number' || !Number.isFinite(hz) || hz <= 0)
    throw new DspError('InvalidParameter', 'sampleRateHz must be a positive finite number');
  return hz;
}
export function checkCentre(hz: unknown): number | null {
  if (hz === undefined || hz === null) return null;
  if (typeof hz !== 'number' || !Number.isFinite(hz))
    throw new DspError('InvalidParameter', 'centerFrequencyHz must be a finite number or null');
  return hz;
}

/**
 * Header-less IQ file. Everything the file does not say comes from `opts`; an omitted centre is unknown (null), never 0.
 * Stream index 0 is the first sample in the file. A trailing incomplete IQ pair fails the run before any frame is pushed.
 */
export function createFileSource(input: string | URL | Blob | Uint8Array | ByteSource, opts?: FileSourceOptions): RunSource {
  if (opts === undefined)
    throw new DspError('InvalidParameter', 'a raw file has no header: RawFileOptions (format, sampleRateHz) are required');
  if (!IQ_FORMATS.includes(opts.format as IqFormat)) throw new DspError('UnsupportedFormat', `unsupported format ${String(opts.format)}`);
  const centre = checkCentre(opts.centerFrequencyHz);
  const rate = checkRate(opts.sampleRateHz);
  const reader = toByteSource(input);
  const bps = bytesPerSample(opts.format);
  const info: SourceInfo = {
    format: opts.format,
    sampleRateHz: rate,
    centerFrequencyHz: centre,
    centerFrequencyKnown: centre !== null,
    calibration: { state: 'uncalibrated' },
    capabilities: { live: false, seekable: true, retunable: false, finite: true, exactLossCounts: true },
    provenance: { kind: 'raw-file' },
  };
  return new RunSource({
    info,
    format: opts.format,
    frameSamples: opts.frameSamples ?? 4096,
    ...(opts.loop !== undefined ? { loop: opts.loop } : {}),
    async plan(): Promise<Plan> {
      const size = await reader.size();
      const whole = Math.floor(size / bps);
      const rem = size - whole * bps;
      if (rem !== 0 && opts.allowTruncated !== true)
        throw new DspError('SourceFailed', `truncated IQ pair: ${rem} trailing byte(s) after ${whole} whole samples`);
      return { runs: whole === 0 ? [] : [{ firstIndex: 0n, dataPos: 0, count: whole, centre, before: [] }], truncatedBytes: BigInt(rem) };
    },
    async produce(run, off, n) {
      const bytes = await reader.read((run.dataPos + off) * bps, n * bps);
      if (bytes.length !== n * bps) throw new DspError('SourceFailed', 'file ended before the expected sample count');
      return decodeBytes(opts.format, bytes);
    },
    close: () => reader.close(),
  });
}
