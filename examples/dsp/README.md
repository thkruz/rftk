# DSP receiver demo (Experimental)

One command runs a deterministic IQ recording through the TypeScript receiver API and checks the result against expectations that
Python computed independently.

```
pnpm install --ignore-workspace
pnpm demo:dsp                 # add --no-native to skip the Rust run
```

The Rust run needs `cargo` (set `RUSTUP_HOME`, `CARGO_HOME` and `PATH` first if it is not already on the path). Without cargo the
demo reports that step as skipped and still checks everything else. The command exits non-zero on any mismatch; run it with
`RFTK_DEMO_PERTURB=1` to see that: it shifts the expected levels by 1 dB and the verdict becomes `DSP demo: MISMATCH`.

## What it does

1. Reads `conformance/dsp/demo-recording.cs16` (24576 cs16 samples at 48 kHz, stream index starting at 2^40 + 5) and its sidecar
   `demo-recording.json`, and checks the file hash against the one Python wrote.
2. Runs the file through a graph of `convert`, `nco-mix` (-6000 Hz), `fir` (63 taps, decimation 4) and `spectrum` (256 bins, hann,
   8 averages). Prints, per spectrum, the peak frequency, level in dBFS, sample range and validity.
3. Runs the synthetic tone source through the same graph and compares the serialised graph text of the two receivers.
4. Injects a gap three ways (a reported loss of 777 samples, a reported loss of unknown size, an unreported jump) and replays a
   recording whose sidecar records the gap. Prints the discontinuity flag, the discarded counts and the first valid output.
5. Forces each backend (`ts`, `wasm-simd`, `wasm`, `native`). A backend that cannot run prints its reason; it is never replaced by `ts`.
6. Runs the Rust crate's `rftk-conformance` binary on the first 8192 samples of the same recording against the same Python expectations.

## Where the expected values come from

`conformance/dsp/generate.py` builds the recording from two closed-form tones (+6984.375 Hz at amplitude 0.5, so +984.375 Hz after the
mixer, exactly bin 21; and a decoy at +20000 Hz at amplitude 0.25 that the FIR must reject) and computes, in float64 with numpy, the
peak bin, peak level, level of the rejected tone, every bin of every spectrum and the sample ranges. For the gap runs it processes
each side of the gap as its own segment. It writes `demo-expect.json`, `demo-cases.json` (the native runner's case) and the two
recordings. No rftk output is read. Regenerate with the pinned virtual environment:
`PYTHON=<venv python> python -I conformance/dsp/generate.py`.

| Expected | Value |
| --- | --- |
| Peak frequency | +984.375 Hz from the tuned centre (input offset 6984.375 Hz) |
| Peak level | -6.019 dBFS (amplitude 0.5 through the FIR passband, hann coherent gain divided out) |
| Spectra with no gap | 3, sample ranges 2^40+5 .. step 8192 |
| Spectra with the gap at sample 12000 | 2; the third-of-the-recording window that spans the gap is discarded |
| Discarded at the gap | 952 decimated samples (4 FFT frames); 902 samples are left unemitted at the end of the stream |

The centre frequency of the recording is unknown, so the demo reports the peak relative to the tuned centre and never prints an RF
frequency, a dBm value or a timestamp.

## Swapping sources

`swap-sources.ts` builds the graph once, then runs a synthetic source and a file source through it. It prints the graph hash of
each and compares the serialised graph text (`Receiver.graphJson`); the two are byte-identical because only the source changed.

```
pnpm exec tsx --tsconfig examples/dsp/tsconfig.json examples/dsp/swap-sources.ts
```

## API in brief

```ts
import { compileReceiver, MemorySource, syntheticToneSource } from '@rftk/dsp';
import { FixtureSource } from '@rftk/dsp/fixture';        // Node only

const rx = compileReceiver(graph, source.info, { backend: 'ts', calibration });  // validates, selects backend, or throws
const run = rx.start(source, { signal });                  // fresh state every start; one run at a time
for await (const out of run) { /* out.values (dBFS), out.provenance, out.counters, out.validity */ }
const result = await run.result;                           // status, counters, discontinuities, provenance
await rx.dispose();
```

Every output carries backend, precision, FFT implementation, build, input hash, graph hash, transport, counters and validity. `dbm`
exists only on an output whose calibration status is `applied`.
