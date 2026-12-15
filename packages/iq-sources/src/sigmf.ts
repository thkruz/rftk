/** SigMF v1.2.6 reader (reading only). The key-by-key mapping is API.md section 2.3, revision 2. */
import { DspError, type Hz, IQ_FORMATS, type IqFormat, type StreamEvent } from '@rftk/dsp-types';
import { type ByteSource, toByteSource } from './bytes.js';
import { bytesPerSample, decodeBytes } from './format.js';
import { type Plan, type Run, RunSource } from './pump.js';
import { checkRate } from './raw.js';
import type { RawFileOptions, SourceInfo, SourceProvenance } from './types.js';

export interface SigmfOptions {
  overrides?: Partial<RawFileOptions>;
  verifySha512?: boolean;
  /** Opt-in for non-conforming writers: an absent per-segment frequency inherits the previous segment's. Default false. */
  inheritCaptureFields?: boolean;
  frameSamples?: number;
  allowTruncated?: boolean;
}

/** One captures segment. Three clocks are kept apart: `sampleStart` (dataset position), `startSample` (absolute stream index), `datetimeNs` (capture wall time). Host arrival time is never present for a file. */
export interface SigmfSegment {
  readonly index: number;
  /** `core:sample_start`: position of the segment's first sample in the dataset file. */
  readonly sampleStart: number;
  /** Absolute stream index of the first sample: `core:offset` + sample_start + samples known lost before it. */
  readonly startSample: bigint;
  /** `core:frequency`, or null when absent (unknown). */
  readonly centerFrequencyHz: Hz | null;
  /** `core:datetime` of this segment's first sample (UTC ns), or null when absent. */
  readonly datetimeNs: bigint | null;
  /** Known loss in front of this segment (`core:global_index` jump), 0n for the first. */
  readonly lostBefore: bigint;
}

export interface SigmfDescription {
  readonly format: IqFormat;
  readonly sampleRateHz: Hz;
  readonly offset: number;
  readonly segments: readonly SigmfSegment[];
  readonly info: SourceInfo;
  readonly sha512: string | null;
  readonly metadataOnly: boolean;
  readonly annotations: readonly unknown[];
}

const bad = (m: string) => new DspError('InvalidParameter', `SigMF: ${m}`);
const unsupported = (m: string) => new DspError('UnsupportedFormat', `SigMF: ${m}`);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

const DATATYPE = /^(c|r)(f32|f64|i32|i16|u32|u16|i8|u8)(_le|_be)?$/;
const FORMAT_OF: Record<string, IqFormat> = { cf32_le: 'cf32', ci16_le: 'cs16', ci8: 'cs8', cu8: 'cu8' };

function datatypeToFormat(v: unknown): IqFormat {
  if (typeof v !== 'string') throw bad('core:datatype is required and must be a string');
  const m = DATATYPE.exec(v);
  if (!m) throw bad(`core:datatype '${v}' does not match the SigMF pattern`);
  if (m[1] === 'r') throw unsupported(`real datatype '${v}' (only complex IQ is read)`);
  if (m[3] === '_be') throw unsupported(`big-endian datatype '${v}'`);
  const width = m[2]!;
  if (width !== 'i8' && width !== 'u8' && m[3] === undefined) throw bad(`core:datatype '${v}' needs an endianness suffix above 8 bits`);
  const key = `${m[1]}${width}${m[3] ?? ''}`;
  const f = FORMAT_OF[key];
  if (!f) throw unsupported(`datatype '${v}' has no pipeline format (read: cf32_le, ci16_le, ci8, cu8)`);
  return f;
}

/** Integer-only RFC 3339 'Z' timestamp to UTC nanoseconds (up to 9 fractional digits; no float seconds). */
export function parseDatetimeNs(s: unknown): bigint {
  if (typeof s !== 'string') throw bad('core:datetime must be a string');
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/.exec(s);
  if (!m) throw bad(`core:datetime '${s}' is not an ISO 8601 UTC ('Z') timestamp`);
  const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  const ms = Date.UTC(y, mo - 1, d, h, mi, se);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || h > 23 || mi > 59 || se > 59)
    throw bad(`core:datetime '${s}' is not a valid date`);
  return BigInt(ms) * 1_000_000n + BigInt((m[7] ?? '').padEnd(9, '0') || '0');
}

function nsOfSamples(n: bigint, rate: number): bigint {
  if (Number.isInteger(rate)) {
    const r = BigInt(rate);
    const neg = n < 0n;
    const a = neg ? -n : n;
    const v = (a * 1_000_000_000n + r / 2n) / r;
    return neg ? -v : v;
  }
  return BigInt(Math.round((Number(n) * 1e9) / rate));
}

export function parseSigmf(metaIn: unknown, opts: SigmfOptions = {}): SigmfDescription {
  let meta = metaIn;
  if (typeof metaIn === 'string') {
    try {
      meta = JSON.parse(metaIn);
    } catch (e) {
      throw bad(`metadata is not valid JSON (${(e as Error).message})`);
    }
  }
  if (!isObj(meta)) throw bad('metadata must be a JSON object');
  const g = meta.global;
  if (!isObj(g)) throw bad("required object 'global' is missing");
  const caps = meta.captures;
  if (!Array.isArray(caps)) throw bad("required array 'captures' is missing");
  const annotations = meta.annotations === undefined ? [] : meta.annotations;
  if (!Array.isArray(annotations)) throw bad("'annotations' must be an array");

  const version = g['core:version'];
  if (typeof version !== 'string') throw bad('core:version is required');
  const vm = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(version);
  if (!vm) throw bad(`core:version '${version}' is not X.Y.Z`);
  if (vm[1] !== '1') throw unsupported(`SigMF major version ${vm[1]} (only 1.x is read)`);

  const dtFormat = datatypeToFormat(g['core:datatype']);
  const ov = opts.overrides ?? {};
  if (ov.format !== undefined && !IQ_FORMATS.includes(ov.format)) throw unsupported(`override format '${String(ov.format)}'`);
  const format = ov.format ?? dtFormat;

  if (g['core:num_channels'] !== undefined) {
    const nc = g['core:num_channels'];
    if (!isCount(nc) || nc < 1) throw bad('core:num_channels must be an integer >= 1');
    if (nc > 1) throw unsupported(`core:num_channels ${nc} (multi-channel files are not read; use Collections)`);
  }
  if (g['core:dataset'] !== undefined) throw unsupported('non-conforming dataset (core:dataset)');
  for (const k of ['core:header_bytes', 'core:trailing_bytes']) {
    const v = g[k];
    if (v !== undefined && (!isCount(v) || v !== 0)) throw unsupported(`non-conforming dataset (${k})`);
  }
  const exts = g['core:extensions'];
  if (exts !== undefined) {
    if (!Array.isArray(exts)) throw bad('core:extensions must be an array');
    for (const e of exts) {
      if (!isObj(e) || typeof e.name !== 'string') throw bad('each extension needs a name');
      if (e.optional === false) throw unsupported(`required extension '${e.name}' is not supported`);
    }
  }

  let rate: number;
  if (ov.sampleRateHz !== undefined) rate = checkRate(ov.sampleRateHz);
  else if (g['core:sample_rate'] !== undefined) {
    const v = g['core:sample_rate'];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw bad('core:sample_rate must be a positive number');
    rate = v;
  } else throw bad('core:sample_rate is absent: pass overrides.sampleRateHz');

  const offset = g['core:offset'] === undefined ? 0 : g['core:offset'];
  if (!isCount(offset)) throw bad('core:offset must be a non-negative integer');
  const sha = g['core:sha512'];
  if (sha !== undefined && (typeof sha !== 'string' || !/^[0-9a-fA-F]{128}$/.test(sha))) throw bad('core:sha512 must be 128 hex digits');

  // ---- captures segments -------------------------------------------------------------------------------------------
  const raw = caps.length === 0 ? [{ 'core:sample_start': 0 }] : caps;
  const segs: SigmfSegment[] = [];
  let inferred = false;
  let prevGi = 0;
  let prevSs = -1;
  let cumLoss = 0n;
  const mismatches: Array<{ segment: number; ns: bigint }> = [];
  let lastDt: { ns: bigint; start: bigint } | null = null;
  raw.forEach((c, i) => {
    if (!isObj(c)) throw bad(`captures[${i}] must be an object`);
    const ss = c['core:sample_start'];
    if (!isCount(ss)) throw bad(`captures[${i}] needs an integer core:sample_start >= 0`);
    if (ss <= prevSs) throw bad(`captures[${i}] core:sample_start must ascend strictly`);
    const f = c['core:frequency'];
    if (f !== undefined && (typeof f !== 'number' || !Number.isFinite(f)))
      throw bad(`captures[${i}] core:frequency must be a finite number`);
    const gi = c['core:global_index'] === undefined ? ss : c['core:global_index'];
    if (!isCount(gi)) throw bad(`captures[${i}] core:global_index must be a non-negative integer`);
    let lost = 0n;
    if (i > 0) {
      const delta = BigInt(gi) - BigInt(prevGi) - BigInt(ss - prevSs);
      if (delta < 0n) throw bad(`captures[${i}] core:global_index goes backwards (${gi} after ${prevGi})`);
      lost = delta;
      cumLoss += delta;
    }
    let centre: number | null = typeof f === 'number' ? f : null;
    if (centre === null && i > 0 && opts.inheritCaptureFields === true) {
      centre = segs[i - 1]!.centerFrequencyHz;
      if (centre !== null) inferred = true;
    }
    const dt = c['core:datetime'] === undefined ? null : parseDatetimeNs(c['core:datetime']);
    const start = BigInt(offset) + BigInt(ss) + cumLoss;
    if (dt !== null) {
      if (lastDt !== null) {
        const expected = lastDt.ns + nsOfSamples(start - lastDt.start, rate);
        const diff = dt - expected;
        const period = nsOfSamples(1n, rate);
        if ((diff < 0n ? -diff : diff) > period) mismatches.push({ segment: i, ns: diff });
      }
      lastDt = { ns: dt, start };
    }
    segs.push({ index: i, sampleStart: ss, startSample: start, centerFrequencyHz: centre, datetimeNs: dt, lostBefore: lost });
    prevGi = gi;
    prevSs = ss;
  });
  if (ov.centerFrequencyHz !== undefined) {
    const c = ov.centerFrequencyHz === null ? null : (ov.centerFrequencyHz as number);
    if (c !== null && !Number.isFinite(c)) throw bad('override centerFrequencyHz must be finite or null');
    for (let i = 0; i < segs.length; i++) segs[i] = { ...segs[i]!, centerFrequencyHz: c };
  }

  const metaStrings: Record<string, string> = {};
  for (const k of ['core:hw', 'core:recorder', 'core:author', 'core:description', 'core:license'])
    if (typeof g[k] === 'string') metaStrings[k] = g[k] as string;
  const first = segs[0]!;
  const prov: SourceProvenance = {
    kind: 'sigmf',
    sigmfVersion: version,
    meta: metaStrings,
    ...(inferred ? { inferred: true } : {}),
    ...(mismatches.length ? { clockMismatchNs: mismatches } : {}),
    ...(Array.isArray(exts) && exts.length ? { extensions: exts } : {}),
  };
  const info: SourceInfo = {
    format,
    sampleRateHz: rate,
    centerFrequencyHz: first.centerFrequencyHz,
    centerFrequencyKnown: first.centerFrequencyHz !== null,
    ...(first.datetimeNs !== null ? { originNs: first.datetimeNs - nsOfSamples(first.startSample, rate) } : {}),
    label: 'sigmf',
    calibration: { state: 'uncalibrated' },
    capabilities: { live: false, seekable: true, retunable: false, finite: true, exactLossCounts: true },
    provenance: prov,
  };
  return {
    format,
    sampleRateHz: rate,
    offset,
    segments: segs,
    info,
    sha512: typeof sha === 'string' ? sha.toLowerCase() : null,
    metadataOnly: g['core:metadata_only'] === true,
    annotations,
  };
}

export class SigmfSource extends RunSource {
  constructor(
    cfg: ConstructorParameters<typeof RunSource>[0],
    readonly description: SigmfDescription,
  ) {
    super(cfg);
  }
  get segments(): readonly SigmfSegment[] {
    return this.description.segments;
  }
  /** Annotations pass through untouched; the DSP never reads them. */
  get annotations(): readonly unknown[] {
    return this.description.annotations;
  }
}

/** In-memory or already-opened parts: metadata (text or object) plus dataset bytes. */
export function createSigmfSourceFromParts(
  meta: unknown,
  data: string | URL | Blob | Uint8Array | ByteSource | undefined,
  opts: SigmfOptions = {},
): SigmfSource {
  const d = parseSigmf(meta, opts);
  const bps = bytesPerSample(d.format);
  const reader = data === undefined ? null : toByteSource(data);
  const plan = async (): Promise<Plan> => {
    if (d.metadataOnly) throw new DspError('UnsupportedOperation', 'SigMF: core:metadata_only: there is no dataset to read');
    if (reader === null) throw new DspError('InvalidParameter', 'SigMF: no dataset path was given');
    if (opts.verifySha512 === true) {
      if (d.sha512 === null) throw bad('verifySha512 asked but the metadata has no core:sha512');
      const got = await reader.sha512();
      if (got !== d.sha512)
        throw new DspError(
          'SourceFailed',
          `SigMF: dataset SHA-512 mismatch (metadata ${d.sha512.slice(0, 16)}..., file ${got.slice(0, 16)}...)`,
        );
    }
    const size = await reader.size();
    const total = Math.floor(size / bps);
    const rem = size - total * bps;
    if (rem !== 0 && opts.allowTruncated !== true)
      throw new DspError('SourceFailed', `SigMF: truncated IQ pair: ${rem} trailing byte(s) after ${total} whole samples`);
    const runs: Run[] = [];
    d.segments.forEach((s, i) => {
      const end = i + 1 < d.segments.length ? d.segments[i + 1]!.sampleStart : total;
      if (s.sampleStart >= total) throw bad(`captures[${i}] starts at sample ${s.sampleStart} but the dataset holds ${total}`);
      if (end > total) throw bad(`captures[${i + 1}] starts at sample ${end} but the dataset holds ${total}`);
      const before: StreamEvent[] = [];
      if (i > 0) {
        if (s.lostBefore > 0n) before.push({ kind: 'loss', count: 'known', lostSamples: s.lostBefore, cause: 'file-gap' });
        const prevC = d.segments[i - 1]!.centerFrequencyHz;
        if (prevC !== s.centerFrequencyHz) before.push({ kind: 'retune', centerFrequencyHz: s.centerFrequencyHz }); // a metadata boundary alone is not a retune
      }
      runs.push({ firstIndex: s.startSample, dataPos: s.sampleStart, count: end - s.sampleStart, centre: s.centerFrequencyHz, before });
    });
    return { runs, truncatedBytes: BigInt(rem) };
  };
  return new SigmfSource(
    {
      info: d.info,
      format: d.format,
      frameSamples: opts.frameSamples ?? 4096,
      plan,
      async produce(run, off, n) {
        const bytes = await (reader as ByteSource).read((run.dataPos + off) * bps, n * bps);
        if (bytes.length !== n * bps) throw new DspError('SourceFailed', 'SigMF: dataset ended before the expected sample count');
        return decodeBytes(d.format, bytes);
      },
      close: async () => {
        await reader?.close();
      },
    },
    d,
  );
}

/** `createSigmfSource(meta, data?)`: reads the metadata first (async), so unlike API.md 2.3 this returns a Promise. */
export async function createSigmfSource(
  meta: string | URL | Blob,
  data?: string | URL | Blob | Uint8Array | ByteSource,
  opts: SigmfOptions = {},
): Promise<SigmfSource> {
  let text: string;
  let dataIn = data;
  if (typeof meta === 'string' || meta instanceof URL) {
    const fs = await import('node:fs/promises');
    try {
      text = await fs.readFile(meta, 'utf8');
    } catch (e) {
      throw new DspError('SourceFailed', `cannot read SigMF metadata: ${(e as Error).message}`);
    }
    if (dataIn === undefined) {
      const p = meta instanceof URL ? meta.href : meta;
      dataIn = meta instanceof URL ? new URL(p.replace(/\.sigmf-meta$/, '.sigmf-data')) : p.replace(/\.sigmf-meta$/, '.sigmf-data');
    }
  } else text = await meta.text();
  return createSigmfSourceFromParts(text, dataIn, opts);
}
