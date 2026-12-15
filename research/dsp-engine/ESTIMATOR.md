# Tone frequency estimator (`joint-ml`)

Status: Experimental (same as the rest of the DSP engine). Code: `packages/dsp/src/estimator.ts`, `crates/rftk-dsp/src/estimator.rs`,
dispatcher `packages/dsp/src/measure-tones.ts`. Independent Python: `research/dsp-engine/reference/estimator/`.
Not run against a live radio; every number below is from synthetic signals with known frequencies.

## Why the centroid failed

The previous `tone_freqs_hz` estimator took the power centroid of the nine bins around a 4-term Blackman-Harris peak. It is a
heuristic with no efficiency guarantee. The Cramer-Rao bound (CRB) for the frequency of one complex tone in white noise of variance
`s2`, amplitude `A`, `N` samples is `var(f) = 6 s2 / ((2 pi)^2 A^2 N (N^2 - 1))` cycles/sample squared (Rife and Boorstyn 1974).
The fixtures set the tight limit at 5 CRB standard deviations. The centroid's own scatter is 3 to 3.6 times the CRB standard
deviation (sweep S1, S4 below), and `tone_multi`'s 0.25 amplitude tone landed at 6.9 sigma. For `ws_sep8_dr40` the centroid
error is a bias, not noise: in sweep S2 it grows 10x per 10 dB of dynamic range (1.4e-2 bin at 40 dB, 1.1 bin at 60 dB). The
mechanism (the strong tone's skirt inside the nine-bin window of the weak tone) is **suspected, not observed**; no probe was needed
because the replacement removes the strong tone before estimating the weak one.

The failures were identical on ts, wasm, wasm-simd and addon because the centroid was in the shared fixture measurement path, not
in a kernel.

## Candidates compared (Python, independent of rftk)

| Estimator | Result |
|---|---|
| `centroid` (old) | 3 to 3.6 x CRB; biased by a strong neighbour; cannot resolve under about 6 bins |
| `parabolic` (3-bin log-magnitude, bias inverted from the exact BH4 kernel) | 2.1 to 2.8 x CRB; leakage bias about as bad as the centroid |
| `seq-newton` (strongest bin, Newton on the windowed DTFT, subtract, repeat) | 1.9 to 2.4 x CRB; leakage-free to about 1e-6 bin at 40 dB; fails below 4 bins |
| `joint-ml` (seq-newton start, then Gauss-Newton on the rectangular-window least squares of all tones at once) | 0.9 to 1.1 x CRB in every sweep cell; resolves down to 0.5 bin at 40 dB SNR |

Jacobsen and Candan three-bin interpolators were tried in a first pass and dropped: they are derived for a rectangular window.
With the 4-term Blackman-Harris window the nine-bin main lobe makes the three-bin ratio badly biased (0.25 bin) unless corrected
per window, and the corrected version is the `parabolic` row above. A window-aware interpolator cannot beat the bound that the
window's noise-equivalent bandwidth sets (ENBW 2.0 bins, so variance about 2 to 3 times the unwindowed ML), so the tight 5-sigma
limit would pass only by luck of the noise draw.

## Method

Model: `x[n] = sum_k a_k exp(j 2 pi f_k n) + w[n]`, `w` white circular Gaussian. The maximum-likelihood estimate minimises
`J(f, a) = sum_n |x[n] - sum_k a_k exp(j 2 pi f_k n)|^2` over frequencies `f_k` and complex amplitudes `a_k` (Rife and Boorstyn 1976
for multiple tones; Kay 1993 ch. 7; Stoica and Moses 2005 ch. 4). It reaches the CRB asymptotically, and because every tone is in
the model the strong tone's leakage into the weak tone's frequency is accounted for exactly (the cross term is in the normal
equations), not approximated.

1. **Start.** For each tone in turn: Blackman-Harris FFT of the residual (largest power-of-two prefix), strongest bin, Newton on
   `|X(f)|^2` with `X(f) = sum w[n] r[n] exp(-j 2 pi f n)` over all samples, least-squares amplitude `X(f)/sum w`, subtract.
2. **Amplitudes.** One complex linear solve for the amplitudes at the start frequencies (Golub-Pereyra variable projection start).
3. **Gauss-Newton** on the `3K` real parameters (`Re a_k`, `Im a_k`, `f_k` in bins), time index centred on `(N-1)/2` so the
   frequency and phase columns are nearly orthogonal. Step halving up to 10 times until `J` does not increase. Stops when the
   largest frequency step is below 1e-12 bin, when no step reduces `J`, or after 20 iterations (typically 3 to 10).
4. Frequencies sorted ascending; amplitudes refer to sample 0. All arithmetic in f64 over the f32 samples; phase arguments are
   reduced as `2 pi (f t - round(f t))`.

Fallback: if a linear solve fails or a value is non-finite, the start frequencies are returned with `converged: false` and zero
amplitudes. Parameter errors (count outside 1 to 16, fewer than 16 samples per tone, odd length, non-finite samples) throw
`InvalidParameter` or `MalformedFrame`.

Cost: `O(N K^2)` per iteration. The 65536-sample fixtures take milliseconds per tone.

API: `estimateTones(iq, count)` (TS), `rftk_dsp::estimator::estimate_tones` (Rust), `rfw_estimate_tones` (WASM export) and
`estimateTones` (addon), all behind `measureToneFrequencies(backend, iq, count, sampleRateHz)`, which returns
`{ estimator: 'joint-ml', freqsHz, powersDbfs, converged, iterations }`. The fixture emitter writes
`estimators.tone_freqs_hz` into every result file. The old centroid stays selectable: `RFTK_FREQ_ESTIMATOR=centroid pnpm fixtures:dsp`
reproduces the 67/3/35 baseline (checked 2026-12-15). `tone_powers_dbfs`, `snr_db` and the carrier, image and offset metrics still
use the old line integration; only `tone_freqs_hz` changed.

## Sweep results

N = 4096, noise white circular Gaussian, 10 to 60 trials per cell, seeded. RMS error in bins (1 bin = 1/N cycle/sample).
Scripts and raw output: `research/dsp-engine/reference/estimator/` (`sweeps.py`, `sweeps.txt`, `sweeps2.py`, `sweeps2.txt`).

**S1, fractional offset 0 to 0.5, one tone, 40 dB SNR.** CRB 6.1e-5.

| Estimator | RMS over offsets |
|---|---|
| centroid | 1.7e-4 to 2.2e-4 |
| parabolic | 1.3e-4 to 1.7e-4 |
| seq-newton | 1.2e-4 to 1.5e-4 |
| joint-ml | 5.9e-5 to 6.6e-5 |

No offset dependence for joint-ml (the centroid and parabolic show a mild one).

**S4, SNR sweep, one tone** (ratio joint-ml RMS / CRB): -10 dB 0.95, -5 dB 0.85, 0 dB 0.98, 5 dB 1.16, 10 dB 1.0, 20 dB 1.1,
30 dB 1.03, 40 dB 0.83, 60 dB 1.1. With 60 trials per cell the scatter of the ratio is about 10 percent, so all are consistent
with 1.0. No threshold effect was seen down to -10 dB SNR per sample (processing gain at N = 4096 is 36 dB).

**S2, two tones 8 bins apart, strong 0.5, noise 1e-11, weak tone dynamic range 0 to 60 dB.** Weak-tone RMS error in bins:

| DR (dB) | 0 | 10 | 20 | 30 | 40 | 50 | 60 |
|---|---|---|---|---|---|---|---|
| centroid | 2.1e-6 | 1.6e-5 | 1.5e-4 | 1.5e-3 | 1.4e-2 | 1.4e-1 | 1.08 |
| seq-newton | 2.8e-5 | 3.3e-7 | 5.2e-7 | 2.4e-6 | 7.9e-6 | 3.6e-5 | 6.6e-5 |
| joint-ml | 5.3e-8 | 1.1e-7 | 3.0e-7 | 7.4e-7 | 2.6e-6 | 1.3e-5 | 4.0e-5 |
| CRB | 3.9e-8 | 1.2e-7 | 3.9e-7 | 1.2e-6 | 3.9e-6 | 1.2e-5 | 3.9e-5 |

**S3, separation 1.5 to 128 bins at 40 dB dynamic range.** joint-ml weak-tone RMS 3.1e-6 to 5.2e-6 against CRB 3.9e-6 at every
separation from 1.5 bins up. The centroid is wrong by more than a bin at 1.5 to 3 bins and 1.4e-2 bin at 8 bins.

**S5, two equal tones 40 dB SNR, 0.5 to 2 bins apart.** joint-ml RMS 2.6e-4 (0.5 bin), 1.4e-4 (0.75), 1.0e-4 (1.0), 7e-5 (1.5),
5e-5 to 8e-5 (2.0), approaching the single-tone CRB 6.1e-5 as separation grows (the CRB for close tones is higher, from the
correlation of the columns). The centroid cannot find the second tone (errors of hundreds of bins) and seq-newton is off by 0.3 to 1 bin.

## Fixture results (tight, 105 metrics with a tolerance)

| Backend | Before | After |
|---|---|---|
| ts, wasm, wasm-simd, addon | 67 pass / 3 fail / 35 missing | 70 / 0 / 35 |

Per-fixture absolute error (Hz) against the tight limit, identical on all four backends to the printed digits:

| Fixture, tone | Limit | Centroid | joint-ml |
|---|---|---|---|
| tone_multi.cf32, 93765.625 Hz | 0.000952 | 0.00131 | 0.000278 |
| tone_multi.cs16, 93765.625 Hz | 0.000952 | 0.00131 | 0.000279 |
| ws_sep8_dr40.cf32, weak tone | 0.0659 | 0.447 | 0.0000537 |

No fixture, tolerance or baseline expectation was changed; the previous result files are reproduced with the centroid switch.

## When each limit holds, and when it does not

Holds (tested):
- The count requested equals the number of tones in the data, and any other component is at least about 60 dB below the weakest
  modelled tone or several hundred bins away.
- Separation from 0.5 bin up at 40 dB SNR, and 1.5 bins up at 40 dB dynamic range (Rayleigh resolution is 1 bin; the cost is the
  higher CRB, not failure).
- SNR from -10 dB per sample at N = 4096; error follows `1/(A N^1.5)`.
- Non-power-of-two lengths (the coarse stage uses the largest power-of-two prefix; the joint stage uses every sample).

Does not hold, or not verified:
- **Unmodelled tones bias the result more than with a windowed estimator.** With the rectangular-window fit, a component that is
  not counted leaks into the fit as `1 / (pi d)` of its amplitude at `d` bins. Sweep S6 (count 1, extra tone not counted):
  RMS error 3.0e-3 bin at 20 dB below and 8 bins away (windowed seq-newton: 1.1e-5), 6.8e-4 at 32 bins, 7.6e-4 at 40 dB down and
  3 bins. A caller that cannot know the number of tones should use a count that covers every tone above its noise floor, or accept
  this limit. The centroid and the windowed seq-newton are better in exactly these cells (1.7e-5 and 1.1e-5 bin at 20 dB and 8 bins), which is the price of the rectangular window.
- Colored or modulated signals (AM, FM, QPSK): the model is a stationary complex exponential. The tone path is for tone fixtures
  only; the carrier and offset metrics were not switched.
- Tones closer than 0.5 bin, or frequency drift over the record: not tested; drift makes the model wrong.
- A coarse start more than about one bin from the truth can fall into a local minimum; the sweeps never did this, but noise-only
  input with a count larger than the real tones has no defined answer.
- Fixture-level checks pass on one noise realisation each. The sweeps are the evidence about distribution; one fixture file is not.
- Timing was not benchmarked; the estimator is not on the real-time path.

## Tests

`packages/dsp/test/estimator.test.ts`, `crates/rftk-dsp/tests/estimator.rs`, `packages/dsp-wasm/test/estimator.test.ts` (scalar and
SIMD), `packages/dsp-node/test/estimator.test.ts` read `packages/dsp/test/vectors/estimator-vectors.json`: ten cases made by
`reference/estimator/mkvec.py` from the numpy specification (`spec.py`). Each backend must be within 5 CRB sigma of the generating
frequency and within 1e-11 cycle/sample of the numpy result. Mutation check: setting the Gauss-Newton iteration limit to 0 fails 20
of 22 TS tests. Halving the Newton step clamp (0.5/N to 0.25/N) survived, because the clamp does not bind on these vectors; it is a
safeguard, not a result-defining constant.

## References

- Rife, D. C. and Boorstyn, R. R., "Single-tone parameter estimation from discrete-time observations", IEEE Trans. Inf. Theory 20(5), 1974.
- Rife, D. C. and Boorstyn, R. R., "Multiple tone parameter estimation from discrete-time observations", Bell Syst. Tech. J. 55(9), 1976.
- Kay, S. M., Fundamentals of Statistical Signal Processing: Estimation Theory, Prentice Hall, 1993, ch. 3 (CRB) and 7 (ML).
- Stoica, P. and Moses, R., Spectral Analysis of Signals, Prentice Hall, 2005.
- Jacobsen, E. and Kootsookos, P., "Fast, accurate frequency estimators", IEEE Signal Process. Mag. 24(3), 2007.
- Candan, C., "A method for fine resolution frequency estimation from three DFT samples", IEEE Signal Process. Lett. 18(6), 2011.
- Harris, F. J., "On the use of windows for harmonic analysis with the DFT", Proc. IEEE 66(1), 1978.
- Golub, G. H. and Pereyra, V., "The differentiation of pseudo-inverses and nonlinear least squares problems whose variables
  separate", SIAM J. Numer. Anal. 10(2), 1973.
