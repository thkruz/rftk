# SciPy signal coverage audit

Audit of rftk (the TypeScript library in this repository) against the public API of `scipy.signal` 1.15.1, with the aim of building a DSP layer that is validated to the same rules as the rest of the library. Companion documents: [ROADMAP-DSP.md](ROADMAP-DSP.md) (phased plan and the IQ experiment design) and [CONVENTIONS.md](CONVENTIONS.md) (numerical conventions and inconsistencies found).

## How to read this

**SciPy is a capability catalog, never a source of truth.** SciPy is an independent implementation, which makes it a useful second check, but it is not a published source. The rules in [README.md](README.md) are unchanged: a row reaches Verified only through a located publication (edition, section, equation) and independent evidence. Where a SciPy page cites a book or paper, the same work is listed here; the citation is a pointer to confirm, not evidence that the function was checked against it.

What was and was not read:

- The function inventory comes from the SciPy 1.15.1 `scipy.signal` index page and the `scipy.signal.windows` page. The generated page of each individual function was **not** fetched; `welch` and `windows.hann` were read in full (signatures, defaults, scaling meaning, the Hann formula and its four references). Purpose, API sketches and RF notes for the other rows are written from the function names, the index summaries and general DSP knowledge, so a signature detail could differ from the SciPy page.
- None of the cited books is in the Kruczek Labs reference library at the time of this audit and none was read for this audit. Section locators are chapter-level hints; the ones marked "locator unconfirmed" are recalled from memory and need checking against a printed copy before a matrix row cites them. A row cannot be promoted to Verified until the equation has been located and read. The one exception is ETSI EN 302 307-1 sec. 5.6, which was read (see Phase 2 below).
- There is no wavelet section in SciPy 1.15.1 (`cwt`, `morlet`, `ricker` and friends were removed from `scipy.signal`), so none is listed. `find_peaks_cwt` remains and is classed out of scope.

Classification:

- **existing**: rftk already implements the same mathematics (possibly only part of it; the rftk column says what).
- **proposed**: worth implementing in rftk as a validated function.
- **validation-only**: used only as an independent check, not shipped. (No SciPy function is used this way as a primary row; SciPy is used as a check for every proposed row, and for the existing exports listed in the strengthening table below.)
- **out of scope**: with the reason given in the row.

Priority: **P1** blocks sample-based measurement or the IQ validation experiments; **P2** needed for complete filter design and spectral analysis; **P3** useful, no dependent work; **P4** niche; **n/a** out of scope.

Primitive assumed everywhere: `fft` (a radix-2 plus Bluestein FFT in TypeScript, Phase 0 of the DSP roadmap). It is not part of `scipy.signal` (it lives in `scipy.fft`) and so has no row here.

## Counts

179 rows: 26 in "scipy.signal.windows and get_window"; 9 in "Convolution and correlation"; 8 in "B-splines"; 23 in "Filtering"; 27 in "Filter design"; 16 in "Lower-level filter design"; 12 in "Matlab-style IIR design"; 9 in "Continuous-time LTI systems"; 6 in "Discrete-time LTI systems"; 12 in "LTI representations"; 7 in "Waveforms"; 7 in "Peak finding"; 12 in "Spectral analysis"; 5 in "Chirp Z-transform and zoom FFT".

| Classification | Rows |
|---|---|
| existing | 6 |
| proposed | 140 |
| validation-only | 0 |
| out of scope | 33 |

| Priority | Rows |
|---|---|
| P1 | 30 |
| P2 | 48 |
| P3 | 51 |
| P4 | 17 |
| n/a | 33 |

| Classification / priority | Rows |
|---|---|
| existing/P1 | 3 |
| existing/P2 | 3 |
| out of scope/n/a | 33 |
| proposed/P1 | 27 |
| proposed/P2 | 45 |
| proposed/P3 | 51 |
| proposed/P4 | 17 |

## What SciPy could strengthen in rftk today (outside propagation)

Every current non-propagation export, whether a SciPy check exists, and what was done in this package. "Done" means a committed script, fixture and test, with matrix evidence. Nothing was promoted to Verified unless a located primary source exists.

| rftk export(s) | SciPy or independent check | Status |
|---|---|---|
| `erfc`, `qFunction` (modem/error-rate) | mpmath 40-digit erfc and Q; `scipy.special.erfc` and `scipy.stats.norm.sf` agree to 4e-16 and 7e-15 relative (asserted in the script) | **Done.** `erfc` promoted to Verified (DLMF 7.6.2, 7.9.3; DLMF equation text read online except 7.2.2/7.2.3, flagged in the row); `qFunction` evidence added, stays Implemented |
| `bpskBitErrorRate`, `qpskBitErrorRate`, `qpskSymbolErrorRate` | Exact forms evaluated with mpmath | **Done.** Evidence added; stay Implemented because Proakis and Salehi (or an equivalent text) is not in hand to locate the equation |
| `mpskSymbolErrorRateApprox`, `mpskBitErrorRateApprox` | Exact M-PSK SER by Craig's integral (M=4,8,16,32) | **Done.** Evidence added; stay Implemented |
| `squareQamSymbolErrorRate`, `squareQamBitErrorRateApprox` | Exact SER by PAM decision-region enumeration (M=4,16,64,256) | **Done.** Evidence added. Finding: `1-(1-pc)^2` cancels, relative error about 2e-16/SER at low SER (for example 1.2e-10 relative error at M=4, Es/N0=14 dB); the test tolerance carries that term; rftk code unchanged |
| `raisedCosineSpectrum`, `rootRaisedCosineUnitEnergySpectrum` | Spectrum from the printed ETSI form; mpmath integrals | **Done.** Evidence added; stay Implemented |
| `rootRaisedCosineSpectrum` | ETSI EN 302 307-1 V1.4.1 sec. 5.6 printed sine-form H(f), alpha 0.2 to 1 | **Done. Promoted to Verified** (source located, formula unnumbered so `equation:null` with a `sourceException`). Roll-off 0 is untested against the source |
| `raisedCosineImpulse`, `rootRaisedCosineImpulse` | mpmath quadrature of the inverse transform (alpha including 0); `scipy.fft.irfft` frequency-sampled taps; `scipy.signal.correlate` autocorrelation at symbol lags (ISI-free at lags 1..10) | **Done.** Evidence added; stay Implemented |
| `raisedCosinePowerIntegralHz`, `matchedFilterNoiseBandwidthHz` | mpmath partial integrals of |H|^2 | **Done.** Evidence added; stay Implemented |
| `occupiedBandwidthHz`, `symbolRateFromOccupiedBandwidthHz`, `esN0Db*`, `cnDbFromEsN0Db`, `ebN0Db*`, `informationRateBps` and `*AtEfficiency` | Definitions (identities); no SciPy content | No change; identity checks already exist in test/. Note the three meanings of "occupied bandwidth" (CONVENTIONS.md F1) |
| `butterworthBandpassPowerRatio`, `butterworthBandpassAttenuationDb`, `bandpassTransmissionDb`, `butterworthRolloffDbPerDecade`, `bandpassEdges`, `bandpassFromEdges`, `prepareButterworthBandpass` | `scipy.signal.butter` + `freqs` | Already cross-checked (validation/reference/filters.py, 1.15.1 reproduces the 1.13.1 fixture numbers exactly) |
| `notchPowerRatio`, `notchAttenuationDb`, `finiteDepthNotch*`, `prepareNotch`, `prepareFiniteDepthNotch` | `scipy.signal.butter` (bandstop) + `freqs` | Already cross-checked in filters.py |
| `butterworthEquivalentNoiseBandwidthHz`, `butterworthFilteredNoisePowerW` | `scipy.signal.freqs` integrated with `scipy.integrate.quad`; ENBW = W (pi/2n)/sin(pi/2n) | Phase 2 (first batch below) |
| `gaussianRbwNoiseBandwidthHz`, `GAUSSIAN_RBW_ENBW_FACTOR`, `gaussianRbwSignalReadingDbm` | `scipy.signal.windows.gaussian` ENBW from sum formula; numerical integral of the -3 dB Gaussian | Phase 2 |
| `channelPowerDbm`, `analyzerNoiseFloorDbm`, `displayedAverageNoiseLevelDbm`, `noiseDensityFromReadingDbmPerHz` | `scipy.signal.welch` / `periodogram` of seeded noise with a Gaussian-RBW-equivalent window | Phase 2 (needs the IQ fixture design in ROADMAP-DSP.md) |
| `detectorNoiseBiasDb`, `logDetectedNoiseStdDb`, `LOG_DETECTED_NOISE_*` | Monte Carlo of seeded exponential noise power, log detector; closed forms from the gamma/Euler constants | Phase 2 |
| `adcFullScaleSineSqnrDb`, `adcQuantizationSnrInBandDb` | Simulated quantization of a seeded coherent sine, SNR by `scipy.signal.periodogram`; IEEE 1241 definitions | Phase 2 |
| `adcClippingSdrLinear` | Monte Carlo clipped Gaussian, Bussgang gain | Phase 2 |
| `combineSnrDb`, `esN0PenaltyDb` | Identities (harmonic sum of powers) | No SciPy content; covered by analytical tests |
| `demodFilterDistortion` | Numerical Nyquist-zone folding of |H|^2 | Phase 2 |
| `phaseNoiseResidualJitterRad2`, `phaseNoiseSnrLimitDb`, `combinePhaseNoiseDbcHz` | `scipy.integrate.quad` of the piecewise L(f); simulated phase noise through an integrator | Phase 2 (jitter integral first; the time-domain simulation after Phase 4) |
| `DVB_S2_*`, `codeRateValue`, `dvbS2QefEsN0Db`, `requiredCnDb`, `dvbS2SpectralEfficiency` | Tables from ETSI EN 302 307-1; no SciPy content | Not a SciPy item; table transcription is covered in the matrix |
| link/noise, core/fundamentals, amplifier, intermodulation, mixer, interference, transponder, antenna exports | No `scipy.signal` content (scalar link math, algebra, special functions). `scipy.special` and `scipy.optimize` can serve as independent solvers for the Rapp/Saleh inversions; those are not signal-processing rows | Out of this package; other workers or existing benchmarks cover them |

### Phase 2 batch for existing exports (to be done as separate PRs, in this order)

1. Butterworth ENBW and filtered noise via `freqs` + `quad` (cheap, SciPy already in the environment).
2. Gaussian RBW ENBW and signal reading (needs `windows.gaussian` semantics; the ENBW factor sqrt(pi/(4 ln 2)) is an analytic integral).
3. Phase-noise jitter integral and SNR limit (quad; mark the small-angle approximation as the tested domain).
4. `demodFilterDistortion` numerical folding.
5. ADC SQNR, clipping, then detector bias: all three need the seeded-sample fixture design of ROADMAP-DSP.md.
6. `channelPowerDbm` and the noise-floor exports against Welch of seeded noise.

Promotion rule for all of the above: SciPy agreement is a second implementation. A row needs a located source with a printed equation (or a documented `sourceException`) in addition.

## Findings made while building the cross-checks

(Evidence for each is in the fixtures, tests or the rows named; none has been fixed in rftk.)

1. `squareQamSymbolErrorRate` loses relative precision at low error rates (see table). Suspected fix: `2 pc - pc^2` form.
2. The matrix cited ETSI EN 302 307-1 as "sec. 5.7"; the baseband shaping section is 5.6 (read in the PDF, page 35). Corrected on the rows touched; one Missing row (RFTK-MODEM-PULSE-01-MISSING-5) still says 5.7.
3. The `erfc` row cited A&S 7.1.5; the implemented series is the 7.1.6 / DLMF 7.6.2 form. Replaced by DLMF citations.
4. The benchmark scripts in validation/benchmarks/ commit no fixtures: their outputs were pasted into test files. A prefix search could not find 32 of 99 printed values (counts per script in validation/README.md) in test/ (heuristic only; tests round differently), so reproducibility of the pasted numbers is unproven (see validation/README.md).

## Function tables

## scipy.signal.windows and get_window

Window functions. SciPy builds symmetric windows by default (`sym=True`, filter design) and periodic ones for spectral analysis (`sym=False`); `get_window` defaults to periodic ("DFT-even"). The rftk API must make that choice explicit. Every window row is validated the same way: coefficients from the printed closed form (or published coefficient table) evaluated in mpmath, ENBW and scalloping loss from the defining sums, plus a SciPy comparison for the same N.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [windows.get_window](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.get_window.html) | Dispatch by name or tuple to a window vector; periodic by default. | Choosing the analysis window for every spectrum measurement. | none | `getWindow(spec: WindowSpec, n: number, opts?: {periodic?: boolean}): Float64Array` | H78 sec. II-III; HEI02 (window tables) | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | every window row | P1 | proposed |
| [windows.hann](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.hann.html) | w(n)=0.5-0.5cos(2 pi n/(N-1)). | Default window for Welch and spectrum-analyzer emulation. | none | `hann(n, opts?)` | BT58; H78 sec. III; OS 7.2 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P1 | proposed |
| [windows.hamming](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.hamming.html) | w(n)=0.54-0.46cos(...); equiripple-ish sidelobes. | FIR window method, spectral estimation. | none | `hamming(n, opts?)` | H78; OS 7.2 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P1 | proposed |
| [windows.blackman](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.blackman.html) | Three-term cosine window (a0=0.42, a1=0.5, a2=0.08). | Low-leakage measurement window. | none | `blackman(n, opts?)` | BT58; H78; OS 7.2 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P2 | proposed |
| [windows.blackmanharris](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.blackmanharris.html) | Four-term minimum-sidelobe cosine window. | High-dynamic-range spectrum measurement (spurs, ACPR). | none | `blackmanHarris(n, opts?)` | H78 (coefficients); N81 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P1 | proposed |
| [windows.nuttall](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.nuttall.html) | Four-term cosine window with continuous first derivative (Nuttall). | High-dynamic-range spectra. | none | `nuttall(n, opts?)` | N81 (coefficient set; SciPy uses the minimum 4-term set) | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P2 | proposed |
| [windows.flattop](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.flattop.html) | Five-term window with flat passband peak; scalloping loss near 0 dB. | Amplitude-accurate tone measurement on a spectrum analyzer. | none | `flatTop(n, opts?)` | HEI02 (coefficients); DAF06 | Coefficients from HEI02 table; scalloping loss at half bin must be below 0.01 dB (published figure) | none | P1 | proposed |
| [windows.boxcar](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.boxcar.html) | Rectangular window, all ones. | Unwindowed DFT; ENBW=1 bin reference. | none | `boxcar(n)` | H78 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P1 | proposed |
| [windows.bartlett](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.bartlett.html) | Triangular window with zero end points. | Bartlett averaged periodogram. | none | `bartlett(n, opts?)` | BAR50; OS 7.2 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P3 | proposed |
| [windows.triang](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.triang.html) | Triangular window with non-zero end points (N+1 form). | Smoothing, lag windows. | none | `triang(n, opts?)` | OS 7.2 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P4 | proposed |
| [windows.barthann](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.barthann.html) | Modified Bartlett-Hann window. | Rarely used spectral window. | none | `bartHann(n, opts?)` | HP89 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P4 | proposed |
| [windows.bohman](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.bohman.html) | Product of cosine and linear taper; continuous first derivative. | Low-leakage window. | none | `bohman(n, opts?)` | H78 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P4 | proposed |
| [windows.cosine](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.cosine.html) | Half-cycle sine window. | MDCT and block transforms. | none | `cosineWindow(n, opts?)` | OS 7.2 (sine window; locator unconfirmed) | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P4 | proposed |
| [windows.exponential](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.exponential.html) | w(n)=exp(-\|n-c\|/tau). | Decaying-signal analysis. | none | `exponentialWindow(n, opts: {center?, tau})` | H78 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P4 | proposed |
| [windows.gaussian](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.gaussian.html) | w(n)=exp(-0.5 ((n-c)/sigma)^2). | Gaussian RBW filter shape; GMSK pulse. rftk already assumes a Gaussian RBW. | none (gaussianRbwNoiseBandwidthHz is a closed form only) | `gaussian(n, sigma, opts?)` | H78 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none; used to cross-check gaussianRbwNoiseBandwidthHz | P1 | proposed |
| [windows.general_gaussian](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.general_gaussian.html) | Generalized Gaussian with shape exponent p (p=1 Gaussian). | Approximating flat-topped RBW filters. | none | `generalGaussian(n, p, sigma, opts?)` | SciPy doc only; no independent primary source located | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P4 | proposed |
| [windows.general_cosine](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.general_cosine.html) | Weighted sum of cosines with caller coefficients. | Builds Hann, Hamming, Blackman family and custom flat-tops. | none | `generalCosine(n, coeffs, opts?)` | H78; N81 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P1 | proposed |
| [windows.general_hamming](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.general_hamming.html) | alpha-parameterised Hamming family. | Window tuning. | none | `generalHamming(n, alpha, opts?)` | OS 7.2 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | general_cosine | P3 | proposed |
| [windows.kaiser](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.kaiser.html) | Zeroth-order-Bessel window, beta sets sidelobe level. | FIR design (Kaiser method), spectrum windows. | none | `kaiser(n, beta, opts?)` | KAI74; KS80; OS 7.5 | I0 from the A&S 9.6.12 series in mpmath (besseli); formula of KS80 | none (needs I0 implementation) | P1 | proposed |
| [windows.kaiser_bessel_derived](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.kaiser_bessel_derived.html) | Kaiser-Bessel-derived window (Princen-Bradley compliant). | Audio transform coding; rarely RF. | none | `kaiserBesselDerived(n, beta, opts?)` | BG03 (locator unconfirmed) | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | kaiser | P4 | proposed |
| [windows.chebwin](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.chebwin.html) | Dolph-Chebyshev window with fixed sidelobe level in dB. | Equiripple-sidelobe spectrum windows; array tapers. | none | `chebWin(n, atten, opts?)` | DOL46; LYN97 | Chebyshev polynomial T_{N-1} evaluated in mpmath from DOL46 eq.; DFT of the window must show equal sidelobes | none | P3 | proposed |
| [windows.taylor](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.taylor.html) | Taylor window: near-in sidelobes equal, outer sidelobes decay. | Radar pulse compression, antenna tapers. | none | `taylor(n, opts: {nbar, sll, norm})` | TAY55 | Closed form of TAY55 in mpmath; SLL measured from the DFT | none | P3 | proposed |
| [windows.tukey](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.tukey.html) | Cosine-tapered window with plateau (alpha sets taper fraction). | Burst shaping, gating. | none | `tukey(n, alpha, opts?)` | H78 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P2 | proposed |
| [windows.parzen](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.parzen.html) | Fourth-order B-spline window. | Lag windows. | none | `parzen(n, opts?)` | PAR61 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P4 | proposed |
| [windows.lanczos](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.lanczos.html) | Sinc window (sinc lobe stretched over the window). | Resampling kernels. | none | `lanczos(n, opts?)` | DUC79 | Printed formula in mpmath at N=8,64,255; ENBW = N sum w^2/(sum w)^2 and scalloping loss from their definitions; SciPy as second implementation | none | P4 | proposed |
| [windows.dpss](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.windows.dpss.html) | Discrete prolate spheroidal sequences (Slepian) with optional eigenvalues. | Multitaper spectral estimates of weak signals. | none | `dpss(n, nw, kmax?): {tapers: Float64Array[], concentration?: Float64Array}` | SLE78; THO82 | Eigenvectors of the tridiagonal Slepian matrix (SLE78) in mpmath; concentration ratios against the definition | symmetric tridiagonal eigensolver | P3 | proposed |

## Convolution and correlation

Direct and FFT-based linear algebra on sample vectors. Validation rests on exact integer-valued inputs (the answer is exactly computable) and on the FFT/direct agreement bound.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [convolve](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.convolve.html) | Linear convolution, modes full/same/valid. | FIR filtering, pulse shaping on samples. | none | `convolve(a, b, mode?): Float64Array` | OS 2.3 and 8; PM 2.3 | Integer-valued inputs whose result is exact in float64; random inputs against a direct O(N^2) sum in mpmath | none (direct); fftconvolve for large N | P1 | proposed |
| [correlate](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.correlate.html) | Cross-correlation, modes full/same/valid. | Matched filter, preamble and sync detection, delay estimation. | none | `correlate(a, b, mode?)` | OS 2.3 and 8; PM 2.3 | Integer-valued inputs whose result is exact in float64; random inputs against a direct O(N^2) sum in mpmath | convolve | P1 | proposed |
| [fftconvolve](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.fftconvolve.html) | FFT convolution. | Long FIR filters, channel emulation. | none | `fftConvolve(a, b, mode?)` | OS 2.3 and 8; PM 2.3 | Integer-valued inputs whose result is exact in float64; random inputs against a direct O(N^2) sum in mpmath | fft | P1 | proposed |
| [oaconvolve](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.oaconvolve.html) | Overlap-add convolution. | Streaming long filters. | none | `overlapAddConvolve(a, b, mode?)` | OS 2.3 and 8; PM 2.3 | Integer-valued inputs whose result is exact in float64; random inputs against a direct O(N^2) sum in mpmath | fftconvolve | P3 | proposed |
| [choose_conv_method](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.choose_conv_method.html) | Chooses direct or FFT by timing and error estimate. | Implementation detail. | none | none | n/a | n/a | n/a | n/a | out of scope: performance heuristic with no mathematical content to validate |
| [correlation_lags](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.correlation_lags.html) | Lag index vector for correlate output. | Delay estimation. | none | `correlationLags(nx, ny, mode?): Int32Array` | OS 2.3 and 8; PM 2.3 | Index arithmetic checked against hand-derived small cases | correlate | P2 | proposed |
| [convolve2d](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.convolve2d.html) | 2-D convolution. | Image processing; no link-level RF use. | none | none | n/a | n/a | n/a | n/a | out of scope: 2-D image processing |
| [correlate2d](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.correlate2d.html) | 2-D correlation. | Image processing. | none | none | n/a | n/a | n/a | n/a | out of scope: 2-D image processing |
| [sepfir2d](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.sepfir2d.html) | Separable 2-D FIR. | Image processing. | none | none | n/a | n/a | n/a | n/a | out of scope: 2-D image processing |

## B-splines

Spline interpolation and smoothing. Not needed for RF link or spectrum math in the current roadmap.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [gauss_spline](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.gauss_spline.html) | Gaussian approximation to the B-spline basis. | None identified. | none | none | n/a | n/a | n/a | n/a | out of scope: no RF use identified |
| [cspline1d](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cspline1d.html) | Cubic-spline coefficients (1-D). | Sample-rate interpolation alternative; resample_poly covers the RF case. | none | none | n/a | n/a | n/a | n/a | out of scope: interpolation done through polyphase resampling |
| [qspline1d](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.qspline1d.html) | Quadratic-spline coefficients (1-D). | As cspline1d. | none | none | n/a | n/a | n/a | n/a | out of scope: as cspline1d |
| [cspline2d](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cspline2d.html) | Cubic-spline coefficients (2-D). | Images. | none | none | n/a | n/a | n/a | n/a | out of scope: 2-D |
| [qspline2d](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.qspline2d.html) | Quadratic-spline coefficients (2-D). | Images. | none | none | n/a | n/a | n/a | n/a | out of scope: 2-D |
| [cspline1d_eval](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cspline1d_eval.html) | Evaluate cubic spline at points. | As cspline1d. | none | none | n/a | n/a | n/a | n/a | out of scope: as cspline1d |
| [qspline1d_eval](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.qspline1d_eval.html) | Evaluate quadratic spline at points. | As cspline1d. | none | none | n/a | n/a | n/a | n/a | out of scope: as cspline1d |
| [spline_filter](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.spline_filter.html) | 2-D spline pre-filter. | Images. | none | none | n/a | n/a | n/a | n/a | out of scope: 2-D |

## Filtering

Applying filters to sample streams, plus resampling, detrending and the analytic signal. Validation for the linear filters rests on exact impulse and step responses of small known filters (hand-derived recurrence) and on agreement with an mpmath transfer-function evaluation.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [lfilter](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lfilter.html) | Direct-form II transposed IIR/FIR filtering with state. | Applying designed filters to IQ; channel models. | none | `lfilter(b, a, x, zi?): {y, zf}` | OS 6.4 (direct form II transposed) | Hand-derived recurrences for low-order filters; impulse response from the transfer function by mpmath polynomial division | none | P1 | proposed |
| [lfiltic](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lfiltic.html) | Initial state from past inputs and outputs. | Block-wise streaming. | none | `lfiltic(b, a, y, x?)` | OS ch. 6 and 8; PM ch. 9 | Hand-derived recurrences for low-order filters; impulse response from the transfer function by mpmath polynomial division | lfilter | P3 | proposed |
| [lfilter_zi](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lfilter_zi.html) | Steady-state initial condition for a step input. | Avoids start-up transients. | none | `lfilterZi(b, a)` | OS ch. 6 and 8; PM ch. 9 | Hand-derived recurrences for low-order filters; impulse response from the transfer function by mpmath polynomial division | lfilter | P3 | proposed |
| [filtfilt](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.filtfilt.html) | Zero-phase forward-backward filtering. | Offline measurement without group delay. | none | `filtfilt(b, a, x, opts?)` | GUS96 | Hand-derived recurrences for low-order filters; impulse response from the transfer function by mpmath polynomial division | lfilter, lfilter_zi | P3 | proposed |
| [sosfilt](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.sosfilt.html) | Second-order-section cascade filtering. | Numerically safe high-order IIR (the form to use above order 4). | none | `sosfilt(sos, x, zi?)` | OS ch. 6 and 8; PM ch. 9 | Hand-derived recurrences for low-order filters; impulse response from the transfer function by mpmath polynomial division | lfilter | P1 | proposed |
| [sosfilt_zi](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.sosfilt_zi.html) | SOS steady-state initial state. | Streaming. | none | `sosfiltZi(sos)` | OS ch. 6 and 8; PM ch. 9 | Hand-derived recurrences for low-order filters; impulse response from the transfer function by mpmath polynomial division | sosfilt | P3 | proposed |
| [sosfiltfilt](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.sosfiltfilt.html) | Zero-phase SOS filtering. | Offline. | none | `sosfiltfilt(sos, x)` | OS ch. 6 and 8; PM ch. 9 | Hand-derived recurrences for low-order filters; impulse response from the transfer function by mpmath polynomial division | sosfilt, filtfilt | P3 | proposed |
| [order_filter](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.order_filter.html) | Rank-order filter over a window. | Impulse-noise removal. | none | none | n/a | n/a | n/a | n/a | out of scope: nonlinear image/denoising filter, no rftk math depends on it |
| [medfilt](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.medfilt.html) | Median filter (N-D). | Impulse-noise removal in sweeps. | none | `medianFilter(x, kernel)` | TUK77 (locator unconfirmed) | Exact on integer inputs (order statistic is exactly defined) | none | P4 | proposed |
| [medfilt2d](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.medfilt2d.html) | 2-D median filter. | Images. | none | none | n/a | n/a | n/a | n/a | out of scope: 2-D |
| [wiener](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.wiener.html) | Adaptive local-statistics Wiener denoising. | Denoising. | none | none | n/a | n/a | n/a | n/a | out of scope: heuristic adaptive denoiser; an optimum Wiener filter is a separate estimation topic |
| [symiirorder1](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.symiirorder1.html) | First-order symmetric IIR for spline smoothing. | Spline filtering. | none | none | n/a | n/a | n/a | n/a | out of scope: spline machinery |
| [symiirorder2](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.symiirorder2.html) | Second-order symmetric IIR for spline smoothing. | Spline filtering. | none | none | n/a | n/a | n/a | n/a | out of scope: spline machinery |
| [savgol_filter](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.savgol_filter.html) | Savitzky-Golay smoothing and differentiation. | Smoothing measured sweeps and phase-noise traces. | none | `savgolFilter(x, window, order, opts?)` | SG64 | Least-squares polynomial fit solved in mpmath; exact for polynomial inputs up to the fit order | savgol_coeffs | P3 | proposed |
| [deconvolve](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.deconvolve.html) | Polynomial long division. | Inverting simple channel models. | none | `deconvolve(num, den): {q, r}` | OS ch. 6 and 8; PM ch. 9 | Exact on integer polynomials | none | P4 | proposed |
| [detrend](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.detrend.html) | Removes linear or constant trend. | DC removal before spectral estimation. | none | `detrend(x, kind?)` | BP 11 (locator unconfirmed) | Least-squares line in mpmath | none | P2 | proposed |
| [resample](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.resample.html) | Fourier-domain resampling to N output points. | Rate change of band-limited blocks. | none | `resampleFft(x, num)` | OS 8.6; CR ch. 2 | Band-limited sinusoid resampled exactly to analytic values | fft | P3 | proposed |
| [resample_poly](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.resample_poly.html) | Polyphase rational-rate resampling (up/down) with FIR anti-alias. | Matching sample rate to symbol rate; IQ rate conversion. | none | `resamplePoly(x, up, down, opts?)` | CR81; CR ch. 3; VAI ch. 4 | In-band tone gain and alias rejection against the designed FIR response; SciPy output as second implementation | firwin, upfirdn, kaiser | P1 | proposed |
| [upfirdn](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.upfirdn.html) | Upsample, FIR filter, downsample in one polyphase pass. | Core of rate conversion and pulse shaping. | none | `upfirdn(h, x, up, down)` | CR ch. 3; VAI ch. 4 | Equals explicit upsample, convolve, decimate in mpmath for integer inputs | convolve | P1 | proposed |
| [decimate](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.decimate.html) | Anti-alias filter then keep every q-th sample. | Sample-rate reduction. | none | `decimate(x, q, opts?)` | CR81 | Hand-derived recurrences for low-order filters; impulse response from the transfer function by mpmath polynomial division | resample_poly or iirfilter, sosfiltfilt | P2 | proposed |
| [hilbert](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.hilbert.html) | Analytic signal by FFT. | Envelope and instantaneous phase/frequency of real signals; SSB. | none | `hilbert(x): Iq` | MAR99; OS 12.2; GAB46 | Cosine input gives sine quadrature exactly (bin-centred); envelope of AM test tone | fft | P1 | proposed |
| [hilbert2](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.hilbert2.html) | 2-D analytic signal. | Images. | none | none | n/a | n/a | n/a | n/a | out of scope: 2-D |
| [envelope](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.envelope.html) (new in SciPy 1.15; pages not fetched) | Envelope of a real signal (analytic or peak-based). | AM detection, pulse envelope. | none | `envelope(x, opts?)` | MAR99 | Hand-derived recurrences for low-order filters; impulse response from the transfer function by mpmath polynomial division | hilbert | P2 | proposed |

## Filter design

Design and analysis of IIR and FIR filters. rftk implements only the Butterworth band-pass and notch power responses in closed form (src/filters/butterworth.ts). Everything else here is new. Validation: closed-form pole/zero formulas and band-edge attenuation checks in mpmath; SciPy is the second implementation.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [bilinear](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.bilinear.html) | Bilinear transform of analog b,a to digital with prewarp-free mapping s=2fs(z-1)/(z+1). | Turning analog prototypes into digital filters. | none | `bilinear(b, a, fs)` | OS 7.1.2 | Mapping applied to polynomials in mpmath; DC and Nyquist gain preserved | none | P2 | proposed |
| [bilinear_zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.bilinear_zpk.html) | Bilinear transform in zero/pole/gain form. | As bilinear; better numerically. | none | `bilinearZpk(zpk, fs)` | OS 7.1.2 | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | none | P2 | proposed |
| [findfreqs](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.findfreqs.html) | Chooses frequency grid for analog response plots. | Plotting convenience. | none | none | n/a | n/a | n/a | n/a | out of scope: grid heuristic |
| [firls](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.firls.html) | Least-squares FIR design over band edges and weights. | Pulse-shaping and matched-filter design, Hilbert transformers. | none | `firls(numtaps, bands, desired, weight?)` | PB ch. 7 (locator unconfirmed) | Normal equations solved in mpmath; the error integral is minimal (gradient zero) | none | P3 | proposed |
| [firwin](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.firwin.html) | Window-method FIR design (low/high/band-pass/stop) with Kaiser or named window. | Anti-alias and channel filters; the first FIR tool. | none | `firwin(numtaps, cutoff, opts?)` | OS 7.5; PB ch. 3 | Ideal-impulse-response times window in mpmath; unit DC gain scaling | windows, sinc | P1 | proposed |
| [firwin2](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.firwin2.html) | FIR by frequency sampling with arbitrary gain points. | Arbitrary shaping (channel masks, equalizers). | none | `firwin2(numtaps, freq, gain, opts?)` | OS 7.4; RG ch. 3 (locators unconfirmed) | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | firwin, fft | P3 | proposed |
| [freqs](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.freqs.html) | Analog frequency response of b,a. | Verifying analog prototypes; already matches rftk Butterworth magnitude. | partial: butterworthBandpassPowerRatio / bandpassTransmissionDb (magnitude only, Butterworth only) | `freqs(b, a, w)` | OS 2; ZV | SciPy freqs already used in validation/reference/filters.py as the comparison | none | P1 | existing |
| [freqs_zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.freqs_zpk.html) | Analog response from zeros, poles, gain. | As freqs. | none | `freqsZpk(zpk, w)` | OS ch. 7; PB; ANT; ZV | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | freqs | P2 | proposed |
| [freqz](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.freqz.html) | Digital frequency response H(e^jw). | Any digital filter verification; ACPR mask checks. | none | `freqz(b, a, opts?): {w, h}` | OS 5.1; PM 4.4 | Direct polynomial evaluation in mpmath at test points | none | P1 | proposed |
| [freqz_sos](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.freqz_sos.html) | Digital response of an SOS cascade. | As freqz. | none | `freqzSos(sos, opts?)` | OS ch. 7; PB; ANT; ZV | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | freqz | P1 | proposed |
| [freqz_zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.freqz_zpk.html) | Digital response from zeros/poles/gain. | As freqz. | none | `freqzZpk(zpk, opts?)` | OS ch. 7; PB; ANT; ZV | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | freqz | P2 | proposed |
| [gammatone](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.gammatone.html) | Gammatone auditory filter coefficients. | None in RF. | none | none | SLA93 | n/a | n/a | n/a | out of scope: auditory-model filter, no RF use |
| [group_delay](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.group_delay.html) | Group delay -dphi/dw. | Dispersion in channel filters; EVM budget from filter group-delay ripple. | none | `groupDelay(b, a, opts?)` | OS 5.1.2 | Analytic derivative of the polynomial phase in mpmath | freqz | P2 | proposed |
| [iirdesign](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.iirdesign.html) | IIR design from pass/stop edges and ripple specs, choosing order. | Spec-driven filter design. | none | `iirDesign(spec): {sos\|ba}` | OS ch. 7; PB; ANT; ZV | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | buttord, cheb1ord, cheb2ord, ellipord, iirfilter | P2 | proposed |
| [iirfilter](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.iirfilter.html) | General IIR design from prototype (butter, cheby, ellip, bessel). | Core design routine. | none | `iirFilter(order, wn, opts)` | OS ch. 7; PB; ANT; ZV | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | buttap, cheb1ap, cheb2ap, ellipap, besselap, lp2*zpk, bilinear_zpk, zpk2sos | P1 | proposed |
| [kaiser_atten](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.kaiser_atten.html) | Attenuation of a Kaiser filter from numtaps and transition width. | FIR length planning. | none | `kaiserAtten(numtaps, width)` | KAI74; OS 7.5.3 | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | none | P3 | proposed |
| [kaiser_beta](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.kaiser_beta.html) | Kaiser beta from attenuation in dB. | FIR design. | none | `kaiserBeta(attenDb)` | KAI74; OS eq. 7.62 (locator unconfirmed) | Piecewise formula of the source; continuity at 21 and 50 dB | none | P2 | proposed |
| [kaiserord](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.kaiserord.html) | Kaiser-method order and beta from ripple and width. | FIR design. | none | `kaiserOrd(rippleDb, widthNorm)` | KAI74; OS 7.5.3 | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | kaiser_beta | P2 | proposed |
| [minimum_phase](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.minimum_phase.html) | Minimum-phase filter from a linear-phase one (homomorphic or hilbert). | Low-latency channel filters. | none | `minimumPhase(h, opts?)` | OS 13 (locator unconfirmed) | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | fft | P4 | proposed |
| [savgol_coeffs](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.savgol_coeffs.html) | Savitzky-Golay filter taps. | As savgol_filter. | none | `savgolCoeffs(window, order, opts?)` | SG64 | Least-squares solve in mpmath | none | P3 | proposed |
| [remez](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.remez.html) | Parks-McClellan equiripple FIR design. | Optimal FIR channel filters; Hilbert and differentiators. | none | `remez(numtaps, bands, desired, opts?)` | PM72; MPR73; PB ch. 5 | Equiripple (alternation theorem) check: at least L+2 extremal points with equal weighted error; compare ripple with SciPy | none | P2 | proposed |
| [unique_roots](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.unique_roots.html) | Groups repeated roots within tolerance. | Helper for residue. | none | none | n/a | n/a | n/a | n/a | out of scope: tolerance helper |
| [residue](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.residue.html) | Partial-fraction expansion (s-domain). | Impulse response of analog filters. | none | `residue(b, a)` | OWIL 9.3 (locator unconfirmed) | Reconstruct b/a from residues in mpmath | none | P3 | proposed |
| [residuez](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.residuez.html) | Partial-fraction expansion (z-domain). | Digital impulse response. | none | `residuez(b, a)` | OS 3.3 | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | residue | P3 | proposed |
| [invres](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.invres.html) | Inverse of residue. | As residue. | none | `invres(r, p, k)` | OS ch. 7; PB; ANT; ZV | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | residue | P3 | proposed |
| [invresz](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.invresz.html) | Inverse of residuez. | As residuez. | none | `invresz(r, p, k)` | OS ch. 7; PB; ANT; ZV | Pole/zero or coefficient closed forms in mpmath; response at design edges must meet the spec to 1e-9 | residuez | P3 | proposed |
| [BadCoefficients](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.BadCoefficients.html) | Warning class for ill-conditioned b,a. | Signals that SOS must be used. | none | none | n/a | n/a | n/a | n/a | out of scope: warning type |

## Lower-level filter design

Prototype filters and frequency transformations. These are where the analog prototypes live; the closed forms are in Zverev, Orfanidis and the original papers.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [abcd_normalize](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.abcd_normalize.html) | Shapes state-space matrices. | Helper. | none | none | n/a | n/a | n/a | n/a | out of scope: array-shape helper |
| [band_stop_obj](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.band_stop_obj.html) | Objective for iirdesign band-stop order search. | Internal. | none | none | n/a | n/a | n/a | n/a | out of scope: internal optimiser objective |
| [besselap](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.besselap.html) | Bessel (Thomson) analog prototype. | Constant group-delay filters. | none | `besselAp(order, norm?)` | THO49; KF49; ZV | Roots of the reverse Bessel polynomial in mpmath; delay flatness at DC | none | P3 | proposed |
| [buttap](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.buttap.html) | Butterworth analog lowpass prototype (poles on unit circle). | Band-pass filters in rftk are built from it. | partial: closed-form Butterworth magnitude inside prepareButterworthBandpass; no pole/zero API | `buttAp(order): Zpk` | BUT30; OS 7.1.1 | Poles exp(j pi(2k+n-1)/(2n)) in mpmath; \|H\| at 1 rad/s is -3.0103 dB | none | P1 | existing |
| [cheb1ap](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cheb1ap.html) | Chebyshev type I prototype. | Sharper roll-off with passband ripple. | none | `cheb1Ap(order, rpDb)` | OS 7.1.2 (Chebyshev; locator unconfirmed); ZV | Closed-form poles in mpmath (Butterworth on the unit circle; Chebyshev on an ellipse; elliptic via A&S/DLMF Jacobi functions) | none | P2 | proposed |
| [cheb2ap](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cheb2ap.html) | Chebyshev type II prototype. | Stopband ripple, flat passband. | none | `cheb2Ap(order, rsDb)` | ZV; ANT ch. 5 | Closed-form poles in mpmath (Butterworth on the unit circle; Chebyshev on an ellipse; elliptic via A&S/DLMF Jacobi functions) | none | P2 | proposed |
| [ellipap](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.ellipap.html) | Elliptic (Cauer) prototype. | Steepest roll-off; image-reject and harmonic filters. | none | `ellipAp(order, rpDb, rsDb)` | CAU58; ORFE; AS ch. 16-17; DLMF ch. 22 | Jacobi elliptic functions from mpmath (ellipfun) used independently of SciPy; equiripple level check | elliptic K and sn evaluation | P2 | proposed |
| [lp2bp](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lp2bp.html) | Low-pass to band-pass (transfer-function form). | Band-pass channel and IF filters. | partial: bandpassFromEdges, butterworthBandpassPowerRatio implement the substitution analytically for Butterworth only | `lp2bp(b, a, wo, bw)` | CON70; OS 7.3; ZV | Substitution s -> (s^2+wo^2)/(bw s) in mpmath; geometric centre at wo | none | P2 | existing |
| [lp2bp_zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lp2bp_zpk.html) | Low-pass to band-pass in ZPK form. | As lp2bp. | none | `lp2bpZpk(zpk, wo, bw)` | CON70; ZV | Closed-form poles in mpmath (Butterworth on the unit circle; Chebyshev on an ellipse; elliptic via A&S/DLMF Jacobi functions) | none | P1 | proposed |
| [lp2bs](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lp2bs.html) | Low-pass to band-stop (TF form). | Notch and rejection filters (rftk notch uses the Butterworth form). | partial: notchPowerRatio, prepareNotch (Butterworth notch only) | `lp2bs(b, a, wo, bw)` | CON70; ZV | Closed-form poles in mpmath (Butterworth on the unit circle; Chebyshev on an ellipse; elliptic via A&S/DLMF Jacobi functions) | none | P2 | existing |
| [lp2bs_zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lp2bs_zpk.html) | Low-pass to band-stop in ZPK form. | As lp2bs. | none | `lp2bsZpk(zpk, wo, bw)` | CON70; ZV | Closed-form poles in mpmath (Butterworth on the unit circle; Chebyshev on an ellipse; elliptic via A&S/DLMF Jacobi functions) | none | P2 | proposed |
| [lp2hp](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lp2hp.html) | Low-pass to high-pass (TF). | High-pass blocks. | none | `lp2hp(b, a, wo)` | CON70; ZV | Closed-form poles in mpmath (Butterworth on the unit circle; Chebyshev on an ellipse; elliptic via A&S/DLMF Jacobi functions) | none | P2 | proposed |
| [lp2hp_zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lp2hp_zpk.html) | Low-pass to high-pass (ZPK). | As lp2hp. | none | `lp2hpZpk(zpk, wo)` | CON70; ZV | Closed-form poles in mpmath (Butterworth on the unit circle; Chebyshev on an ellipse; elliptic via A&S/DLMF Jacobi functions) | none | P2 | proposed |
| [lp2lp](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lp2lp.html) | Low-pass to low-pass cutoff change. | Frequency scaling. | none | `lp2lp(b, a, wo)` | ZV | Closed-form poles in mpmath (Butterworth on the unit circle; Chebyshev on an ellipse; elliptic via A&S/DLMF Jacobi functions) | none | P2 | proposed |
| [lp2lp_zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lp2lp_zpk.html) | Low-pass scaling (ZPK). | As lp2lp. | none | `lp2lpZpk(zpk, wo)` | ZV | Closed-form poles in mpmath (Butterworth on the unit circle; Chebyshev on an ellipse; elliptic via A&S/DLMF Jacobi functions) | none | P2 | proposed |
| [normalize](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.normalize.html) | Normalizes b,a (monic denominator). | Helper. | none | none | n/a | n/a | n/a | n/a | out of scope: normalisation helper |

## Matlab-style IIR design

Convenience wrappers: order selection plus design. Each name below calls the prototype and transform rows above.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [butter](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.butter.html) | Butterworth design in digital or analog form. | Band-pass/low-pass channel filters. rftk already supports analog band-pass magnitude. | partial: butterworthBandpassPowerRatio (analog magnitude only) | `butter(order, wn, opts)` | BUT30; OS 7.1.1 | Order formula against its closed form in mpmath; the designed response at the pass and stop edges meets the specification | buttap, lp2bp_zpk, bilinear_zpk, zpk2sos | P1 | existing |
| [buttord](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.buttord.html) | Minimum Butterworth order for a spec. | Order selection. | none | `buttOrd(wp, ws, gpass, gstop, opts?)` | OS 7.1.1 (order equation) | Closed form n = ceil(log((10^(0.1gs)-1)/(10^(0.1gp)-1))/(2 log(ws/wp))) in mpmath | iirfilter | P2 | proposed |
| [cheby1](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cheby1.html) | Chebyshev I design. | As butter, ripple in passband. | none | `cheby1(order, rp, wn, opts)` | OS 7.1-7.3; ZV | Order formula against its closed form in mpmath; the designed response at the pass and stop edges meets the specification | cheb1ap | P2 | proposed |
| [cheb1ord](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cheb1ord.html) | Minimum Chebyshev I order. | Order selection. | none | `cheb1Ord(...)` | OS 7.1.2 (order via acosh; locator unconfirmed) | Order formula against its closed form in mpmath; the designed response at the pass and stop edges meets the specification | iirfilter | P2 | proposed |
| [cheby2](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cheby2.html) | Chebyshev II design. | As butter, stopband ripple. | none | `cheby2(order, rs, wn, opts)` | OS 7.1-7.3; ZV | Order formula against its closed form in mpmath; the designed response at the pass and stop edges meets the specification | cheb2ap | P2 | proposed |
| [cheb2ord](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cheb2ord.html) | Minimum Chebyshev II order. | Order selection. | none | `cheb2Ord(...)` | ZV | Order formula against its closed form in mpmath; the designed response at the pass and stop edges meets the specification | iirfilter | P2 | proposed |
| [ellip](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.ellip.html) | Elliptic design. | Steep filters. | none | `ellip(order, rp, rs, wn, opts)` | OS 7.1-7.3; ZV | Order formula against its closed form in mpmath; the designed response at the pass and stop edges meets the specification | ellipap | P2 | proposed |
| [ellipord](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.ellipord.html) | Minimum elliptic order via complete elliptic integrals. | Order selection. | none | `ellipOrd(...)` | CAU58; ORFE; AS ch. 17 | Degree equation with mpmath ellipk | iirfilter | P2 | proposed |
| [bessel](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.bessel.html) | Bessel design. | Linear-phase-like analog filters. | none | `bessel(order, wn, opts)` | OS 7.1-7.3; ZV | Order formula against its closed form in mpmath; the designed response at the pass and stop edges meets the specification | besselap | P3 | proposed |
| [iirnotch](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.iirnotch.html) | Second-order digital notch. | Removing a CW interferer from IQ. Related rftk: analog notch. | partial: notchPowerRatio, notchAttenuationDb are analog Butterworth notch, not the biquad | `iirNotch(w0, q, fs?)` | OS ex. 5.x (second-order notch; locator unconfirmed); ORF 8 | Zero at w0; -3 dB bandwidth equals w0/Q | iirfilter | P2 | existing |
| [iirpeak](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.iirpeak.html) | Second-order digital resonator. | Tone extraction. | none | `iirPeak(w0, q, fs?)` | ORF 8 (locator unconfirmed) | Order formula against its closed form in mpmath; the designed response at the pass and stop edges meets the specification | iirfilter | P3 | proposed |
| [iircomb](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.iircomb.html) | Digital comb filter. | Harmonic rejection; mains hum. | none | `iirComb(w0, q, opts)` | OS (comb filters, locator unconfirmed) | Order formula against its closed form in mpmath; the designed response at the pass and stop edges meets the specification | iirfilter | P4 | proposed |

## Continuous-time LTI systems

Object-oriented LTI models and simulations. The responses of low-order systems are exact (matrix exponential), so validation is easy but the use inside rftk is limited.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [lti](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lti.html) | Base class for continuous LTI. | Container only. | none | none | n/a | n/a | n/a | n/a | out of scope: class container |
| [StateSpace](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.StateSpace.html) | State-space LTI. | Container. | none | none | n/a | n/a | n/a | n/a | out of scope: class container |
| [TransferFunction](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.TransferFunction.html) | Transfer-function LTI. | Container. | none | none | n/a | n/a | n/a | n/a | out of scope: class container |
| [ZerosPolesGain](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.ZerosPolesGain.html) | ZPK LTI. | Container. | none | none | n/a | n/a | n/a | n/a | out of scope: class container |
| [lsim](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lsim.html) | Simulation of a continuous system for arbitrary input. | Loop and filter transient studies. | none | `lsim(sys, u, t, x0?)` | OWIL ch. 9; KAI80 | Closed-form step and impulse responses of first and second-order systems; matrix exponential in mpmath | tf2ss, cont2discrete | P4 | proposed |
| [impulse](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.impulse.html) | Continuous impulse response. | Filter ringing. | none | `impulseResponse(sys, t)` | OWIL ch. 9; KAI80 | Closed-form step and impulse responses of first and second-order systems; matrix exponential in mpmath | residue | P3 | proposed |
| [step](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.step.html) | Continuous step response. | Rise time and settling for filters. | none | `stepResponse(sys, t)` | OWIL ch. 9; KAI80 | Closed-form step and impulse responses of first and second-order systems; matrix exponential in mpmath | residue | P3 | proposed |
| [freqresp](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.freqresp.html) | Continuous frequency response. | As freqs. | none | `freqResp(sys, w)` | OWIL ch. 9; KAI80 | Closed-form step and impulse responses of first and second-order systems; matrix exponential in mpmath | freqs | P3 | proposed |
| [bode](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.bode.html) | Magnitude and phase vs frequency. | As freqs. | none | `bode(sys, w)` | OWIL ch. 9; KAI80 | Closed-form step and impulse responses of first and second-order systems; matrix exponential in mpmath | freqresp | P3 | proposed |

## Discrete-time LTI systems

Discrete counterparts.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [dlti](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.dlti.html) | Base class for discrete LTI. | Container. | none | none | n/a | n/a | n/a | n/a | out of scope: class container |
| [dlsim](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.dlsim.html) | Discrete simulation. | Equivalent to lfilter for TFs. | none | `dlsim(sys, u, t?)` | OS ch. 5; PM ch. 4 | Exact recurrences for low-order systems | lfilter | P4 | proposed |
| [dimpulse](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.dimpulse.html) | Discrete impulse response. | Filter FIR equivalent. | none | `dimpulse(sys, n)` | OS ch. 5; PM ch. 4 | Exact recurrences for low-order systems | lfilter | P3 | proposed |
| [dstep](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.dstep.html) | Discrete step response. | Settling. | none | `dstep(sys, n)` | OS ch. 5; PM ch. 4 | Exact recurrences for low-order systems | lfilter | P3 | proposed |
| [dfreqresp](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.dfreqresp.html) | Discrete frequency response. | As freqz. | none | `dfreqResp(sys, w)` | OS ch. 5; PM ch. 4 | Exact recurrences for low-order systems | freqz | P3 | proposed |
| [dbode](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.dbode.html) | Discrete Bode data. | As freqz. | none | `dbode(sys, w)` | OS ch. 5; PM ch. 4 | Exact recurrences for low-order systems | dfreqresp | P3 | proposed |

## LTI representations

Conversions between transfer function, zero-pole-gain, second-order sections and state space. Round-trip identities are exact checks.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [tf2zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.tf2zpk.html) | Transfer function to zeros, poles, gain. | Design pipeline step. | none | `tf2zpk(b, a)` | OS 6.1-6.3; KAI80 ch. 2; GVL (balancing) | Round trip tf -> zpk -> tf reproduces coefficients to 1e-12 on well-conditioned cases; roots via mpmath polyroots | polynomial root finder | P1 | proposed |
| [zpk2tf](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.zpk2tf.html) | ZPK to transfer function. | Design pipeline step. | none | `zpk2tf(z, p, k)` | OS 6.1-6.3; KAI80 ch. 2; GVL (balancing) | Round trip tf -> zpk -> tf reproduces coefficients to 1e-12 on well-conditioned cases; roots via mpmath polyroots | none | P1 | proposed |
| [tf2sos](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.tf2sos.html) | Transfer function to SOS. | Stable high-order IIR. | none | `tf2sos(b, a, opts?)` | OS 6.1-6.3; KAI80 ch. 2; GVL (balancing) | Round trip tf -> zpk -> tf reproduces coefficients to 1e-12 on well-conditioned cases; roots via mpmath polyroots | tf2zpk, zpk2sos | P2 | proposed |
| [zpk2sos](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.zpk2sos.html) | ZPK to SOS with pairing and ordering. | Stable high-order IIR. | none | `zpk2sos(zpk, opts?)` | OS 6.1-6.3; KAI80 ch. 2; GVL (balancing) | Product of the sections reproduces the original response at 64 frequencies to 1e-10 | none | P1 | proposed |
| [sos2zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.sos2zpk.html) | SOS to ZPK. | Analysis. | none | `sos2zpk(sos)` | OS 6.1-6.3; KAI80 ch. 2; GVL (balancing) | Round trip tf -> zpk -> tf reproduces coefficients to 1e-12 on well-conditioned cases; roots via mpmath polyroots | none | P2 | proposed |
| [sos2tf](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.sos2tf.html) | SOS to transfer function. | Analysis. | none | `sos2tf(sos)` | OS 6.1-6.3; KAI80 ch. 2; GVL (balancing) | Round trip tf -> zpk -> tf reproduces coefficients to 1e-12 on well-conditioned cases; roots via mpmath polyroots | none | P2 | proposed |
| [tf2ss](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.tf2ss.html) | Transfer function to state space. | Simulation. | none | `tf2ss(b, a)` | OS 6.1-6.3; KAI80 ch. 2; GVL (balancing) | Round trip tf -> zpk -> tf reproduces coefficients to 1e-12 on well-conditioned cases; roots via mpmath polyroots | none | P3 | proposed |
| [zpk2ss](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.zpk2ss.html) | ZPK to state space. | Simulation. | none | `zpk2ss(z, p, k)` | OS 6.1-6.3; KAI80 ch. 2; GVL (balancing) | Round trip tf -> zpk -> tf reproduces coefficients to 1e-12 on well-conditioned cases; roots via mpmath polyroots | none | P3 | proposed |
| [ss2tf](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.ss2tf.html) | State space to transfer function. | Analysis. | none | `ss2tf(A, B, C, D)` | KAI80 | Round trip tf -> zpk -> tf reproduces coefficients to 1e-12 on well-conditioned cases; roots via mpmath polyroots | none | P3 | proposed |
| [ss2zpk](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.ss2zpk.html) | State space to ZPK. | Analysis. | none | `ss2zpk(A, B, C, D)` | OS 6.1-6.3; KAI80 ch. 2; GVL (balancing) | Round trip tf -> zpk -> tf reproduces coefficients to 1e-12 on well-conditioned cases; roots via mpmath polyroots | none | P3 | proposed |
| [cont2discrete](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.cont2discrete.html) | Discretization (zoh, bilinear, foh, impulse, matched). | Digital emulation of analog loops and filters. | none | `cont2discrete(sys, dt, method)` | FPW ch. 6 (locator unconfirmed); OS 7.1 | Zero-order-hold of a first-order system has a closed form; matrix exponential in mpmath | none | P2 | proposed |
| [place_poles](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.place_poles.html) | Pole placement by state feedback. | Control design; not RF measurement. | none | none | TY96 | n/a | n/a | n/a | out of scope: control-system design (KNV/Tits-Yang algorithm) |

## Waveforms

Test-signal generators. Each one has a closed-form analytic definition, so validation is evaluation at sampled instants against the printed formula in mpmath.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [chirp](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.chirp.html) | Swept-frequency cosine (linear, quadratic, logarithmic, hyperbolic). | Radar pulses, channel sounding, receiver sweep tests. | none | `chirp(t, f0, t1, f1, opts)` | COOK; SKOL ch. 8 (locators unconfirmed) | Phase integral of f(t) for each sweep law in mpmath; instantaneous frequency endpoints exact | none | P2 | proposed |
| [gausspulse](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.gausspulse.html) | Gaussian-modulated sinusoid (and envelope). | Short RF pulses; spectral-width tests. | none | `gaussPulse(t, fc, opts: {bw, bwr, tpr})` | BRA ch. 6 (locator unconfirmed) | Fractional bandwidth defined by reference level; checked against the analytic Gaussian transform | none | P3 | proposed |
| [max_len_seq](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.max_len_seq.html) | Maximum-length (m-)sequence from LFSR. | PRBS test patterns; spreading codes; BER test data. | none | `maxLenSeq(nbits, opts?)` | GOL67; MS76 | Period 2^n-1 and the balance and run properties of m-sequences; primitive-polynomial table from MS76 | none | P2 | proposed |
| [sawtooth](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.sawtooth.html) | Sawtooth/triangle wave. | Sweep and test signal. | none | `sawtooth(t, width?)` | OWIL ch. 3 | Closed-form evaluation at sampled times in mpmath; instantaneous frequency as the derivative of the analytic phase | none | P3 | proposed |
| [square](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.square.html) | Square wave with duty cycle. | Clock and test signal. | none | `square(t, duty?)` | OWIL ch. 3 | Closed-form evaluation at sampled times in mpmath; instantaneous frequency as the derivative of the analytic phase | none | P3 | proposed |
| [sweep_poly](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.sweep_poly.html) | Polynomial frequency sweep. | Generalised chirp. | none | `sweepPoly(t, poly, phi?)` | COOK ch. 6 (chirp); BRA ch. 3 | Closed-form evaluation at sampled times in mpmath; instantaneous frequency as the derivative of the analytic phase | chirp | P4 | proposed |
| [unit_impulse](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.unit_impulse.html) | Kronecker delta or shifted impulse. | Filter impulse-response probes. | none | `unitImpulse(n, idx?)` | COOK ch. 6 (chirp); BRA ch. 3 | Trivial; exact | none | P2 | proposed |

## Peak finding

Peak detection in sweeps and spectra. Algorithmic definitions (local maxima, topographic prominence) are exact on small integer inputs.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [argrelmin](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.argrelmin.html) | Relative minima indices. | Spur and null finding. | none | `argRelMin(x, order?)` | SciPy doc only for find_peaks heuristics; prominence defined by topographic convention (no primary source located) | Hand-built integer arrays with known maxima, prominences and widths | none | P3 | proposed |
| [argrelmax](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.argrelmax.html) | Relative maxima indices. | Spur finding. | none | `argRelMax(x, order?)` | SciPy doc only for find_peaks heuristics; prominence defined by topographic convention (no primary source located) | Hand-built integer arrays with known maxima, prominences and widths | none | P3 | proposed |
| [argrelextrema](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.argrelextrema.html) | Generic relative extrema. | As above. | none | `argRelExtrema(x, cmp, order?)` | SciPy doc only for find_peaks heuristics; prominence defined by topographic convention (no primary source located) | Hand-built integer arrays with known maxima, prominences and widths | none | P4 | proposed |
| [find_peaks](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.find_peaks.html) | Peaks with height, distance, prominence, width constraints. | Carrier and spur detection in spectrum traces (marker-peak function). | none | `findPeaks(x, opts)` | SciPy doc only for find_peaks heuristics; prominence defined by topographic convention (no primary source located) | Hand-built integer arrays with known maxima, prominences and widths | peak_prominences, peak_widths | P2 | proposed |
| [find_peaks_cwt](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.find_peaks_cwt.html) | Peaks via continuous wavelet transform ridge lines. | Noisy peak detection. | none | none | n/a | n/a | n/a | n/a | out of scope: wavelet-ridge heuristic (Du et al. 2006); the wavelet functions were removed from SciPy.signal in 1.15 |
| [peak_prominences](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.peak_prominences.html) | Prominence of peaks. | Marker thresholds. | none | `peakProminences(x, peaks, wlen?)` | SciPy doc only for find_peaks heuristics; prominence defined by topographic convention (no primary source located) | Hand-built integer arrays with known maxima, prominences and widths | none | P3 | proposed |
| [peak_widths](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.peak_widths.html) | Width of peaks at relative height (e.g. -3 dB). | Measured -3 dB bandwidth of a carrier on a trace. | none | `peakWidths(x, peaks, relHeight?)` | SciPy doc only for find_peaks heuristics; prominence defined by topographic convention (no primary source located) | Triangular and Gaussian peaks whose -3 dB width is analytic | peak_prominences | P2 | proposed |

## Spectral analysis

Spectrum estimators. This section is where rftk's spectrum-analyzer model (src/instruments/spectrum-analyzer.ts) meets sample data. Scaling conventions (density vs spectrum, one vs two sided) are in CONVENTIONS.md. Validation: analytic PSD of a known process (white noise: sigma^2/fs; tone: A^2/2 power), Parseval identity, and the estimator variance formulae of the cited references.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [periodogram](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.periodogram.html) | Single-window PSD or power-spectrum estimate. | Spectrum of one capture; channel power from samples. | none | `periodogram(x, opts: {fs, window, nfft, scaling, detrend, onesided})` | KAY88 4.3; OS 10.6; BAR50 | White noise PSD sigma^2/(fs/2) one-sided; tone power A^2/2 recovered by the spectrum scaling; Parseval; seeded NumPy noise and SciPy as second implementation | windows, fft | P1 | proposed |
| [welch](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.welch.html) | Averaged windowed overlapped periodograms. | Standard noise-floor and channel-power estimator; model of what the spectrum analyzer shows. | none | `welch(x, opts: {fs, window, nperseg, noverlap, nfft, scaling, average})` | WEL67; OS 10.6; BP 11.5 | Variance reduction K segments; bias of Hann window ENBW; analytic white-noise PSD | periodogram or STFT segments | P1 | proposed |
| [csd](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.csd.html) | Cross-spectral density by Welch. | Relative delay and phase between two channels. | none | `csd(x, y, opts)` | BP 9; CKN73 | White noise PSD sigma^2/(fs/2) one-sided; tone power A^2/2 recovered by the spectrum scaling; Parseval; seeded NumPy noise and SciPy as second implementation | welch | P2 | proposed |
| [coherence](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.coherence.html) | Magnitude-squared coherence. | Linearity and channel-correlation tests. | none | `coherence(x, y, opts)` | CKN73; BP 9 | Known linear system: coherence 1 with no noise; reduction by SNR analytic | csd, welch | P2 | proposed |
| [spectrogram](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.spectrogram.html) | Time-frequency PSD (sliding Welch segments). | Waterfall display of captures. | none | `spectrogram(x, opts)` | AR77; OS 10.3 | White noise PSD sigma^2/(fs/2) one-sided; tone power A^2/2 recovered by the spectrum scaling; Parseval; seeded NumPy noise and SciPy as second implementation | stft | P2 | proposed |
| [lombscargle](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.lombscargle.html) | Least-squares spectrum of unevenly sampled data. | Spectrum of irregular telemetry, TLE-time series, dropout-ridden captures. | none | `lombScargle(t, y, freqs, opts?)` | LOM76; SCA82; PR89; ZK09 | Equals the periodogram on uniform samples; exact for noiseless tone | none | P3 | proposed |
| [vectorstrength](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.vectorstrength.html) | Vector strength of periodic events. | Neuroscience origin; no RF use. | none | none | GB69 | n/a | n/a | n/a | out of scope: spike-train statistic |
| [ShortTimeFFT](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.ShortTimeFFT.html) (new in SciPy 1.12; supersedes stft, istft, spectrogram) | Class-based STFT with scaling and extension options. | Time-frequency analysis, chirp and burst detection. | none | `ShortTimeFft` class | AR77; GL84 | White noise PSD sigma^2/(fs/2) one-sided; tone power A^2/2 recovered by the spectrum scaling; Parseval; seeded NumPy noise and SciPy as second implementation | windows, fft | P2 | proposed |
| [stft](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.stft.html) (legacy in SciPy 1.15) | Short-time Fourier transform (legacy). | As above. | none | `stft(x, opts)` | AR77 | White noise PSD sigma^2/(fs/2) one-sided; tone power A^2/2 recovered by the spectrum scaling; Parseval; seeded NumPy noise and SciPy as second implementation | ShortTimeFFT | P2 | proposed |
| [istft](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.istft.html) | Inverse STFT by overlap-add. | Filtering in the STFT domain. | none | `istft(Z, opts)` | AR77; GL84 | Perfect reconstruction when COLA/NOLA holds | stft, check_COLA | P3 | proposed |
| [check_COLA](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.check_COLA.html) | Checks constant-overlap-add condition. | Valid window/overlap choice. | none | `checkCola(window, nperseg, noverlap)` | AR77 (condition); OS 10.3 | Hann at 50 percent overlap passes; Hann at 0 percent fails | windows, fft | P3 | proposed |
| [check_NOLA](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.check_NOLA.html) | Checks nonzero-overlap-add condition. | Invertibility check. | none | `checkNola(window, nperseg, noverlap)` | GL84 | White noise PSD sigma^2/(fs/2) one-sided; tone power A^2/2 recovered by the spectrum scaling; Parseval; seeded NumPy noise and SciPy as second implementation | none | P3 | proposed |

## Chirp Z-transform and zoom FFT

Evaluate the z-transform on a spiral contour; zoom FFT evaluates a narrow band at fine resolution. Useful for a high-resolution look inside one channel.

| SciPy function | Mathematical purpose | RF applications | rftk equivalent | Recommended TypeScript API | Authoritative references | Independent validation | Depends on | Pri | Classification |
|---|---|---|---|---|---|---|---|---|---|
| [czt](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.czt.html) | Chirp Z-transform function. | Narrowband high-resolution spectrum. | none | `czt(x, m, w, a)` | RAB69; BLU70 | Direct DFT sum on the contour in mpmath | fft, convolve | P3 | proposed |
| [zoom_fft](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.zoom_fft.html) | FFT over a frequency sub-band. | Narrowband zoom for carrier measurement. | none | `zoomFft(x, band, m, fs)` | RAB69; BLU70 | Direct DFT sum on the contour in mpmath | czt | P3 | proposed |
| [CZT](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.CZT.html) | Reusable CZT object. | Container for czt. | none | `Czt` class | RAB69; BLU70 | Direct DFT sum on the contour in mpmath | czt | P3 | proposed |
| [ZoomFFT](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.ZoomFFT.html) | Reusable zoom-FFT object. | Container for zoom_fft. | none | `ZoomFft` class | RAB69; BLU70 | Direct DFT sum on the contour in mpmath | zoom_fft | P3 | proposed |
| [czt_points](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.signal.czt_points.html) | Points of the CZT contour. | Helper. | none | `cztPoints(m, w, a)` | RAB69; BLU70 | Direct DFT sum on the contour in mpmath | none | P3 | proposed |


## Bibliography

Works cited in the tables. All are real publications; none was read for this audit unless the entry says so. Locators in the tables are hints (see "How to read this").

- **ANT**: A. Antoniou, Digital Filters: Analysis, Design, and Applications, 2nd ed., McGraw-Hill, 1993
- **AR77**: J. B. Allen and L. R. Rabiner, "A unified approach to short-time Fourier analysis and synthesis," Proc. IEEE 65(11), 1558-1564, 1977
- **AS**: M. Abramowitz and I. A. Stegun, Handbook of Mathematical Functions, NBS AMS 55, 1964 (ch. 16, 17 elliptic functions; ch. 9 Bessel functions)
- **BAR50**: M. S. Bartlett, "Periodogram analysis and continuous spectra," Biometrika 37, 1-16, 1950
- **BG03**: M. Bosi and R. E. Goldberg, Introduction to Digital Audio Coding and Standards, Kluwer, 2003 (Kaiser-Bessel-derived window)
- **BLU70**: L. I. Bluestein, "A linear filtering approach to the computation of the discrete Fourier transform," IEEE Trans. Audio Electroacoust. AU-18(4), 451-455, 1970
- **BP**: J. S. Bendat and A. G. Piersol, Random Data: Analysis and Measurement Procedures, 4th ed., Wiley, 2010
- **BRA**: R. N. Bracewell, The Fourier Transform and Its Applications, 3rd ed., McGraw-Hill, 2000
- **BT58**: R. B. Blackman and J. W. Tukey, The Measurement of Power Spectra, Dover, 1959 (Bell Syst. Tech. J. 1958)
- **BUT30**: S. Butterworth, "On the theory of filter amplifiers," Wireless Engineer 7, 536-541, 1930
- **CAU58**: W. Cauer, Synthesis of Linear Communication Networks, McGraw-Hill, 1958
- **CKN73**: G. C. Carter, C. H. Knapp and A. H. Nuttall, "Estimation of the magnitude-squared coherence function via overlapped fast Fourier transform processing," IEEE Trans. Audio Electroacoust. AU-21(4), 337-344, 1973
- **CON70**: A. G. Constantinides, "Spectral transformations for digital filters," Proc. IEE 117(8), 1585-1590, 1970
- **COOK**: C. E. Cook and M. Bernfeld, Radar Signals: An Introduction to Theory and Application, Academic Press, 1967
- **CR**: R. E. Crochiere and L. R. Rabiner, Multirate Digital Signal Processing, Prentice-Hall, 1983
- **CR81**: R. E. Crochiere and L. R. Rabiner, "Interpolation and decimation of digital signals - a tutorial review," Proc. IEEE 69(3), 300-331, 1981
- **DAF06**: D'Antona and Ferrero, Digital Signal Processing for Measurement Systems, Springer, 2006 (flat-top coefficients)
- **DLMF**: NIST Digital Library of Mathematical Functions, https://dlmf.nist.gov (ch. 10 Bessel functions, 18 orthogonal polynomials, 19 and 22 elliptic integrals and functions)
- **DOL46**: C. L. Dolph, "A current distribution for broadside arrays which optimizes the relationship between beam width and side-lobe level," Proc. IRE 34(6), 335-348, 1946
- **DUC79**: C. E. Duchon, "Lanczos filtering in one and two dimensions," J. Appl. Meteorol. 18(8), 1016-1022, 1979
- **FPW**: G. F. Franklin, J. D. Powell and M. L. Workman, Digital Control of Dynamic Systems, 3rd ed., Addison-Wesley, 1998
- **GAB46**: D. Gabor, "Theory of communication," J. IEE 93(III), 429-457, 1946
- **GB69**: M. B. Goldberg and J. E. Brown, "Response of binaural neurons of dog superior olivary complex to dichotic tonal stimuli," J. Neurophysiol. 32, 613-636, 1969 (vector strength)
- **GL84**: D. W. Griffin and J. S. Lim, "Signal estimation from modified short-time Fourier transform," IEEE Trans. ASSP 32(2), 236-243, 1984
- **GOL67**: S. W. Golomb, Shift Register Sequences, Holden-Day, 1967
- **GUS96**: F. Gustafsson, "Determining the initial states in forward-backward filtering," IEEE Trans. Signal Process. 44(4), 988-992, 1996
- **GVL**: G. H. Golub and C. F. Van Loan, Matrix Computations, 4th ed., Johns Hopkins University Press, 2013
- **H78**: F. J. harris, "On the use of windows for harmonic analysis with the discrete Fourier transform," Proc. IEEE 66(1), 51-83, 1978
- **HEI02**: G. Heinzel, A. Ruediger and R. Schilling, "Spectrum and spectral density estimation by the discrete Fourier transform (DFT), including a comprehensive list of window functions and some new flat-top windows," Max Planck Institute for Gravitational Physics, 2002 (hdl:11858/00-001M-0000-0013-557A-5)
- **HP89**: Y. H. Ha and J. A. Pearce, "A new window and comparison to standard windows," IEEE Trans. ASSP 37(2), 298-301, 1989 (attribution of the modified Bartlett-Hann form unconfirmed)
- **KAI74**: J. F. Kaiser, "Nonrecursive digital filter design using the I0-sinh window function," Proc. IEEE Int. Symp. Circuits and Systems, 20-23, 1974
- **KAI80**: T. Kailath, Linear Systems, Prentice Hall, 1980
- **KAY88**: S. M. Kay, Modern Spectral Estimation: Theory and Application, Prentice Hall, 1988
- **KF49**: H. L. Krall and O. Frink, "A new class of orthogonal polynomials: the Bessel polynomials," Trans. Amer. Math. Soc. 65, 100-115, 1949
- **KS80**: J. F. Kaiser and R. W. Schafer, "On the use of the I0-sinh window for spectrum analysis," IEEE Trans. ASSP 28(1), 105-107, 1980
- **LOM76**: N. R. Lomb, "Least-squares frequency analysis of unequally spaced data," Astrophys. Space Sci. 39, 447-462, 1976
- **LYN97**: P. Lynch, "The Dolph-Chebyshev window: a simple optimal filter," Mon. Weather Rev. 125(4), 655-660, 1997
- **MAR99**: S. L. Marple Jr., "Computing the discrete-time analytic signal via FFT," IEEE Trans. Signal Process. 47(9), 2600-2603, 1999
- **MPR73**: J. H. McClellan, T. W. Parks and L. R. Rabiner, "A computer program for designing optimum FIR linear phase digital filters," IEEE Trans. Audio Electroacoust. AU-21(6), 506-526, 1973
- **MS76**: F. J. MacWilliams and N. J. A. Sloane, "Pseudo-random sequences and arrays," Proc. IEEE 64(12), 1715-1729, 1976
- **N81**: A. H. Nuttall, "Some windows with very good sidelobe behavior," IEEE Trans. ASSP 29(1), 84-91, 1981
- **ORF**: S. J. Orfanidis, Introduction to Signal Processing, Prentice Hall, 1996
- **ORFE**: S. J. Orfanidis, "Lecture notes on elliptic filter design," Rutgers University, 2006
- **OS**: A. V. Oppenheim and R. W. Schafer, Discrete-Time Signal Processing, 3rd ed., Pearson, 2010
- **OWIL**: A. V. Oppenheim and A. S. Willsky, Signals and Systems, 2nd ed., Prentice Hall, 1997
- **PAR61**: E. Parzen, "Mathematical considerations in the estimation of spectra," Technometrics 3(2), 167-190, 1961
- **PB**: T. W. Parks and C. S. Burrus, Digital Filter Design, Wiley, 1987
- **PM**: J. G. Proakis and D. G. Manolakis, Digital Signal Processing, 4th ed., Pearson, 2007
- **PM72**: T. W. Parks and J. H. McClellan, "Chebyshev approximation for nonrecursive digital filters with linear phase," IEEE Trans. Circuit Theory CT-19(2), 189-194, 1972
- **PR89**: W. H. Press and G. B. Rybicki, "Fast algorithm for spectral analysis of unevenly sampled data," Astrophys. J. 338, 277-280, 1989
- **RAB69**: L. R. Rabiner, R. W. Schafer and C. M. Rader, "The chirp z-transform algorithm," IEEE Trans. Audio Electroacoust. AU-17(2), 86-92, 1969
- **RG**: L. R. Rabiner and B. Gold, Theory and Application of Digital Signal Processing, Prentice-Hall, 1975
- **SCA82**: J. D. Scargle, "Studies in astronomical time series analysis II," Astrophys. J. 263, 835-853, 1982
- **SG64**: A. Savitzky and M. J. E. Golay, "Smoothing and differentiation of data by simplified least squares procedures," Anal. Chem. 36(8), 1627-1639, 1964
- **SKOL**: M. I. Skolnik (ed.), Radar Handbook, 3rd ed., McGraw-Hill, 2008
- **SLA93**: M. Slaney, "An efficient implementation of the Patterson-Holdsworth auditory filter bank," Apple Computer Technical Report 35, 1993
- **SLE78**: D. Slepian, "Prolate spheroidal wave functions, Fourier analysis and uncertainty V: the discrete case," Bell Syst. Tech. J. 57(5), 1371-1430, 1978
- **TAY55**: T. T. Taylor, "Design of line-source antennas for narrow beamwidth and low side lobes," IRE Trans. Antennas Propag. AP-3(1), 16-28, 1955
- **THO49**: W. E. Thomson, "Delay networks having maximally flat frequency characteristics," Proc. IEE 96(44), 487-490, 1949
- **THO82**: D. J. Thomson, "Spectrum estimation and harmonic analysis," Proc. IEEE 70(9), 1055-1096, 1982
- **TUK77**: J. W. Tukey, Exploratory Data Analysis, Addison-Wesley, 1977
- **TY96**: A. L. Tits and Y. Yang, "Globally convergent algorithms for robust pole assignment by state feedback," IEEE Trans. Autom. Control 41(10), 1432-1452, 1996
- **VAI**: P. P. Vaidyanathan, Multirate Systems and Filter Banks, Prentice Hall, 1993
- **WEL67**: P. D. Welch, "The use of fast Fourier transform for the estimation of power spectra," IEEE Trans. Audio Electroacoust. AU-15(2), 70-73, 1967
- **ZK09**: M. Zechmeister and M. Kuerster, "The generalised Lomb-Scargle periodogram," Astron. Astrophys. 496, 577-584, 2009
- **ZV**: A. I. Zverev, Handbook of Filter Synthesis, Wiley, 1967
