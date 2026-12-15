import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DspError, type HardwareSettings, IQ_FORMATS, type IqData, type IqFormat, type IqFrame, type IqStreamInfo } from '@rftk/dsp-types';
import type { Source, SourceIdentity } from '../api/source.js';
import { bytesPerComplex, type Cut, framesFromCuts } from './memory.js';

/** Node only: import from `@rftk/dsp/fixture`, not from the package root, so the root stays usable in a browser Worker. */
export const FIXTURE_SCHEMA = 'rftk-dsp-fixture/1';

/** Sidecar JSON next to a raw interleaved IQ file (little-endian, no header). */
export interface FixtureSidecar {
  schema: typeof FIXTURE_SCHEMA;
  format: IqFormat;
  sampleRateHz: number;
  /** null = the recording does not say. Never guessed. */
  centerFrequencyHz: number | null;
  /** Stream index of the first sample, a decimal string (u64). Default "0". */
  startSample?: string;
  label?: string;
  /** SHA-256 of the raw file; verified on open when present. */
  sha256?: string;
  /** Losses the recording itself records: at file sample `atSample` the stream index jumps by `lostSamples`. */
  gaps?: Array<{ atSample: string; lostSamples: string; cause?: 'file-gap' }>;
  identity?: { device?: string; serial?: string; hardware?: HardwareSettings };
}

const bad = (m: string) => new DspError('SourceFailed', m);

function typed(format: IqFormat, bytes: Uint8Array): IqData {
  // copy into an aligned buffer; the file is little-endian and so is every platform this runs on
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  switch (format) {
    case 'cf32':
      return new Float32Array(ab);
    case 'cs16':
      return new Int16Array(ab);
    case 'cs8':
      return new Int8Array(ab);
    case 'cu8':
      return new Uint8Array(ab);
  }
}

export interface FixtureOptions {
  readonly frameSamples?: number;
  readonly sidecarPath?: string;
}

/** Recorded-fixture reader: a raw interleaved file plus a sidecar JSON. The input hash is computed from the file bytes. */
export class FixtureSource implements Source {
  readonly info: IqStreamInfo;
  readonly identity: SourceIdentity;
  readonly inputSha256: string;
  private constructor(
    private readonly data: IqData,
    private readonly startSample: bigint,
    private readonly cuts: Cut[],
    private readonly frameSamples: number,
    info: IqStreamInfo,
    identity: SourceIdentity,
    sha: string,
  ) {
    this.info = info;
    this.identity = identity;
    this.inputSha256 = sha;
  }

  get samples(): number {
    return this.data.length / 2;
  }

  static async open(rawPath: string, options: FixtureOptions = {}): Promise<FixtureSource> {
    const sidecarPath = options.sidecarPath ?? `${rawPath.replace(/\.[^./\\]+$/, '')}.json`;
    let side: FixtureSidecar;
    try {
      side = JSON.parse(await readFile(sidecarPath, 'utf8')) as FixtureSidecar;
    } catch (e) {
      throw bad(`cannot read sidecar ${sidecarPath}: ${(e as Error).message}`);
    }
    if (side.schema !== FIXTURE_SCHEMA) throw bad(`sidecar schema must be ${FIXTURE_SCHEMA}`);
    if (!IQ_FORMATS.includes(side.format))
      throw new DspError('UnsupportedFormat', `unsupported IQ format '${String(side.format)}' in sidecar`);
    if (typeof side.sampleRateHz !== 'number' || !(side.sampleRateHz > 0)) throw bad('sidecar sampleRateHz must be a positive number');
    if (side.centerFrequencyHz !== null && typeof side.centerFrequencyHz !== 'number')
      throw bad('sidecar centerFrequencyHz must be a number or null');
    let bytes: Uint8Array;
    try {
      bytes = await readFile(rawPath);
    } catch (e) {
      throw bad(`cannot read ${rawPath}: ${(e as Error).message}`);
    }
    const step = bytesPerComplex(side.format);
    if (bytes.length === 0 || bytes.length % step !== 0)
      throw bad(`file size ${bytes.length} is not a whole number of ${side.format} samples`);
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (side.sha256 !== undefined && side.sha256.toLowerCase() !== sha)
      throw bad(`file hash ${sha} does not match the sidecar hash ${side.sha256}`);
    const total = bytes.length / step;
    const cuts: Cut[] = [];
    for (const g of side.gaps ?? []) {
      if (!/^[0-9]+$/.test(g.atSample) || !/^[0-9]+$/.test(g.lostSamples))
        throw bad('sidecar gaps need decimal-string atSample and lostSamples');
      const at = Number(g.atSample);
      if (at <= 0 || at >= total) throw bad(`sidecar gap at ${g.atSample} is outside the file`);
      cuts.push({
        at,
        skip: BigInt(g.lostSamples),
        events: [{ kind: 'loss', count: 'known', lostSamples: BigInt(g.lostSamples), cause: 'file-gap' }],
      });
    }
    const start =
      side.startSample === undefined
        ? 0n
        : /^[0-9]+$/.test(side.startSample)
          ? BigInt(side.startSample)
          : (() => {
              throw bad('sidecar startSample must be a decimal string');
            })();
    const info: IqStreamInfo = {
      format: side.format,
      sampleRateHz: side.sampleRateHz,
      centerFrequencyHz: side.centerFrequencyHz,
      ...(side.label ? { label: side.label } : {}),
    };
    const identity: SourceIdentity = { adapter: 'fixture', ...side.identity };
    return new FixtureSource(typed(side.format, bytes), start, cuts, options.frameSamples ?? 1000, info, identity, sha);
  }

  frames(signal?: AbortSignal): AsyncIterable<IqFrame> {
    return framesFromCuts(this.data, this.startSample, this.frameSamples, this.cuts, signal);
  }
}

/** Writes `data` and its sidecar; returns the sidecar that was written. */
export async function writeFixture(
  rawPath: string,
  data: IqData,
  side: Omit<FixtureSidecar, 'schema' | 'sha256'>,
): Promise<FixtureSidecar> {
  const { writeFile } = await import('node:fs/promises');
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  await writeFile(rawPath, bytes);
  const full: FixtureSidecar = { schema: FIXTURE_SCHEMA, ...side, sha256: createHash('sha256').update(bytes).digest('hex') };
  await writeFile(`${rawPath.replace(/\.[^./\\]+$/, '')}.json`, `${JSON.stringify(full, null, 2)}\n`);
  return full;
}
