# DSP roadmap

Plan for adding validated signal-processing functions to rftk, derived from the audit in [SCIPY-COVERAGE.md](SCIPY-COVERAGE.md). Numerical conventions are in [CONVENTIONS.md](CONVENTIONS.md). The validation rules in [README.md](README.md) apply unchanged: SciPy is an independent implementation and a capability catalog, never the source. A row reaches Verified only with a located publication and independent evidence.

This is a plan. No DSP function has been implemented by this document. Matrix ids below are proposed names (`DSP-<area>-<nn>`), to be added as `Missing` rows when each phase starts. Sources named are real works; section numbers marked "unconfirmed" must be located and read before a row cites them (none of these books is in the HQ library yet, so acquiring or locating copies is part of Phase 0).

Phases follow dependency order. Each phase ends with a PR that adds source, tests, fixtures (script plus committed JSON), matrix rows and an accuracy-report update.

## Phase 0: foundations (blocks everything)

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| Sample types (`Iq`, real vectors), conventions per CONVENTIONS.md | none (types) | CONVENTIONS.md | type tests only | none |
| FFT (radix-2 and Bluestein) and inverse | DSP-FFT-01 | Cooley and Tukey 1965; Oppenheim and Schafer (OS) ch. 8-9 | Direct O(N^2) DFT in mpmath at N = 8, 12, 64, 100, 1024 (power-of-two and non-power-of-two); Parseval; DFT of a bin-centred tone is exact | none |
| Bessel I0, sinc, polynomial root finder | DSP-SPEC-01 (I0), DSP-POLY-01 | A&S ch. 9 (I0 series 9.6.12); DLMF 10.25 | mpmath besseli, polyroots | none |
| Fixture toolchain for sample data | none | validation/README.md | determinism check (second run byte-identical) | existing |

## Phase 1: windows (with ENBW and scalloping loss)

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| Cosine-family windows: boxcar, hann, hamming, blackman, blackman-harris, nuttall, flat-top, `generalCosine` | DSP-WIN-01 to DSP-WIN-08 | harris 1978 (Proc. IEEE 66(1)); Nuttall 1981; Heinzel et al. 2002 (read: BH92 eq. 80 and the Nuttall4c coefficients); Blackman and Tukey 1958 (unconfirmed). SciPy's flat-top set (0.21557895, 0.41663158, ...) is cited by SciPy to D'Antona and Ferrero 2006 p. 70 and was not found in Heinzel, so it stays unconfirmed until that book is in hand | Printed coefficients in mpmath at N = 8, 64, 255 (symmetric and periodic); flat-top: one of the sets Heinzel tabulates, not SciPy's, until the D'Antona and Ferrero coefficients are confirmed | FFT (for response metrics only) |
| Kaiser, Gaussian, Tukey | DSP-WIN-09 to DSP-WIN-11 | Kaiser 1974; Kaiser and Schafer 1980; harris 1978 | Closed forms in mpmath with I0 from A&S | I0 |
| Window metrics: coherent gain, ENBW, scalloping loss, highest sidelobe, 3 dB and 6 dB width | DSP-WIN-20 | Heinzel et al. 2002 section text and equations (read: for example BH92 NENBW 2.0044 bins and highest side lobe -92.0 dB; Nuttall4c NENBW 1.9761 bins and -98.1 dB; the PDF's summary tables extract one row shifted, so use the section text); harris 1978 Table I is cited by SciPy but has not been read | Published Heinzel values within the rounding printed (analytical-vs-published evidence, a Verified-capable route); sums by definition in mpmath | window rows, FFT |
| Chebyshev, Taylor, DPSS (later, P3) | DSP-WIN-30 to DSP-WIN-32 | Dolph 1946; Lynch 1997; Taylor 1955; Slepian 1978 | Chebyshev polynomial identity; sidelobe level measured from the DFT; DPSS tridiagonal eigenproblem in mpmath | Phase 0 |

The Gaussian window row also gives the independent check for `gaussianRbwNoiseBandwidthHz` (ENBW factor sqrt(pi/(4 ln 2))).

## Phase 2: convolution, correlation and frequency response

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| `convolve`, `correlate`, `correlationLags`, `fftConvolve` | DSP-CONV-01 to DSP-CONV-04 | OS 2.3, 8.7 (unconfirmed); Proakis and Manolakis ch. 2 and 5 | Integer inputs (exact); random inputs against direct mpmath sums; FFT vs direct bound | FFT |
| `freqz`, `freqs`, group delay | DSP-FR-01 to DSP-FR-03 | OS 5.1; Zverev 1967 | Polynomial evaluation in mpmath; group delay as derivative of phase of a first-order section (closed form) | none |

## Phase 3: analog prototypes, transforms and IIR design

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| Polynomials/ZPK/SOS conversions: `tf2zpk`, `zpk2tf`, `zpk2sos`, `sos2tf`, `sos2zpk` | DSP-LTI-01 to DSP-LTI-05 | OS 6.1-6.3; Kailath 1980 | Round trips; mpmath polyroots; section product equals original response | Phase 0 roots |
| Prototypes: `buttAp`, `cheb1Ap`, `cheb2Ap`, `ellipAp`, `besselAp` | DSP-PROTO-01 to DSP-PROTO-05 | Butterworth 1930; Zverev 1967; Cauer 1958; Orfanidis 2006 notes; A&S ch. 16-17; Thomson 1949 | Closed-form poles in mpmath; elliptic via mpmath Jacobi functions; Butterworth -3.0103 dB at the cutoff (ties to the existing rftk rows) | roots, elliptic functions |
| Transforms: `lp2lp`, `lp2hp`, `lp2bp`, `lp2bs` (ZPK forms), `bilinear` | DSP-XFORM-01 to DSP-XFORM-05 | Constantinides 1970; Zverev; OS 7.1-7.3 | Substitution on polynomials in mpmath; band-pass geometric centre; bilinear gain at DC and Nyquist | ZPK |
| Design and order: `iirFilter`, `butter`, `cheby1`, `cheby2`, `ellip`, `bessel`, `*ord`, `iirNotch`, `iirPeak` | DSP-IIR-01 to DSP-IIR-12 | as above; ORF 8 for biquads (unconfirmed) | Order formulas in mpmath; response at the pass and stop edges meets the spec; ties to existing rftk Butterworth band-pass and notch rows (which stay the analytic reference) | prototypes, transforms, SOS |
| Filtering: `lfilter`, `sosfilt`, `filtfilt`, state helpers | DSP-FILT-01 to DSP-FILT-05 | OS 6.4; Gustafsson 1996 (filtfilt edges) | Hand-derived low-order recurrences; impulse response from polynomial division | design rows |

## Phase 4: FIR design, resampling and decimation

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| `kaiserBeta`, `kaiserOrd`, `kaiserAtten` | DSP-FIR-01 to DSP-FIR-03 | Kaiser 1974 (unconfirmed); OS pp. 475-476 as cited by the SciPy docstrings (book not read); SciPy `kaiser_atten`: a = 2.285 (N - 1) pi width + 7.95 | Piecewise formulas of the source; achieved attenuation of the designed filter | Kaiser window |
| `firwin`, `firwin2`, `firls`, `remez` | DSP-FIR-10 to DSP-FIR-13 | OS 7.2-7.4; Parks and McClellan 1972; McClellan, Parks, Rabiner 1973; Selesnick 2005 (cited by SciPy for `firls`); Parks and Burrus 1987 (unconfirmed) | Window method against ideal impulse response times window; Remez equiripple (alternation theorem) check; least squares normal equations | windows, freqz |
| `upfirdn`, `resamplePoly`, `decimate`, `resampleFft` | DSP-RS-01 to DSP-RS-04 | Crochiere and Rabiner 1981 (Proc. IEEE) and 1983 book ch. 3; Vaidyanathan 1993 ch. 4 | Equals explicit upsample, filter, downsample; in-band tone gain and alias rejection against the designed filter response | FIR design, convolve |
| Pulse-shaping filters on samples (RC and RRC taps) | DSP-PS-01 | ETSI EN 302 307-1 sec. 5.6 (read); the existing rftk RRC rows | Taps compared with the Verified `rootRaisedCosineSpectrum` and the mpmath inverse transform fixture already in the repo | convolve, `upfirdn` |

## Phase 5: spectral analysis

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| `periodogram`, `welch` (density and spectrum scaling, one and two sided, detrend) | DSP-SPEC-10, DSP-SPEC-11 | Welch 1967; Bendat and Piersol ch. 11; Kay 1988 ch. 4 | Analytic PSD of white noise (sigma^2/fs per Hz two-sided); tone power A^2/2 recovered; variance of the Welch estimate against the source's formula (the exact form must be read from the source before citing); Parseval | windows, FFT |
| `csd`, `coherence` | DSP-SPEC-12, DSP-SPEC-13 | Carter, Knapp, Nuttall 1973; Bendat and Piersol ch. 9 | Known linear system: coherence 1 without noise; coherence reduction from added noise has a closed form | welch |
| STFT, ISTFT, `checkCola`, `checkNola`, spectrogram | DSP-STFT-01 to DSP-STFT-05 | Allen and Rabiner 1977; Griffin and Lim 1984 | Perfect reconstruction under COLA/NOLA; Hann 50 percent overlap passes COLA | windows, FFT |
| Lomb-Scargle | DSP-SPEC-20 | Lomb 1976; Scargle 1982; Press and Rybicki 1989; Zechmeister and Kuerster 2009 | Equals the periodogram for uniform samples; exact for a noiseless tone | none |
| CZT, zoom FFT | DSP-CZT-01, DSP-CZT-02 | Rabiner, Schafer, Rader 1969; Bluestein 1970 | Direct sum on the contour in mpmath | FFT, convolve |
| Multitaper (DPSS) | DSP-SPEC-30 | Thomson 1982 | Known-spectrum process; DPSS concentration | DPSS |

Ties to existing rows: once `welch` exists, `channelPowerDbm`, `analyzerNoiseFloorDbm`, `displayedAverageNoiseLevelDbm` and the detector rows (SA-CHPWR-01, SA-RBW-01, SR-SA-GAUSS-01) get a sample-based independent check (see IQ experiments below).

## Phase 6: Hilbert and analytic signals

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| `hilbert`, `envelope`, instantaneous phase and frequency | DSP-HIL-01 to DSP-HIL-03 | Marple 1999 (a paper on the FFT construction; SciPy cites Cohen 1995 ch. 2 and OS 2009 ch. 12 instead); Gabor 1946; Lyons 2017 and Kincaid 1966 for `envelope` (cited by SciPy, not read) | Cosine to sine exactly for bin-centred tones; AM tone envelope; chirp instantaneous frequency against the analytic derivative | FFT |

## Phase 7: waveform generation

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| `chirp` (linear, quadratic, log, hyperbolic), `gaussPulse`, `sawtooth`, `square`, `unitImpulse`, `sweepPoly` | DSP-WAVE-01 to DSP-WAVE-06 | Cook and Bernfeld 1967 (unconfirmed locators); Skolnik Radar Handbook ch. 8 (unconfirmed) | Phase integral of the sweep law in mpmath; instantaneous frequency endpoints exact | Hilbert (for instantaneous-frequency test) |
| `maxLenSeq` (PRBS/LFSR) | DSP-WAVE-10 | Golomb 1967; MacWilliams and Sloane 1976 | Period 2^n - 1; balance and run-length properties; primitive polynomial table | none |

## Phase 8: modulation and demodulation (sample level)

rftk has symbol-level error-rate formulas but no modulator. Item sources are communications texts; the DVB-S2 constellations come from ETSI EN 302 307-1.

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| Constellation mappers (BPSK, QPSK, 8PSK, 16/32APSK, square QAM) with Gray maps | DSP-MOD-01 to DSP-MOD-05 | ETSI EN 302 307-1 sec. 5.4 (check), Proakis and Salehi ch. 3 (unconfirmed) | Unit average energy; Gray adjacency (hand-checkable); constellation tables transcribed from ETSI | none |
| Pulse-shaped modulator and matched-filter demodulator | DSP-MOD-10, DSP-MOD-11 | as Phase 4 | ISI-free samples at the symbol instants; matched-filter noise variance N0/2 per dimension | Phase 4 |
| Analog FM and AM (MODEM-FM-01, MODEM-IQ-01 Missing rows) | DSP-MOD-20, DSP-MOD-21 | Carlson and Crilly; Carson rule | Known-tone FM spectrum by Bessel functions (Carson/Bessel closed forms) | Hilbert, Bessel |
| Timing and carrier recovery (Gardner, Costas, Viterbi-Viterbi) | DSP-SYNC-01 to DSP-SYNC-03 (P4) | Gardner 1986; Costas 1956; Viterbi and Viterbi 1983; Meyr, Moeneclaey, Fechtel 1998 | Loop noise bandwidth closed forms | modulators |

## Phase 9: sample-based measurements

Each measurement function states its convention (CONVENTIONS.md) and has both a closed-form test and an IQ experiment (below).

| Item | Matrix ids | Sources | Validation | Depends on |
|---|---|---|---|---|
| Channel power from samples; 99 percent occupied bandwidth; -3 dB and -xx dB bandwidth | DSP-MEAS-01 to DSP-MEAS-03 | ITU-R SM.328 and SM.443; ITU RR 1.153; ties to SA-CHPWR-01 | Band-limited noise of known power; Gaussian and rectangular PSDs with analytic OBW | welch |
| ACPR / ACLR | DSP-MEAS-10 | 3GPP TS 36.104 (clauses unconfirmed); ITU-R SM.328 | Synthetic adjacent-channel mask with known leakage; compare to analytic filter response | channel power, filters |
| EVM (RMS, percent and dB) | DSP-MEAS-20 | 3GPP TS 36.104 EVM clause (unconfirmed); ETSI TR 101 290 MER definition (unconfirmed); Schmogrow et al. 2012 | EVM^2 = noise-to-signal power for AWGN, so EVM(dB) = -SNR(dB) on unit-power constellations (analytic) | modulators |
| SNR from samples (moments estimator M2M4, split-symbol) | DSP-MEAS-30 | Benedict and Soong 1967; Pauluzzi and Beaulieu 2000 | Bias and variance formulae of the sources; seeded AWGN | modulators |
| Phase noise from samples (PSD of phase, integrated jitter) | DSP-MEAS-40 (ties to LO-PN-03) | Rubiola 2009; IEEE Std 1139-2008; Kasdin 1995 (noise generation) | Synthetic power-law phase noise with known L(f); recovered integral against the closed form already in `phaseNoiseResidualJitterRad2` | welch, Hilbert |
| ADC measurements: SINAD, ENOB from samples | DSP-MEAS-50 | IEEE Std 1241-2010 | Quantized coherent sine against SQNR = 6.02N + 1.76 dB (existing rftk row); sine fit | periodogram |

## IQ experiment design (design only, nothing implemented)

Purpose: validate the TypeScript implementations against analytical results through independently generated sample data, so that the test exercises the TS code on data it did not produce, and the analytic answer is the oracle. Python generates; TypeScript consumes.

### Tooling and determinism

- Generator: Python in the pinned environment (`validation/requirements.txt`), `numpy.random.default_rng(seed)` with integer seeds recorded in the fixture; sorted keys; fixed float format (as in validation/README.md). One script per experiment under `validation/reference/` (for example `iq-ber.py`, `iq-psd.py`). A second run must be byte-identical.
- The generator also computes the analytic answer (mpmath or closed form) and the SciPy or NumPy estimate; the TS test checks only the TS result against the analytic value. The SciPy estimate is recorded for comparison and for diagnosing a failure.

### Experiments

1. **BER versus closed form (QPSK, 8PSK).** Seeded random bits, Gray-mapped symbols at unit mean energy, complex AWGN with per-dimension variance N0/2 chosen from Es/N0. The fixture stores the transmit symbols' index sequence and the noisy samples; the TS test demodulates (minimum distance) and counts errors, then compares with `qpskBitErrorRate` / `mpskBitErrorRateApprox` (rftk) and the exact MPSK SER in the committed modem fixture. Points: Es/N0 chosen for BER in {1e-1, 1e-2, 1e-3}.
2. **Welch PSD versus analytic PSD.** Seeded white noise (known sigma^2, so PSD sigma^2/fs) and a noise-plus-tone signal; filtered noise with a known analytic response (RRC-shaped, Butterworth). The TS Welch must agree with the analytic PSD within the estimator's confidence interval (chi-square with 2K degrees of freedom for K independent averages, adjusted for overlap per Welch 1967 / Bendat and Piersol; confirm the formula in the source before use) and recover the tone power.
3. **EVM versus SNR.** Constellation plus AWGN at SNR = 5 to 30 dB; TS EVM against -SNR (RMS EVM on unit-energy constellations equals the noise-to-signal ratio). Sample count per point sets the relative standard error of EVM to about 1/sqrt(2N) for the power estimate (to be confirmed in the test as a measured scatter).
4. **RRC matched-filter ISI.** Seeded symbols, RRC at roll-offs 0.2, 0.35, 0.5, 1, oversampling 8, span +-10 symbols, transmit RRC then receive RRC. TS output sampled at the symbol instants must reproduce the transmit symbols within the analytic residual ISI of a truncated RRC (computed from the truncation of the taps in the generator: the residual is the sum of off-peak raised-cosine samples). Without noise this checks the filter pair; with noise it checks the noise-bandwidth identity (variance N0/2 per dimension after the matched filter).

### Sample counts and confidence intervals

- Judge a measured error proportion against the analytic p with an exact binomial interval. **Clopper-Pearson** (exact, conservative) is the default; **Wilson** is acceptable for reporting. For the test assertion use a 99 percent interval (alpha = 0.01) to keep false failures rare; each test with several points should not use a multiple-comparison correction larger than 1 percent family-wise (Bonferroni across points).
- Counts: relative half-width e at 95 percent needs about K = (1.96/e)^2 errors (e = 0.1 needs about 384 errors, e = 0.2 about 96), so N_bits is about K/p. At BER 1e-1, 1e-2, 1e-3 and K about 400 that is 4e3, 4e4, 4e5 bits. A BER of 1e-4 or lower is out of reach for committed samples (4e6 bits); use the closed form there.
- Use at least 100 errors per point, never fewer. The requirement is on errors, not bits.
- Welch and EVM: choose the number of averages K from the target relative standard error 1/sqrt(K) (about 3 percent at K = 1000 segments), and assert within 3 standard errors.

### Fixture size limits

- Committed fixture: at most about 300 KB each and about 1.5 MB in total. IQ samples are stored as base64 float32 (8 bytes per complex sample before base64, about 10.7 bytes after), so a committed fixture holds about 25,000 complex samples; larger sweeps reduce to fewer points or lower BER targets.
- Rule: store the data the TS test needs. If that exceeds the limit, store the seed, parameters and the SHA-256 of the generated array in the fixture and put the data in the local scratch directory; then the test is a Python-side check only and **must not** claim to exercise the TS code. Label such evidence in the matrix as `analytical` with a `scope` note, not as a TS cross-check.
- Quantization of stored samples to float32 is acceptable (error 6e-8 relative, far below the statistical noise); the generator computes expected values from the float32-rounded samples so the comparison is exact in what is stored.

### How the TypeScript tests consume the fixtures

- `readFileSync(new URL('../validation/reference/<name>.json', import.meta.url))` as in `test/modem-scipy-crosscheck.test.ts`; decode base64 to `Float32Array` (`Buffer.from(b64, 'base64')`, then `new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4)` after copying to an aligned buffer).
- One `describe` and literal `it` titles per experiment (the matrix gate needs literal titles). Tolerances are statistical: assert that the analytic value lies inside the Clopper-Pearson 99 percent interval of the TS-counted errors (or within the stated multiple of the standard error), never a fixed relative tolerance.
- Each fixture records the generator, seed, numpy and scipy versions and the sample count; the test cites the script by name. Evidence entries are `analytical` (oracle: closed form) with `independent: true` and an `origin` naming the generator script.

## Order of work: top 15 proposed items in dependency order

1. FFT (radix-2 and Bluestein), with I0, sinc and polynomial root finder (Phase 0).
2. Cosine-family windows and `getWindow` (hann, hamming, blackman-harris, flat-top, boxcar, `generalCosine`).
3. Kaiser and Gaussian windows.
4. Window metrics: ENBW, coherent gain, scalloping loss (Heinzel et al. 2002 section text as published evidence; harris 1978 Table I unread).
5. `convolve`, `correlate`, `fftConvolve`.
6. `periodogram`.
7. `welch`.
8. Sample-based channel power and ENBW-correct noise density (strengthens SA-CHPWR-01, SA-RBW-01).
9. `freqz`, `freqs`.
10. ZPK, SOS and polynomial conversions (`tf2zpk`, `zpk2tf`, `zpk2sos`).
11. `buttAp` and `lp2bp` / `bilinear` ZPK forms (tied to the existing Butterworth rows), then `butter`.
12. `lfilter`, `sosfilt`.
13. `firwin` with `kaiserBeta` / `kaiserOrd`.
14. `upfirdn` and `resamplePoly`.
15. `hilbert` and the sample-based EVM measurement with constellation mappers (IQ experiments 1, 3 and 4).

The shortest path to a validated sample-based channel-power check is items 1 to 8 plus IQ experiments 2 and 3.
