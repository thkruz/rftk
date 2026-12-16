// Writes the deterministic input fixture. Usage: tsx gen-fixtures.ts <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { designLowpass, makeSignal, quantizeI8, quantizeU8, writeFixture } from './fixture.ts';

export const SEED = 20261214;
export const NCO_FREQ = 0.0731; // cycles per sample
export const DEC_M = 8;
export const SPEC_N = 4096;

const outDir = process.argv[2] ?? 'fixtures';
mkdirSync(outDir, { recursive: true });
const sig = makeSignal(1 << 20, SEED);
const head = (nComplex: number) => sig.slice(0, 2 * nComplex);
const f64 = (a: Float32Array) => Float64Array.from(a);
writeFixture(join(outDir, 'inputs.rfxf'), {
  params: Float64Array.from([SEED, NCO_FREQ, DEC_M, SPEC_N]), // seed, nco cycles/sample, decimation, spectrum N
  fft4096_in: f64(head(4096)),
  fft65536_in: f64(head(65536)),
  iq_u8_in: quantizeU8(head(65536)),
  iq_i8_in: quantizeI8(head(65536)),
  fir_taps: designLowpass(63, 0.2),
  fir_in: head(65536),
  dec_taps: designLowpass(16 * DEC_M, 0.5 / DEC_M),
  dec_in: head(262144),
  nco_in: sig,
  spec_in: head(16 * SPEC_N),
});
console.log('wrote', join(outDir, 'inputs.rfxf'));
