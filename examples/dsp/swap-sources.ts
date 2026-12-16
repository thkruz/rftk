/**
 * Swap a synthetic source for a recorded file source. The caller builds the graph once; only the source changes.
 * Run: pnpm exec tsx --tsconfig examples/dsp/tsconfig.json examples/dsp/swap-sources.ts
 * Exits non-zero if the serialised graphs differ or if either source disagrees with the Python expectation.
 */
import { compileReceiver, type Source, syntheticToneSource } from '../../packages/dsp/src/index.js';
import { FixtureSource } from '../../packages/dsp/src/sources/fixture.js';
import { buildGraph, CONFORMANCE_DIR, compareSpectra, flatSpectra, loadExpect, tonesOf } from './demo-lib.js';

const e = loadExpect();
const graph = buildGraph(e); // built once, never edited below

async function runSource(label: string, source: Source): Promise<{ graphJson: string; problems: string[] }> {
  const rx = compileReceiver(graph, source.info);
  const { outputs, result } = await rx.run(source);
  const p = result.provenance;
  console.log(
    `${label}: ${outputs.length} spectra on ${p.backend.id}, adapter ${p.source.identity.adapter}, graph ${p.graphSha256.slice(0, 12)}, input ${p.inputSha256?.slice(0, 12)}`,
  );
  return { graphJson: rx.graphJson, problems: compareSpectra(outputs, flatSpectra(e.clean.segments), e) };
}

const synthetic = syntheticToneSource({
  format: e.graph.format,
  sampleRateHz: e.graph.sampleRateHz,
  samples: e.recording.samples,
  tones: tonesOf(e),
  startSample: BigInt(e.recording.startSample),
});
const file = await FixtureSource.open(`${CONFORMANCE_DIR}${e.recording.file}`);

const a = await runSource('synthetic', synthetic);
const b = await runSource('file     ', file);
const same = a.graphJson === b.graphJson;
console.log(`serialised graphs byte-identical: ${same}`);
const problems = [...a.problems, ...b.problems, ...(same ? [] : ['graph text differs between sources'])];
for (const p of problems) console.error(`MISMATCH ${p}`);
process.exit(problems.length === 0 ? 0 : 1);
