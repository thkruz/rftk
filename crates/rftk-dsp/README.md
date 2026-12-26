# rftk-dsp (Experimental, phase 1)

Production DSP kernels: IQ conversion, phase-continuous NCO, FIR low-pass with decimation, windowed FFT, normalised
spectrum, f64 linear-power accumulation. Not published (`publish = false`).

Run: `cargo test --release` and `cargo run --release --bin rftk-conformance -- ../../conformance/dsp/phase1-cases.json`.
Speed of a receiver's narrow channel: `cargo run --release --example bench-receiver`.

## Ownership and release
A `Pipeline` owns all buffers, allocated once in `Pipeline::new` after `plan::validate` (limits checked before any allocation).
Dropping it releases everything: there is no manual release, so success, error and cancellation (drop mid-run) are identical.
`process` borrows the caller's bytes only for the call. Output frames are fresh `Vec`s owned by the caller.

## Precision (native build)
| Stage | Precision |
|---|---|
| convert | f32 (`/128`, `/32768`, `(b-127.5)/127.5`, cf32 unchanged) |
| NCO phase and sin/cos | f64 phase wrapped to [0,1); f64 sin/cos once per 256 samples, times a fixed f64 table of rotations; result rounded to f32 |
| FIR | f32 coefficients and accumulator by default; `high_precision_fir` accumulates in f64 with f64 taps |
| FFT | f32 (RustFFT 6.4.1, PROVISIONAL pending an idle benchmark; behind `fft::FftBackend`) |
| spectrum accumulation | f64 linear power, one conversion to dBFS, floor -300 dBFS |

## Behaviour fixed in phase 1
- Decimation output m is y[m*D]; phase 0 at the first sample of a segment, carried across chunks.
- Any chunking gives bit-identical output (same terms, same order). Tested with one block, irregular chunks and 7-sample chunks (history 62).
  The NCO counts its groups of 256 from the last reset, and the FIR sums each output's terms in the same order whether it works on one output or four at a time (`tests/channel_kernels.rs`).
- A frame that does not start at the previous end is a discontinuity: NCO, FIR history, FFT partial frame and partial average reset, a new segment starts, and no spectrum spans the gap.
- Empty and non-whole-pair frames are `MalformedFrame` before any state changes.
- Spectrum `first_sample`/`last_sample` are input indices of the first and last decimated sample used (inclusive), not the FIR support.
- ABI: `ABI_VERSION` (1) must equal `@rftk/dsp-types` `ABI_VERSION`.
