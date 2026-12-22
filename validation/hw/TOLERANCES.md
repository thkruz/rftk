# Metrics, definitions and tolerances

Every tolerance below comes from the statistics or the numerics of the estimator, written down before any recording is seen. None is
fitted to data. The harness computes them from the recording's own size and measured spectrum (`harness.ts`), and prints each one
in the report next to the difference it bounds. Round 1 uses a coverage factor of K = 5 standard deviations wherever a standard
deviation is used.

Units: full scale (FS) is 1.0 for the decoded cu8 value, and a complex exponential of amplitude 1 is 0 dBFS. N = 4096 is the
production Welch segment, M = floor(L / N) the number of segments of L samples, and f_s the sample rate from the metadata.

## 1. Metrics

| Metric | Definition | Applies to |
| --- | --- | --- |
| `noise_psd_dbfs_hz` | mean(P_k) N / (ENBW f_s) over bins with 0.1 f_s/2 <= abs(f) <= 0.8 f_s/2 and abs(f) above 1.5 kHz, in dBFS/Hz. P_k = abs(FFT(w x))^2 / (sum w)^2 (Hann), ENBW = N sum w^2 / (sum w)^2. White noise of power sigma^2 per complex sample gives E[P_k] = sigma^2 ENBW / N, so the PSD is sigma^2 / f_s. | noise |
| `noise_psd_rect_dbfs_hz` | The same with the rectangular window (ENBW = 1). | noise |
| `enbw_hann_vs_rect_db` | `noise_psd_dbfs_hz` minus `noise_psd_rect_dbfs_hz`. Zero when the ENBW correction is right. | noise |
| `parseval_total_power_db` | 10 log10(sum(P_k) / ENBW) minus 10 log10(mean abs(x)^2). Zero when the spectrum scaling is right. | both |
| `dc_i`, `dc_q`, `dc_spike_db` | Mean of I and Q; power in the 5 bins around DC against 5 times the median of bins 10 to 100. | both, reported |
| `iq_gain_imbalance_db`, `iq_phase_error_deg` | 10 log10(var I / var Q) and asin(cov(I,Q) / sqrt(var I var Q)) of the mean-removed samples. Exact for circular noise; approximate for a signal. | both, reported |
| `channel_power_dbfs` | mean(P_k over the unmasked bins in the channel) times (all bins in the channel) / ENBW, channel = 200 kHz centred on the station. The bins within 1.5 kHz of DC are masked (the RTL DC spike) and replaced by the mean of the rest. | fm |
| `acr_upper_db`, `acr_lower_db` | Channel power divided by the power of the same-width channel centred 200 kHz above or below. | fm |
| `cfo_hz` | Offset of the carrier from the station frequency: the constant term of a least-squares fit of the quadrature-demodulated frequency to constant + sinusoid at the dominant modulating frequency. | fm |
| `mod_freq_hz` | The dominant modulating frequency: Hann periodogram peak of the demodulated frequency, refined. | fm |
| `tone_deviation_hz` | Amplitude of the dominant-tone sinusoid in the demodulated frequency, from the production single-tone estimator `measureFm`. It assumes one modulating tone. For a single tone it is the peak deviation; on a broadcast it is whatever tone is strongest (a 65 Hz programme tone, say), which need not be the pilot. Agreement-graded against the reference and the truth, but never an input of the pilot rule. | fm |
| `pilot_frequency_hz` | Frequency of the stereo pilot: least squares sinusoid fit to the production demodulated increments, searched only in 19 kHz +/- 50 Hz (section 7). Independent of `mod_freq_hz`. | fm, stereo only |
| `pilot_deviation_hz` | Amplitude of that fitted pilot sinusoid in the demodulated frequency (before the demodulator gain sin(x)/x is divided out, section 5). | fm, stereo only |
| `peak_dev_empirical_hz` | Empirical peak swing: 99.9th percentile of the absolute demodulated frequency about its median, in Hz. Graded as an agreement metric (section 6); never against 75 kHz (section 6 gives the estimator's measured bias and noise inflation, and what that says about real stations). | fm |

Quadrature demodulation is angle(y[n] conj(y[n-1])) / (2 pi). The channel is extracted from the 2.048 MS/s file in one documented
way, written twice (TypeScript and NumPy): subtract the complex mean, mix the station to 0 Hz, apply a 301-tap windowed-sinc
low-pass (cutoff 110 kHz, symmetric Hann window, unity DC gain), keep every 8th output once the filter is full (256 kS/s).

Not applicable: noise metrics on an FM recording (a signal is in the band) and FM metrics on a terminated input.

## 2. Backend against backend (`backend-vs-ts`), and the matched reference

Same data, same estimator: the only difference is arithmetic. The NumPy reference in matched mode (`reference-matched`) uses the
same N, window and segments in f64.

* Spectral quantities (dB): the production FFT is f32. Higham's normwise bound for a radix-2 FFT gives a relative error of order
  eps log2(N) in the transform; spread over N bins the per-bin rms error in P units is e = 4 eps32 log2(N) sqrt(T / N), where T = sum P_k
  (eps32 = 2^-24; the factor 4 covers f32 twiddles). The relative error of a band mean is bounded by 8 (2 r + r^2) with
  r = e / sqrt(mean P in the band), plus 4 eps32 x 100 for the float32 dBFS output values. That relative bound is converted to dB, doubled
  for a ratio (ACR, `enbw_hann_vs_rect_db`). For the noise recording at N = 4096 it is about 3e-4 dB.
* Frequency quantities (Hz): the decimated IQ is rounded to f32 (relative 2^-24 on each component, so at most 2 x 2^-24 rad per
  increment), and the fits sum L terms in f64. Bound: f_dec (8 eps32 + 4 L eps64), about 0.12 Hz at 256 kS/s.

## 3. Reference with an independent estimator (`reference-independent`)

The statistical comparison. The reference runs a different Welch configuration on the same samples: N = 8192, Hann, 50 % overlap.
Both are unbiased for the band mean of the PSD, so the difference has a random part and an edge part.

* Variance of a band mean of a Welch estimate of a Gaussian process with PSD S over bins k in the band, M effective segments:
  `sd = sqrt(c sum(S_k^2) / M) / sum(S_k)`. The data's own P_k stands in for S_k. c is the bin-correlation factor of the window,
  c = 1 + 2 (rho1^2 + rho2^2) = 1.944 for Hann (rho1 = 2/3, rho2 = 1/6 are the Fourier coefficients of w^2 at lags 1 and 2 over
  the zero-lag coefficient), and 1 for the rectangular window. For white noise this is 1 / sqrt(M K / 1.944) for K bins.
* The reference has M0 = L / 8192 non-overlapped segments, 2 M0 - 1 overlapped ones, and the effective count is
  (2 M0 - 1) / (1 + 2 rho) with rho = 1/6, the power correlation of neighbouring 50 % overlapped Hann segments.
* Tolerance (relative): K sqrt(sd_prod^2 + sd_ref^2) plus the edge term (bin_prod + bin_ref) / band width: at most one bin of each
  estimator moves in or out at each end of the band. The two estimators use the same samples, so they are positively correlated and
  the independent-sum is conservative. ACR adds the same for the second channel (and the edge term twice).
* For `mod_freq_hz` and the dominant-tone `tone_deviation_hz` the independent peak search must agree within one Rayleigh cell of the demodulated record, f_dec / L_dec (1 Hz for 1 s).

The reference fits the deviation and the carrier offset at the modulating frequency the production run found (handed over as a
parameter), because a fit at a different frequency measures a different component of programme audio. It finds its own modulating
frequency independently and the two are compared as above.

## 4. Self-consistency (`consistency`)

* ENBW: Hann and rectangular PSD of the same noise agree. Tolerance K sqrt(sd_hann^2 + sd_rect^2), converted to dB (independent-sum, conservative).
* Parseval: sum(P_k)/ENBW equals the time-domain mean power. For a Gaussian process, the variance of a mean power over L samples is
  (1/L) N sum(S^2) / (sum S)^2; tolerance K sqrt(2) times its square root (two estimators).
* Gain sweep (several noise recordings): the floor does not fall when the gain rises, to K sqrt(2) sd of the band means.

## 5. Known truth (`truth`, synthetic recordings only)

A synthetic file carries a `.truth.json` with the generator's parameters.

* Noise PSD: truth is (sigma^2 (1 + g^2) + 2 q^2/12) / f_s, with sigma the analogue noise per component, g the Q gain error, q = 1/127.5 the LSB
  (Sheppard's correction for rounding to the 8-bit grid). Tolerance K sd_prod, converted to dB.
* Channel power: truth is carrier power times the Bessel-line fraction inside the channel, sum of J_k(beta)^2 over lines inside it, plus the noise
  density times the channel's bin count times the bin width. The carrier power is A^2 (1 + g^2) / 2 after the IQ imbalance. Tolerance K sd_prod
  (Gaussian-process variance of the whole band, conservative for a constant-envelope signal).
* ACR: truth is that channel power over the noise power in a noise-only channel; tolerance K sqrt(sd_ch^2 + sd_adj^2).
* Carrier offset: sample noise on the demodulated frequency is bounded by white phase noise, sigma_phi = sqrt(Pn / (2 A^2)) rad per sample
  (Pn is the noise power in the filter's noise bandwidth), increment noise sqrt(2) sigma_phi / (2 pi) f_dec. The mean over L_dec increments
  has K sd / sqrt(L_dec); the sinusoid amplitude has K sd sqrt(2 / L_dec) plus the filter's gain error over the signal extent
  (computed from the taps) times the deviation. These ignore the low-pass correlation of the noise, so they are conservative.
* Modulating frequency: one Rayleigh cell, f_dec / L_dec.
* Demodulator gain: the phase increment is the mean of the instantaneous frequency over one sample, so a tone at f is measured with gain sin(x)/x,
  x = pi f / f_dec (0.9910 at 19 kHz, f_dec = 256 kS/s; 0.9999 at 2 kHz). The truth for `tone_deviation_hz` (dominant tone) and `pilot_deviation_hz` (pilot) is the generator's deviation of that component times this gain
  (the unattenuated value would differ by 0.9 % at 19 kHz). The low-pass of the channel filter has gain error under 1e-4 at 19 kHz (computed from the taps) and enters the tolerance.
* DC, imbalance: reported, compared in the self-test with the injected values (not graded by the harness).

## 6. Empirical peak swing (`peak_dev_empirical_hz`)

Definition: s = 99.9th percentile (linear interpolation between order statistics) of abs(f - median f) in Hz, f the demodulated frequency of the
decimated channel (one value per decimated sample). It is a graded agreement metric, not a limit: the production side is computed in the
harness from the production IQ (each backend's converted IQ, the harness channel extraction, f64 phase increments), because the
production demod kernel (`increments` in `measurements.ts`) is not exported; the reference computes the same from its own f64 path.

* Backend-vs-ts and matched reference: the quantile is 1-Lipschitz in the sup norm of the data (moving every value by at most d moves any
  order statistic by at most d), so the difference is at most the largest rounding perturbation of the increments: the frequency numerical bound of section 2.
* Independent reference: it takes the same recording at decimation phase 4 of 8 (another set of samples of the same filtered signal). Variance of
  the p-quantile estimator (order statistics): var = p (1 - p) / (n_eff g(q)^2), g the density of abs(f - median) at the quantile q. g is estimated from the
  data as the count in q (1 +/- 0.05) over n 0.1 q. The increments are strongly correlated, so n_eff is not n: the exceedances of q are declustered
  (a gap of more than f_dec / 30 kHz samples starts a new cluster) and n_eff = clusters / (1 - p), which is conservative. The two estimates share data, so the
  variance of their difference is at most 2 var; tolerance K sqrt(2) sd plus the numerical bound.
* Truth (synthetic multiplex): the generator computes the same quantile on the noise-free phase increments (8-sample steps). Tolerance: K sd
  (record trimmed by the filter, other decimation phase), plus the displacement of the quantile by noise: a locally exponential tail e^(-lambda x) convolved with
  N(0, sigma^2) moves the quantile out by lambda sigma^2 / 2 (lambda from the ratio of counts either side of q, sigma from the carrier-to-noise ratio as for `cfo_hz`), plus
  K sigma / sqrt(clusters) for the mean displacement of the points near it, plus the filter's gain error over the swing + 60 kHz times s.

### Estimator bias against 75 kHz (probes, 2026-12; scratch scripts not committed)

Question: do the 79 to 88 kHz p99.9 swings of the four broadcast captures (BS.450-4 section 2.2.3.5: deviation never exceeds 75 kHz) come from the estimator or the station?

* Noise on the increments. A stereo multiplex from `synth.ts` with `peakLimitHz: 75000` (programme deviation scaled so the noise-free instantaneous frequency peaks at exactly 75 kHz, the pilot kept at 9.5 %), plus Gaussian noise at each capture's level (calibrated to the capture's increments PSD at 70 to 100 kHz, where there is no programme), run through the harness estimator (3 s, three seeds). Noise-free estimate 60.9 kHz in every case; with capture noise: fm 61.1 to 61.3, fm2-1079 61.4 to 61.6, fm2-897 63.3 to 63.5, fm2-1057 65.6 to 65.7 kHz. Noise inflates the p99.9 by 0.3, 0.6, 2.5 and 4.7 kHz. A second simulation (Gaussian multiplex hard-limited at 75 kHz, 0.2 % of samples at the limit, true p99.9 75.0 kHz) read 72.1 kHz noise-free and 72.6, 72.9, 75.0 and 77.4 kHz with the four noise levels: the estimator reads up to 3 kHz below the true swing on a limited multiplex (301-tap filter at 110 kHz and the 8-sample phase step smooth the peaks), and noise adds back at most 2.4 kHz.
* Filter cutoff and decimation on the captures (capture fm: cutoff 80, 90, 100, 110, 130 kHz gives 79.4, 80.2, 81.6, 82.4, 83.4 kHz; decimation 8, 4, 2 gives 82.4, 83.7, 84.2 kHz). A narrower multiplex low-pass (53, 60, 75 kHz) leaves fm and fm2-1079 at 81.4 to 81.7 kHz and takes fm2-897 and fm2-1057 down by 2 and 8 kHz. Selecting the top third of the carrier envelope does not remove the excess (fm 83.4, fm2-1079 84.2, fm2-897 81.2, fm2-1057 89.8 kHz), and the envelope never falls deep (no sample below 10 % of its median), so the swing is not click or fade noise.
* Multipath at a reflection ratio of 6 % and 1 to 5 microseconds delay adds at most about 0.4 to 2 kHz (analytic). Adjacent-channel beat products lie above 100 kHz and the multiplex low-pass leaves the swing unchanged, so they are not the source.

Findings. The estimator is not biased high: on a limited multiplex it reads about 3 kHz low, and noise adds back 0.3 to 4.7 kHz. Noise alone cannot reach 79 to 88 kHz. Over-deviation as received: fm (82.4 kHz, noise at most 0.3 kHz) and fm2-1079 (83.0 kHz, at most 0.6 kHz): confirmed. fm2-1057 (87.7 kHz, noise at most 4.7 kHz, still 83 kHz after correction): confirmed as received; its noise and multipath are the largest, so the transmitter share is not separable. fm2-897 (78.9 kHz against 2.5 kHz of noise inflation and 3 kHz of low bias, which cancel): suspected, not distinguishable from 75 kHz. The absolute scale is the dongle sample clock (tens of ppm, a negligible 1e-4 on the swing). "As received" is the claim; whether the transmitter is non-compliant is not decided (a BS.450 measurement uses a calibrated demodulator and a peak-hold, not a 99.9th percentile of a dongle capture). No new swing metric is defined: the p99.9 stays an agreement metric between backends and the reference, with the synthetic truth group proving the estimator on a known multiplex, and the bias above documented here instead.

## 7. Broadcast pilot rule (`pilot_deviation_hz`, `pilot_frequency_hz`)

Source: Recommendation ITU-R BS.450-4 (10/2019), Transmission standards for FM sound broadcasting at VHF, https://www.itu.int/rec/R-REC-BS.450 . Section 2.2.2.3 gives the 38 kHz sub-carrier at +/- 4 Hz and the pilot at exactly one half of it, so the pilot is 19 kHz +/- 2 Hz; section 2.2.2.4 gives the pilot amplitude as 8 to 10 % of the multiplex maximum; section 2.2.1 gives the 75 kHz maximum deviation. In short, the pilot is 19 kHz +/- 2 Hz and it deviates the carrier 8 to 10 % of the
maximum (75 kHz) deviation, i.e. 6.0 to 7.5 kHz. The window is a regulatory limit, not a tolerance, so the check is the rule; the only allowance is the
uncertainty of the estimator.

* Measurement (what the rule is graded on): the pilot is measured directly, not through the dominant tone. On each backend's production increments (the harness
  channel extraction of that backend's converted IQ, f64 phase increments) the harness fits c + a cos(2 pi f n) + b sin(2 pi f n) by least squares with f searched only in
  19 kHz +/- 50 Hz: a coarse scan (0.05 Hz steps, on the increments mixed to 19 kHz and summed in blocks of 512), then golden-section on the amplitude over the whole record. The fit is the
  maximum-likelihood estimator of a line in white noise, so the Cramer-Rao bounds below apply to it. `hwref.py` finds the line separately (Hann periodogram, 4x zero padding, peak restricted to the same window, golden-section on the amplitude)
  and does not read `mod_freq_hz`. Why the dominant-tone estimate cannot be used: `measureFm` returns the strongest line anywhere; on a 105.7 MHz capture a 65.4 Hz programme tone (6.05 kHz fitted amplitude) was stronger than the pilot, so the pilot rule fell
  to not-applicable although the pilot was present at 19 kHz. `mod_freq_hz` and `tone_deviation_hz` stay as reported values of the production estimator and are no longer read by the rule.
* Window basis: +/- 50 Hz is 25 times the rule's +/- 2 Hz, enough for the RTL-SDR sample-clock error (up to about 100 ppm: 19 kHz x 100e-6 = 1.9 Hz, which scales every demodulated frequency) and a transmitter that is out of tolerance, so a failing pilot is still found and graded
  rather than lost. It stays far below the 15 kHz audio edge and the 23 kHz stereo band, which are thousands of Hz away, so no programme content falls inside it. A fit that ends within 1 Hz of the window edge found no line inside it and is not-applicable.
* diff is the distance outside the window (zero inside) and the check passes when diff <= tol. Frequency: diff = max(0, abs(f - 19000) - 2). Injection:
  diff = max(0, 6000 - d, d - 7500) with d = A / g, A the fitted amplitude and g = sin(x)/x the demodulator gain at the fitted frequency (x = pi f / f_dec, 0.99100 at 19 kHz and 256 kS/s, section 5).
* tol, amplitude: 5 sd of the least-squares amplitude of a sinusoid in noise of per-sample variance sigma^2 over N increments, sd(A) = sqrt(2 sigma^2 / N); plus the channel filter's
  gain error at 19 kHz times A, plus the numerical bound of section 2. The sum is on the scale of A, so the tolerance on d is that sum divided by g, the same factor that scales the value.
* tol, frequency: 5 sd of the Cramer-Rao bound (Kay) for a real sinusoid, var(f) = 24 sigma^2 / ((2 pi)^2 A^2 N (N^2 - 1)) in (cycles per sample)^2, times f_dec^2, with A the fitted pilot amplitude (not the amplitude of any other tone); plus the
  numerical bound. The estimator is efficient at high SNR, so the bound is the best any estimator does. The dongle's sample-clock error (tens of ppm, 19 kHz x 50e-6 = 1 Hz) is not an estimator
  uncertainty and is not allowed for: a capture that fails only by that amount is reported, not excused.
* Other groups: backend-vs-ts and reference-matched (the reference fits the amplitude at the harness frequency) use the rounding bound of section 2; reference-independent for the frequency (the reference finds its own peak on the same samples, both are the least squares line) uses the same rounding bound; truth uses the uncertainty above.
* sigma^2: Hann periodogram of the mean-removed increments (Hz), the largest power-of-two prefix. In the guard bands 16 to 18 kHz and 20 to 22 kHz (no programme between the 15 kHz
  audio and the 23 kHz stereo band) the bin powers of Gaussian noise are exponential with mean sigma^2 sum(w^2), so their median is that mean x ln 2, which gives sigma^2.
* Detection (applicability): a stereo pilot is present when the largest bin power within 19 kHz +/- 50 Hz exceeds sigma^2 sum(w^2) ln(B / alpha), B the bins searched and alpha = 1e-6
  the false-alarm probability (exponential tail, Bonferroni over B bins). Otherwise the rule is reported not-applicable (mono, or no stereo), and so is the fit at the window edge.

Why the harness once reported 7.2 kHz where an independent SciPy probe gave 6.2 to 6.8 kHz for the same pilot: that probe took the largest bin of an unpadded
Hann FFT, so the pilot fell between bins and the scalloping loss (up to 15 % for Hann) cut the peak. With 4x zero padding the same data give 7187 Hz against the
harness 7204 Hz (least squares) over the same 4 s. The window length (whole record, first 4 s, 1 s blocks: 7190 to 7212 Hz), the channel filter gain at 19 kHz (0.99996) and the choice of filter did not matter. The demodulator's own gain at 19 kHz is 0.991 (section 5), so the pilot deviation is about 7280 Hz.

## 8. What each synthetic mutation tests

The self-test (`selftest.ts`) injects each of these and requires the named group to fail while a group the error does not touch stays green:

| Mutation | Fails | Stays green |
| --- | --- | --- |
| Metadata sample rate 2.0 MS/s instead of 2.048 | truth | |
| Noise power +10 % | truth (noise PSD) | backend-vs-ts (all backends see the same file) |
| Deviation 27.5 kHz instead of 25 kHz (single tone) | truth (`tone_deviation_hz`) | backend-vs-ts |
| Multiplex: pilot injection +10 % (9.5 % to 10.45 %) | truth (`pilot_deviation_hz`), consistency (rule: above 10 %) | backend-vs-ts, reference-matched |
| Multiplex: pilot 19005 Hz instead of 19000 Hz | truth (`pilot_frequency_hz`), consistency (rule: 5 Hz off 19 kHz, window 2 Hz) | backend-vs-ts, reference-matched |
| Multiplex with a strong 65 Hz programme tone (30 kHz deviation) that out-weighs the pilot as the dominant line: baseline | none (the pilot rule is graded and passes; `mod_freq_hz` is the 65 Hz tone) | all groups |
| The same with the pilot injection +10 % | truth (`pilot_deviation_hz`), consistency (rule: above 10 %) | backend-vs-ts, reference-matched |
| The same with the pilot 5 Hz off | truth (`pilot_frequency_hz`), consistency (rule: 5 Hz off 19 kHz) | backend-vs-ts, reference-matched |
| Multiplex: programme swing x1.25 | truth (`peak_dev_empirical_hz`) | backend-vs-ts, both references |
| Carrier offset 1 kHz off | truth (`cfo_hz`) | backend-vs-ts |
| Production input scaled 5 % (reference keeps the original) | reference-matched, reference-independent, truth | backend-vs-ts |
| One backend biased by 0.01 dB | backend-vs-ts | consistency |
| Amplitude halved for the first 768 of every 8192 samples (noise ci8, FM cu8) | verdict `unfit` (section 11), period found 8192 | |
| Amplitude at 0.91 for the first 256 of every 8192 samples (noise ci8) | nothing: fitness `marginal`, verdict stays `pass` | |
| Amplitude halved for the first 128 of every 512 samples (noise) | nothing: the change is found at 512 samples and the recording stays fit | |

## 9. Tone recordings (round 2, `tone.ts`, `reference/toneref.py`)

Recording kind `tone`: one CW tone from a tinySA (SEESII V0.3.1) through two 30 dB attenuators into the RTL-SDR, over cable. The tinySA is not a
calibrated reference: its level accuracy is unknown and its clock is not a frequency standard. Therefore no check uses the generator's absolute level
or absolute frequency. Level is graded only as steps (section 9.4), frequency only as a constant across settings (9.5), and image, spur and headroom
only as self-consistency of the one recording. Every number marked ASSUMPTION is a stated allowance for the generator, not a measurement, and is to be
replaced once the path calibration and the first round-2 capture give data (ROUND2.md). K = 5 as in section 0.

### 9.1 Metrics

N_fit = min(samples, 2^22) (the first samples), L = samples, N = 4096 the Welch segment, M = floor(L / N) non-overlapped segments, window
Blackman-Harris-4 (ENBW 2.0 bins, sidelobes below -92 dB, so a tone's leakage is far below any spur 10 bins away). P_k, ENBW as in section 1.

| Metric | Definition |
| --- | --- |
| `tone_freq_hz` | Maximum-likelihood frequency of one complex exponential in white noise, over N_fit samples (production: `measureToneFrequencies`, joint-ml; reference: maximum of the exact periodogram, found by a zero-padded FFT and a golden-section search). Hz from the centre. The mean of the fit window is removed first (both sides): the RTL DC spike is stronger than a ladder-bottom tone and the estimator takes the strongest line. |
| `tone_ppm` | Dongle clock error relative to the generator: -(f_meas - (f_tone - f_centre)) / f_tone x 1e6, f_tone the commanded frequency. A dongle clock that is fast moves LO and sampling together, so the tone appears lower. |
| `tone_power_dbfs` | 20 log10 of the fitted complex amplitude (dBFS; amplitude 1 is 0 dBFS). Least squares at the fitted frequency. |
| `tone_line_dbfs` | (sum of P_k over +-5 bins about the tone - 11 noise bins) / ENBW, in dBFS: the ENBW-corrected PSD estimate of the tone power. |
| `noise_total_dbfs` | median(P_k) N / ENBW over the bins more than 10 bins from the tone, the image (-f) and DC. Flat-equivalent noise power over the sampled band. |
| `snr_db` | `tone_line_dbfs` minus `noise_total_dbfs`. |
| `image_rejection_db` | `tone_line` over the line at -f (same width and noise subtraction). |
| `sfdr_db` | `tone_line` over the strongest line elsewhere (centres outside the excluded zones; the zones are the tone, its image and DC, +-10 bins = +-5 kHz). The spur frequency is reported. |
| `clipped_fraction` | Fraction of bytes equal to 0 or 255. |

### 9.2 Estimator statistics (what the tolerances are made of)

* sigma^2 = median(P_k) N / ENBW, the complex noise power per sample; P_t the fitted tone power.
* Frequency (Cramer-Rao bound for one complex tone, reached by the ML estimator): sd_f = (f_s / 2 pi) sqrt(6 sigma^2 / (P_t N_fit (N_fit^2 - 1))).
  With 2 M samples and 30 dB SNR this is about 1e-5 Hz: far below any real generator or dongle drift, which is why the frequency consistency
  check (9.5) is dominated by its assumptions.
* Power of the fit: sd of |a| is sigma / sqrt(2 N_fit), so sd_dB = (20 / ln 10) sqrt(sigma^2 / (2 N_fit P_t)).
* Spectral line of true power P over M segments: S = sum of 11 bins; the tone-noise cross term has variance 2 (P ENBW) n_b per segment and the
  noise-noise term 11 c n_b^2 (n_b the median bin, c the neighbour-bin correlation factor of the window, 1 + 2 sum rho_m with rho_m the power
  correlation of the Blackman-Harris-4 window, computed in `bhBinCorr`). Relative sd of the line: sqrt((2 x + 11 c x^2) / M), x = n_b / (P ENBW).
  Segments do not overlap, so they are independent.
* Median of the noise bins: relative sd 1.2533 sqrt(c / (M N_b)), N_b the number of noise bins (the sample median of N_b / c independent values of relative sd 1 / sqrt(M)).
* f32 FFT rounding of the production spectrum: `fftNumericRel` of section 2, evaluated at the quantity's bin power (the noise bin, the tone line, the spur line), times the amplification
  1 + 11 n_b / (line ENBW) of the noise subtraction for weak lines.

### 9.3 Per-recording checks

| Check | Group | Tolerance |
| --- | --- | --- |
| Frequency, power: each backend against `ts` | backend-vs-ts | K sd (CRLB) + N_fit eps64 f_s (power: K sd + 1e-6 dB). Identical data into one estimator cannot differ by more than its own sampling sd. |
| Frequency, power: NumPy periodogram maximum against production | reference-independent | The same plus a second numeric term. Two ML estimators on the same samples. |
| Spectral quantities: each backend against `ts`; NumPy against production | backend-vs-ts, reference-matched | f32 FFT bound of 9.2 (twice or four times for the backend pairs and for quantities that are differences of two bounds). |
| Image rejection, NumPy exact periodogram at -f against the Welch line | reference-independent | K sqrt(sd_a^2 + sd_b^2) in dB, sd_a from the periodogram at one frequency (noise mean sigma^2 / N, exponential, plus the cross term 2 P_i sigma^2 / N), sd_b the line sd of 9.2. When the image is below the noise the tolerance becomes large: the estimate then only bounds. |
| `tone_line_dbfs` against `tone_power_dbfs` | consistency | K sd_line in dB + 0.005 dB (the BH4 mainlobe is inside +-5 bins; the rest is below 0.001 dB). |
| Acceptance: image rejection >= 30 dB | consistency | Shortfall (zero when above) <= K sd_line in dB. The 30 dB criterion is an ASSUMPTION (typical R820T image rejection is quoted at 40 to 60 dB; 30 dB is a conservative floor, to be replaced by the first measurement). |
| Acceptance: SFDR >= 35 dB | consistency | Shortfall <= K sd_line in dB. ASSUMPTION for the same reason. Not applicable when the measurement floor (K sd of a noise-only line against the tone) is above -35 dB: the tone is too weak to show a 35 dB spur. |
| Acceptance: clipped fraction <= 1e-4 | consistency | Exact count; headroom criterion (ROUND2.md section 4). |
| Synthetic truth: frequency, ppm, power, noise, image, spur | truth | frequency K sd (CRLB); ppm K sd / f_tone; power K sd + 0.005 dB (8-bit quantisation of a dithered tone); noise K sd_median + 0.02 dB; image and spur K sd_line. |

### 9.4 Level sweep (group check over recordings at stepped generator levels)

Recordings with the same commanded tone frequency, tuner gain and attenuation, at three or more commanded levels L_i. Reference point: the highest level (index 0).
Check for each other recording: abs((P_i - P_0) - (L_i - L_0)) <= K sqrt(sd_i^2 + sd_0^2) + a + b abs(L_i - L_0), with P the fitted tone power in dB and sd the sd of
9.2. The first term is the estimator (negligible at these durations: well below 0.01 dB). The allowance is ASSUMPTION: a = 0.3 dB and b = 0.03 dB per dB of commanded step
(1.5 dB at a 40 dB step) for the tinySA's step linearity and output-level repeatability. It is conservative and is NOT a measurement; replace it after the round-2 capture
(a pass at the allowance does not show the tinySA is that good, only that the receiver and the DSP are not worse than the sum). A step that fails by more than the allowance is
either a generator step error, receiver compression (the top of the ladder) or the tone sinking into quantisation (the bottom); the report lists the step so that the cause can be told apart
by its position. Absolute level is not used.

### 9.5 Frequency consistency (group check over recordings at different tuned frequencies)

The dongle clock error is one number (ppm, 9.1), so at every tuned frequency, and every level, the measured ppm must agree with the median of all: abs(ppm_i - median) <= K sd_i / f_i x 1e6
(estimator, section 9.2) + g / f_i x 1e6 + d. ASSUMPTIONS: g = 10 Hz, the frequency programming granularity of the two synthesisers (PLL step sizes of the R820T and of the tinySA); d = 0.3 ppm, drift of the dongle
or generator clock between recordings (warm-up, temperature). Both are conservative guesses pending measurement. The test is a self-consistency check of the DSP and the hardware:
it cannot show that any frequency is right, only that the one error is the same everywhere. Needs at least two frequencies.

### 9.6 What each tone mutation tests (`tone-selftest.ts`)

| Mutation | Fails | Stays green |
| --- | --- | --- |
| One ladder step produces 3 dB less than commanded | level sweep (that step) | every per-recording check, the ppm check |
| One frequency 3 ppm off the others | ppm consistency (that recording) | every per-recording check (truth carries the injected ppm), the level sweep |
| Image rejection 20 dB instead of 45 dB | `image_rejection_db` acceptance | all other checks, both group checks |
| A spur 25 dB below the tone at +300 kHz | `sfdr_db` acceptance | all other checks, both group checks |

## 10. Estimator coverage (`coverage.ts`, `pnpm hw:coverage`)

Every tolerance above is K = 5 times a predicted standard deviation of one recording. This section checks that prediction against
reality: record the same source many times, and compare the scatter of each metric across the repeats with the standard deviation
the harness predicts for one recording. Nothing is fitted. The predicted value `sd1` is written into every metric of the report
(`MetricResult.sd1`) from the formulas of sections 4, 6 and 7, from each recording's own spectrum:

| Metric | `sd1` |
| --- | --- |
| `noise_psd_dbfs_hz`, `noise_psd_rect_dbfs_hz` | 10 / ln 10 times the relative Welch band-mean standard deviation (section 4) |
| `enbw_hann_vs_rect_db` | 10 / ln 10 times the root of the two squared relative standard deviations (the section 4 rule: independent, conservative) |
| `parseval_total_power_db` | 10 / ln 10 times sqrt 2 times the relative standard deviation of a mean power over L samples (section 4) |
| `channel_power_dbfs` | 10 / ln 10 times the relative Welch band-mean standard deviation over the channel bins |
| `pilot_frequency_hz`, `pilot_deviation_hz` | the Cramer-Rao frequency and the amplitude standard deviation of section 7 (the uncertainty without K and the allowances) |
| `peak_dev_empirical_hz` | `sdSwingHz`, the order-statistic standard deviation of section 6 |

For n repeats the script reports the empirical standard deviation s, the ratio s / sd1 (sd1 as the root mean square of the per-recording
predictions), the two-sided chi-square p-value of (n - 1) s^2 / sd1^2, the fraction of repeats farther than K sd1 from the group mean,
K sd1 divided by s (how many times larger the tolerance is than the real scatter), the lag-1 autocorrelation of the series and the
ratio again from successive differences (slow drift cancels). A lag-1 value near 1 means the repeats are not independent (drift of
the receiver or of the source), so the chi-square p-value then tests drift as much as the estimator.

Command: `pnpm hw:coverage -- --group <label>:<dir>:<noise|fm>:<centreHz>:<channelHz|->:<gainDb> ...`, where `<dir>` holds the raw
`rtl_sdr` files whose names start with `<label>`, recorded as 1,024,000 samples at 2.048 MS/s. Output: `coverage.json` and `coverage.md`.

### 10.1 First result (2026-12, one dongle, 100 repeats per group, 0.5 s each, consecutive recordings)

Terminated input, tuner gain 20.7 dB: the noise PSD scatters 0.0063 dB against 0.0072 dB predicted (ratio 0.88, p = 0.11, lag-1 -0.10, 0 %
beyond 5 sd). The estimator statistics hold for stationary Gaussian noise.

Terminated input, tuner gain 49.6 dB: ratio 6.6 (0.047 dB against 0.0072 dB), lag-1 0.92, 51 % beyond 5 sd. The scatter is a slow wander
of the level across the run (the ratio from successive differences is 1.01); the cause is suspected to be tuner and converter drift
with temperature, not measured. The tolerance is a single-recording statement and does not cover drift between recordings.

`enbw_hann_vs_rect_db` and `parseval_total_power_db`: ratios 0.19 to 0.65, so their K = 5 tolerances are 5 to 26 times the real scatter.
The two estimates in each pair are computed from the same samples and are strongly correlated, while the rule treats them as
independent (stated in section 4 as conservative). Not changed; this is the size of the allowance.

Broadcast FM (107.9 MHz, gain 20.7 dB): the pilot frequency ratio is 1.23 (p = 0.002) and the pilot amplitude 1.43, so those
tolerances (K sd1 over s of 4.1 and 3.5) cover the repeats, with 0 % and 1 % beyond. Channel power (ratio 18.9, lag-1 0.90) and the
empirical peak swing (ratio 10.1) scatter far outside the prediction because the signal itself changes between recordings (path
fading and programme content, suspected, not separated); the Welch prediction assumes a stationary Gaussian process. Their
tolerances are valid within one recording and are not an estimate of repeatability on a live signal.

## 11. Recording fitness (`fitness.ts`)

Every tolerance above assumes a stationary process. A receiver that adds or gates a signal in step with its own sample buffers
breaks that. Observed on one HackRF One compatible board (2026-12): with an antenna connected, the level changed for 0.25 to
0.4 ms once every 8192 samples, by +1 dB on one USB port and by -3 to -5 dB in the bands beside the station on another. The
production Welch estimator (N = 4096, no overlap) and the reference (N = 8192, 50 % overlap) both start at sample 0, so both are
aligned with an 8192-sample period, and their windows weight the affected samples differently. They then disagree although both
are correct, and the failed check looks like a library fault. The fitness test separates the two cases. It reads the recording
bytes only.

Detection:

1. Power per band in blocks of 128 samples (Hann window, 128-point FFT, no overlap; bins 0 and +/-1 left out). Bands: for FM the
   channel and the two adjacent channels, for noise the two sides of the noise band, and always the whole recording.
2. For each period P = 512, 1024, ... 131072 samples that fits at least 64 times, fold the block powers over P. Each period is
   first divided by its own mean, so fading and programme level changes, which are not periodic, drop out. Bin b gets the mean
   m_b over the periods (the mean over b is 1) and the standard error s_b from the spread over the periods.
3. z = max over b of |m_b - 1| / s_b. A period is significant at z >= 6. About 4000 bins are examined per recording (four
   bands, bins summing to about 1000 over the periods); at 6 standard errors the chance of a false detection is about 1e-5 for
   Gaussian bin means. The block powers are sums of 10 or more exponential variables averaged over 64 or more periods, so the
   bin means are close to Gaussian, with a somewhat heavier upper tail; 6 instead of the K = 5 used elsewhere allows for that.

Powers of two only: buffer sizes of the receivers used here are powers of two in samples. A level change at another period is
not looked for.

Effect on the checks:

A Welch estimator with Hann segments of N samples every H samples, starting at sample 0, gives folded bin b the weight
w_b = sum of w(i)^2 over every segment sample i that falls in bin b, normalised to sum 1. Its band power is biased by
sum(w_b m_b) against a plain mean over time (which is 1). The harness computes this for the production layout (N = nSeg,
H = nSeg) and the reference layout (N = nRef, H = nRef / 2) and takes, per band, the significant period where the bias is
largest. For P shorter than the segment the weights are nearly uniform and the predicted bias is near zero: such a change is
reported but does not make a recording unfit by this rule.

| Check | Predicted effect |
| --- | --- |
| `channel_power_dbfs`, reference-independent | production vs reference, channel |
| `acr_upper_db`, `acr_lower_db`, reference-independent | production vs reference, channel minus adjacent channel |
| `noise_psd_dbfs_hz`, reference-independent | production vs reference, mean of the two noise-band sides |
| `channel_power_dbfs`, `noise_psd_dbfs_hz`, truth | production vs plain mean |
| `parseval_total_power_db`, consistency | production vs plain mean, whole recording |

Rule, on the largest share of a tolerance that the predicted effect uses among these checks:

| Share of the tolerance | Fitness | Verdict |
| --- | --- | --- |
| nothing significant, or at most 50 % | fit | from the checks |
| above 50 %, at most 100 % | marginal | from the checks, and the report and the command line name the recording as marginal |
| above 100 % | unfit | `unfit` whatever the checks show; exit code non-zero |

The tolerances are 5 standard deviations. A bias of half of one leaves 2.5, where a correct library fails about 1 time in 80
instead of 1 in a million, so a pass on a marginal recording is weaker evidence and a failure may be the recording. Above 100 %
the level change alone fails the check, and the report says the failed checks are not evidence about the library.

Detection limit: a change is only counted once it is significant (z >= 6). For a short change (a few hundred samples per
period) the smallest one that is found already uses roughly 70 % of the Parseval tolerance (synthetic noise, 1 s: amplitude
0.975 for 768 of 8192 samples was not found; 0.97 was found at 77 %). Both the tolerance and the detection sharpen with the
square root of the recording length, so this ratio does not improve with longer recordings. "Fit" therefore means nothing was
found, not that the share is known to be under 50 %.

Not covered: the deviation, pilot and carrier-offset metrics (no prediction is made for them), level changes that are not
periodic in samples, and periods that are not a power of two.

Validation of the prediction on real recordings (2026-12, HackRF One compatible board, 89.7 MHz, 10 s): predicted 0.29 dB for
`acr_lower_db` where the check measured 0.294 dB; predicted 0.035 dB for `channel_power_dbfs` where it measured 0.034 dB;
predicted 0.21 dB for `acr_upper_db` where it measured 0.18 dB.
