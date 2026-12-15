import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ABI_VERSION, type BackendCapabilities, DspError, type DspErrorCode, type IqFormat } from '@rftk/dsp-types';
import type { ConformanceBackend, ConformancePipeline, WasmPipelineConfig, WasmSpectrum } from '@rftk/dsp-wasm';

export const distDir = fileURLToPath(new URL('../dist/', import.meta.url));

interface RawSpectrum { segment: bigint; firstSample: bigint; lastSample: bigint; framesAveraged: number; dbfs: Float32Array }
interface RawPipeline {
  process(data: Uint8Array, start: bigint): number;
  processAsync(data: Uint8Array, start: bigint): Promise<number>;
  drain(): RawSpectrum[];
  decimated(): Float32Array;
  readonly ncoPhaseCycles: number;
  dispose(): void;
}
interface RawAddon {
  NativePipeline: new (cfg: Record<string, unknown>) => RawPipeline;
  abi(): number;
  buildInfo(): string;
  convert(format: string, data: Uint8Array): Float32Array;
}

const CODES: DspErrorCode[] = ['InvalidParameter', 'UnsupportedFormat', 'ResourceLimitExceeded', 'MalformedFrame', 'BackendIncompatible', 'Disposed', 'InternalError'];
/** Rust errors arrive as `Code: message`; map them back to DspError so callers see the same codes as with the other backends. */
function mapError(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e);
  const code = CODES.find((c) => msg.startsWith(`${c}:`));
  throw new DspError(code ?? 'InternalError', code ? msg.slice(code.length + 1).trim() : msg);
}
function guard<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    return mapError(e);
  }
}

export class NativePipelineHandle implements ConformancePipeline {
  constructor(private readonly p: RawPipeline) {}
  /** Runs on the calling thread. */
  process(wire: Uint8Array, startSample: bigint): number {
    return guard(() => this.p.process(wire, startSample));
  }
  /** Copies the frame and runs it on the libuv thread pool; resolves with the number of queued spectrum frames. */
  async processAsync(wire: Uint8Array, startSample: bigint): Promise<number> {
    try {
      return await this.p.processAsync(wire, startSample);
    } catch (e) {
      return mapError(e);
    }
  }
  drain(): WasmSpectrum[] {
    return this.p.drain().map((f) => ({ segment: f.segment, firstSample: f.firstSample, lastSample: f.lastSample, framesAveraged: f.framesAveraged, dbfs: f.dbfs }));
  }
  decimated(): Float32Array {
    return this.p.decimated();
  }
  get ncoPhaseCycles(): number {
    return this.p.ncoPhaseCycles;
  }
  dispose(): void {
    this.p.dispose();
  }
}

export class NativeBackend implements ConformanceBackend {
  readonly variant = 'native';
  readonly simd = false;
  readonly targetLabel = `native ${process.platform}-${process.arch}`;
  readonly capabilities: BackendCapabilities;
  constructor(private readonly addon: RawAddon, readonly buildInfo: string, readonly sha256: string) {
    this.capabilities = { id: 'native', abi: addon.abi(), fftBackend: 'rustfft', fftVersion: '6.4.1', fftSizes: 'any', maxFftSize: 1 << 20, precision: { nco: 'f64', fir: 'f32', firHigh: 'f64', fft: 'f32', accumulator: 'f64' } };
  }
  convert(format: IqFormat, wire: Uint8Array): Float32Array {
    return guard(() => this.addon.convert(format, wire));
  }
  createPipeline(cfg: WasmPipelineConfig): NativePipelineHandle {
    return guard(() => new NativePipelineHandle(new this.addon.NativePipeline({
      format: cfg.format, sampleRateHz: cfg.sampleRateHz, mixHz: cfg.mixHz, mixPhaseCycles: cfg.mixPhaseCycles ?? 0, taps: Array.from(cfg.taps),
      decimation: cfg.decimation, highPrecisionFir: !!cfg.highPrecisionFir, fftSize: cfg.fftSize, window: cfg.window, averages: cfg.averages,
      blockSamples: cfg.blockSamples ?? 4096, captureDecimated: !!cfg.captureDecimated,
    })));
  }
}

/**
 * Loads the built addon after checking the manifest hash and the ABI. Throws (never falls back) when it is missing,
 * does not match the manifest, or has a different ABI.
 */
export function loadNativeBackend(dir = distDir): NativeBackend {
  let manifest: { file: string; sha256: string };
  try {
    manifest = JSON.parse(readFileSync(`${dir}manifest.json`, 'utf8'));
  } catch (e) {
    throw new DspError('BackendUnavailable', `native addon is not built (${(e as Error).message}); run 'pnpm --dir packages/dsp-node build:node'`);
  }
  const path = `${dir}${manifest.file}`;
  const sha = createHash('sha256').update(readFileSync(path)).digest('hex');
  if (sha !== manifest.sha256) throw new DspError('BackendIncompatible', `native addon hash ${sha} does not match the manifest`);
  let addon: RawAddon;
  try {
    addon = createRequire(import.meta.url)(path) as RawAddon;
  } catch (e) {
    throw new DspError('BackendUnavailable', `native addon failed to load: ${(e as Error).message}`);
  }
  if (addon.abi() !== ABI_VERSION) throw new DspError('BackendIncompatible', `native addon has ABI ${addon.abi()}, host requires ${ABI_VERSION}`);
  return new NativeBackend(addon, addon.buildInfo(), sha);
}
