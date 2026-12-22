# Numerical conventions

What rftk does today (read from `src/`, 2026-12-14), what SciPy does, and what the DSP layer in [ROADMAP-DSP.md](ROADMAP-DSP.md) will have to decide. Inconsistencies are listed as findings (F1 to F11) and are **not fixed** here. A new function must state its convention in its JSDoc and in the matrix row's `testedDomain`.

## 1. Frequency units

| Topic | rftk today | SciPy | Rule for new DSP code |
|---|---|---|---|
| Unit | Hz everywhere. No rad/s API; the Butterworth `Omega` is an internal normalized variable (`src/filters/butterworth.ts`) | Analog functions (`freqs`, `butter(analog=True)`) use rad/s; digital ones use cutoff normalized to Nyquist=1 unless `fs` is given | Public API takes Hz plus an explicit `fs` (Hz). Normalized and rad/sample forms exist only as documented internal helpers |
| Reference | Filters: absolute `frequencyHz`. Pulse shaping: `offsetHz` from the carrier centre | Absolute (analog) or fraction of Nyquist | Baseband IQ functions use offset from the centre; RF-frequency functions use absolute. Name the parameter accordingly (F2) |
| Band-pass centre | Geometric centre sqrt(f1 f2) of the half-power edges; `bandwidthHz = f2 - f1` | `butter` band-pass takes edges `[wlo, whi]`; `lp2bp` takes `wo` (geometric centre) and `bw` | Same as rftk and SciPy `lp2bp`: `wo` is geometric, bandwidth is the edge difference |
| Nyquist | Not used (no sampled data yet) | 1.0 when `fs=None`, else fs/2 | Pass `fs`; never rely on the default of 2 half-cycles per sample |

## 2. FFT and window normalization

rftk has no FFT and no window code yet. The convention to adopt (matches SciPy `periodogram`/`welch`):

- Forward DFT unscaled, inverse scaled by 1/N.
- Spectrum scaling (`scaling: 'spectrum'`): S = |X|^2 / (sum w)^2, so a bin-centred tone of amplitude A (peak) reads A^2/2 (RMS power). Density scaling: S = |X|^2 / (fs sum w^2), units power per Hz.
- Window choice is periodic for spectral analysis and symmetric for filter design (SciPy's `sym` flag; `get_window` defaults to periodic).
- ENBW in bins = N sum w^2/(sum w)^2; in Hz = ENBW_bins x fs/N. Coherent gain = sum w/N. Scalloping loss = |W(half bin)|/|W(0)| in dB.
- rftk's existing analyzer model treats a bin reading as the power in one ENBW and noise density as reading/ENBW (`src/instruments/spectrum-analyzer.ts`): this is the same relation as the density scaling above.

## 3. Reference impedance

rftk is power-only: dBm, dBW and watts. No function takes a reference impedance, except `mismatchForResistiveLoad` (ohms) and the antenna loss helpers that work from ratios. Consequence: sample-based functions that convert volts to power (channel power from IQ, SNR from samples) need an explicit `referenceOhms` argument or must be defined on normalized samples (unit-impedance, "power = mean of |x|^2"). Proposal: sample functions return power in "sample units" by default and offer `referenceOhms` for conversion (F6).

## 4. RMS versus peak

| Quantity | rftk today | Note |
|---|---|---|
| ADC level | dBFS is RMS relative to a full-scale sine: 0 dBFS = sine peak at full scale; SQNR = 6.0206 N + 1.7609 dB | Differs from "peak-referenced" dBFS conventions used by some converters (F5) |
| Sine power | Power = A^2/2 into the reference load; not exposed | A tone of peak A has RMS A/sqrt 2 |
| Complex baseband | Power = mean |x|^2 (no 1/2), implicit in Es/N0 functions | A complex exponential of unit amplitude has unit power; the real passband signal Re{x e^(j w t)} has half that power. State which one a function means |
| Detector | Log-detected noise bias and std assume exponential noise power with independent bins | |

## 5. One-sided versus two-sided spectra; density versus spectrum

- Real input: one-sided by default in SciPy (all bins except DC and Nyquist doubled). Complex input: always two-sided.
- rftk noise density is N0 in W/Hz one-sided for real passband and for complex baseband N0 is the two-sided density of the complex envelope, which is what the Es/N0 and Eb/N0 functions assume ("complex baseband with ideal coherent detection").
- Phase noise: L(f) is single-sideband (dBc/Hz), flat to a corner then 1/f^2. The jitter integral uses sigma^2 = 2 integral L df (double sideband) in rad^2 (`src/oscillator/phase-noise.ts`). The factor 2 is only correct for small angles (F11).
- Density versus spectrum: density has units per Hz and depends on fs; spectrum is per bin. Every new estimator takes `scaling: 'density' | 'spectrum'` and the matrix row records the one tested.

## 6. Real versus complex samples

Planned type: `Iq = { re: Float64Array; im: Float64Array }` (split arrays) for complex samples, `Float64Array` for real. Functions accept both where the maths is the same (FFT, correlate, resample) and say so. Real input and one-sided output is the only combination with halved spectra.

## 7. Power versus amplitude dB

`powerRatioToDb` = 10 log10; `fieldRatioToDb` = 20 log10; dBm = dBW + 30. A field-ratio (voltage) quantity is only dB-converted with 20 log10 if the impedance is the same on both sides; rftk's mismatch and polarization helpers say so in their notes. New code: names ending `Db` take power ratios unless named `FieldDb`.

## 8. Bandwidth definitions

| Definition | Where in rftk | Formula or meaning |
|---|---|---|
| -3 dB (half-power) | Butterworth band edges (`bandpassEdges`, exact -3.0103 dB); Gaussian RBW | Width where |H|^2 = 1/2 of peak |
| ENBW (noise bandwidth) | `butterworthEquivalentNoiseBandwidthHz`, `gaussianRbwNoiseBandwidthHz`, `matchedFilterNoiseBandwidthHz` | integral |H|^2 df / |H(f0)|^2. Butterworth band-pass: W (pi/2n)/sin(pi/2n). Gaussian RBW: sqrt(pi/(4 ln 2)) x RBW = 1.0645 RBW (`GAUSSIAN_RBW_ENBW_FACTOR`). RRC matched filter: Rs |
| Occupied (null-to-null) | `occupiedBandwidthHz` in pulse-shaping: Rs(1 + alpha), two-sided | Not the ITU definition (F1) |
| Occupied (99 percent) | none | ITU Radio Regulations 1.153 and Rec. SM.328 define OBW as the band containing 99 percent of the mean power by default |
| Flat-rectangle | `gaussianRbwSignalReadingDbm` takes an `occupiedBandwidthHz` that is a flat spectral rectangle | A third meaning (F1) |
| RBW | -3 dB width of the analyzer filter; bin reading = power in one ENBW | Real analyzers also specify -6 dB or impulse bandwidth (F5) |

## Findings

| Id | Finding | Evidence | Suggested resolution (not applied) |
|---|---|---|---|
| F1 | `occupiedBandwidthHz` has three meanings: null-to-null Rs(1+alpha) in `modem/pulse-shaping`, flat-rectangle width input to `gaussianRbwSignalReadingDbm`, and the ITU 99 percent OBW everywhere else in the field | `src/modem/pulse-shaping.ts`, `src/instruments/spectrum-analyzer.ts` | Rename the first `nullToNullBandwidthHz`, the second `signalBandwidthHz`; reserve `occupiedBandwidthHz` for the 99 percent measurement |
| F2 | Filters take absolute `frequencyHz`; pulse shaping takes `offsetHz` from the carrier | `src/filters/butterworth.ts`, `src/modem/pulse-shaping.ts` | Document in the JSDoc and keep distinct names; avoid mixing them in one call chain |
| F3 | `bpskBitErrorRate({ ebN0Db })` and `qpskBitErrorRate({ esN0Db })` are the same curve under different arguments (QPSK Eb/N0 = Es/N0 - 3.01 dB) | `src/modem/error-rate.ts` | Add a short note in both JSDoc blocks; no code change |
| F4 | Two Q/erfc routes: `qFunction` (modem) and `normalUpperTail` (instruments/special.ts, wrapping `erfc`) | `src/modem/error-rate.ts`, `src/instruments/special.ts` | Make one call the other; both are tested against mpmath in `test/modem-scipy-crosscheck.test.ts` for `erfc` and `qFunction` only |
| F5 | RBW is defined at -3 dB; analyzers also use -6 dB and impulse bandwidth. dBFS is sine-RMS referenced, other tools use peak | `src/instruments/spectrum-analyzer.ts`, `src/modem/adc.ts` | State the definition in each row; add alternative definitions only when a source is cited |
| F6 | No reference-impedance parameter anywhere: sample-based power needs a rule | grep of `ohm`/`impedance` in `src/` | Normalized-sample power plus optional `referenceOhms` (section 3) |
| F7 | `squareQamSymbolErrorRate` uses `1-(1-pc)^2`, which cancels at low SER (relative error about 2e-16/SER; 1.2e-10 relative at M=4, Es/N0=14 dB) | `test/modem-scipy-crosscheck.test.ts` (observed) | Use `pc (2 - pc)` or a log1p form. Suspected only: the replacement has not been tried |
| F8 | The matrix and Missing row RFTK-MODEM-PULSE-01-MISSING-5 cite ETSI EN 302 307-1 "sec. 5.7"; the baseband shaping section is 5.6 | PDF page 35 read with pypdf | Done: the Missing row now says 5.6 (section number re-read in the PDF text, 2026-12-14) |
| F9 | The `erfc` source note cited A&S 7.1.5 for the series that is the 7.1.6 / DLMF 7.6.2 form | matrix row, now replaced; DLMF 7.2.2, 7.4.2, 7.6.2, 7.9.3 and 7.2.3 equation text read online 2026-12-14 | Done on the row |
| F10 | ADC in-band noise uses fs/2 as the noise bandwidth, not an ENBW of an analysis window | `src/modem/adc.ts` | Fine for the analytic model; any sample-based SNR must state the ENBW it divides by |
| F11 | `phaseNoiseSnrLimitDb` uses the double-sideband 2 integral L df form, valid for small phase variance | `src/oscillator/phase-noise.ts` | Record the validity limit in `testedDomain` (a small-angle limit to be quantified) |

Items F1 to F6, F10 and F11 are by reading the source; F7 was observed in a failing-then-adjusted test; F8 and F9 were checked against the document and the DLMF text.
