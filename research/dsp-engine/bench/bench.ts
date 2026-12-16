// Benchmark entry point. Usage:
//   node --expose-gc --import tsx bench.ts --fixtures <dir> --out <resultsDir> [--stream-sec 60] [--rates 2.4,8,20] [--skip-stream]
import { cpus, totalmem } from 'node:os';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BACKENDS, KERNELS, type KernelId } from './backend.ts';
import { runAccuracy } from './accuracy.ts';
import { boundaryTest } from './boundary.ts';
import { measure, type Stats } from './measure.ts';
import { streamTest } from './stream.ts';
import { renderMarkdown } from './report.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? (process.argv[i + 1] as string) : d;
};
const flag = (k: string) => process.argv.includes(`--${k}`);
const rates = arg('rates', '2.4,8,20').split(',').map(Number);
const streamSec = Number(arg('stream-sec', '60'));
const outDir = arg('out', 'results');
const fixtures = arg('fixtures', '');
const blockFor = (r: number) => (r <= 2.4 ? 131072 : r <= 8 ? 524288 : 1048576);

const main = async () => {
  const env = {
    date: new Date().toISOString(),
    node: process.version,
    v8: process.versions.v8,
    platform: `${process.platform} ${process.arch}`,
    cpuModel: cpus()[0]?.model ?? 'unknown',
    logicalCpus: cpus().length,
    memGiB: Math.round(totalmem() / 2 ** 30),
    execArgv: process.execArgv.join(' '),
  };
  console.log(env);
  const kernels: Record<string, Record<string, Record<string, Stats>>> = {};
  for (const b of BACKENDS) {
    if (!b.available()) continue;
    kernels[b.id] = {};
    for (const k of KERNELS) {
      kernels[b.id]![k] = {};
      for (const r of rates) {
        const n = blockFor(r);
        const runner = b.make(k as KernelId, n);
        if (!runner) continue;
        const st = await measure(() => runner.run(), n);
        kernels[b.id]![k]![String(r)] = st;
        console.log(b.id, k, `${r} MS/s block ${n}:`, st.throughputMsps.toFixed(1), 'MS/s p99', st.latencyMs.p99.toFixed(3), 'ms');
      }
    }
  }
  const boundary = rates.map((r) => boundaryTest(blockFor(r)));
  console.log('boundary done');
  const stream = [];
  if (!flag('skip-stream')) {
    for (const r of rates) {
      const s = await streamTest(r, streamSec);
      stream.push(s);
      console.log('stream', r, 'RTF', s.realTimeFactor.toFixed(3), 'sustained', s.sustained);
    }
  }
  const accuracy = fixtures ? runAccuracy(fixtures) : [];
  const result = { env, rates, streamSec, kernels, boundary, stream, accuracy };
  writeFileSync(join(outDir, 'ts-baseline.json'), JSON.stringify(result, null, 1));
  writeFileSync(join(outDir, 'ts-baseline.md'), renderMarkdown(result));
  console.log('wrote results');
};
main();
