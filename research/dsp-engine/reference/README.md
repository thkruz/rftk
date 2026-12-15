# DSP reference fixtures

Permanent, deterministic test signals with independently established expectations, for every rftk DSP backend
(TypeScript reference, WASM scalar, WASM SIMD, native). Every backend processes the same files and is judged
against the same numbers. Nothing here comes from an rftk implementation: expectations are closed-form results or
mpmath / float64 evaluations of the generating parameters.

Files (all under `fixtures/`):

| file | role |
|---|---|
| `generate.py` | seeded generator; writes `data/*` and `manifest.json` (and long records on demand) |
| `validate.py` | regenerates everything twice, checks byte identity and SHA-256 against `manifest.json` and the committed `data/` |
| `check.py` | consumer harness: checks a backend's result JSON against the expectations |
| `numpy_backend.py` | plain NumPy implementation of the interface; proves fixtures and expectations agree, and is a worked example |
| `deterministic-ber.json` | exact `bit_errors` of the NumPy receiver on the stored IQ files; `check.py` always requires an exact match (see below) |
| `deterministic_ber.py` | builds (`--write`) or verifies that file |
| `test_deterministic.py` | mutation proof: constant-zero `bit_errors` or `ber` fails the deterministic check |
| `manifest.json` | seed, generator version, per-file SHA-256, parameters, expectations with tolerances |
| `data/` | the committed records (about 15 MB) |

Pinned environment: NumPy 2.2.6, mpmath 1.3.0 (venv `D:/code/tmp/rftk-audit/scipy-scratch/venv`). The manifest records
the versions. Run with `python -I`.

```
python -I validate.py                       # determinism + hash check, exit 0 = pass
python -I numpy_backend.py out.json         # sanity backend
python -I check.py out.json [--tight] [--require-all] [-q]
python -I test_deterministic.py             # mutation proof for the exact BER check
python -I generate.py --out D --n 1048576   # long record, multiple of 65536 samples, deterministic
```

## Determinism

Master seed 20261214, generator version 1.1.0 (1.0.0 used symmetric cs8 and cs16 scaling, /127 and /32767; 1.1.0 changed to /128 and /32768, which rewrote the cs8 and cs16 files only; cf32 and cu8 files are byte-identical to 1.0.0). Fixture `id` has its own stream: `numpy.random.Generator(PCG64(SeedSequence([20261214, id])))`.
Each format of a fixture is generated from a fresh stream with the same seed, so the cf32 and cu8 files of one fixture
hold the same underlying signal. Tone and modulation phases are reduced with exact integer arithmetic (frequencies are rational
in units of 1/65536 cycle/sample) before `exp`, so long records stay accurate. Quantisation: `rint`, ties to even.
The only floating-point exposure is the platform `sin`/`cos`/`exp` of float64 (an ulp at most), hidden by float32 or integer
rounding except at rare rounding boundaries. If a platform or NumPy version changes a hash, compare against the committed
files, not the generator, and say so in the PR.

## Record format

Raw interleaved I,Q, little-endian, no header, sample rate 2 048 000 Hz, 65 536 samples (32 ms) per record unless a long record is requested.

| tag | layout | mapping from complex x (full scale = 1.0 per axis) |
|---|---|---|
| `cf32` | float32 | value as is |
| `cs16` | int16 | `round(32768 x)`, clipped to -32768..32767; decode `v / 32768` |
| `cs8` | int8 | `round(128 x)`, clipped to -128..127; decode `v / 128` |
| `cu8` | uint8 (RTL-SDR-like) | `round(127.5 + 127.5 x)`, clipped to 0..255; decode `(b - 127.5) / 127.5` |

Quantisation adds white noise of variance `step^2/12` per axis (step 1/128, 1/127.5, 1/32768), which the expectations for
these formats fold into the noise variance. For 8-bit files this assumes enough input noise to dither the rounding; the
tone_single 8-bit files have per-axis noise of 0.005 against a step of 0.0079 and are the least certain case (the NumPy sanity backend passes them).
Digital fixtures also ship `<name>.symbols` (one byte per transmitted bit, 0 or 1, in transmit order).

## Conventions (shared with `API.md` section 2.1 and 4.2)

These are the definitions the expectations use. A backend that adopts another convention converts at its boundary; it must not move the expectations.

**Integer scaling.** Signed integer IQ is divided by a power of two: `cs8 / 128`, `cs16 / 32768`. The range is therefore `[-1, 1 - 1 LSB]`, asymmetric by one code: +1.0 is not representable, the
positive rail decodes to `127/128` or `32767/32768` and the negative rail to exactly `-1`. Unsigned 8-bit uses the midpoint: `cu8 = (b - 127.5) / 127.5`, range exactly `[-1, 1]`, no code at zero (zero lies between codes 127 and 128), step `1/127.5`. The generator writes the inverse
(`rint(128 x)` clipped to `[-128, 127]`, `rint(32768 x)` clipped to `[-32768, 32767]`, `rint(127.5 + 127.5 x)` clipped to `[0, 255]`; ties to even). Quantisation step (LSB, in full-scale units) is `1/128`, `1/32768`, `1/127.5`.
Consequence: a constant-envelope tone of amplitude 1.0 clips by one LSB at the positive peak in cs8 and cs16 (the negative peak is exact). The `/127` convention of fixture generator 1.0.0 differed from `/128` by 0.068 dB (`20 log10(128/127)`), which is why the convention is now stated and fixed.

**Full scale and dBFS.** Full scale is 1.0 per real axis (I and Q each in `[-1, 1]`) after decoding. Power is the mean of `|x|^2 = I^2 + Q^2`, so a complex exponential `A exp(j...)` has power `A^2` and
`dBFS = 10 log10(power / 1.0)`; a complex tone of amplitude 1 is 0 dBFS. A real sine of amplitude 1 on one axis (I only) carries power 0.5 (-3.01 dBFS). The largest possible complex amplitude, I and Q both at the rail, is `sqrt 2` (+3.01 dBFS peak, never reached by a constant-envelope signal at the rail). dBFS is a ratio with no physical unit: it never becomes dBm without calibration (`API.md` section 4.3).

**Power spectral density.** `mean_psd_dbfs_hz = 10 log10(mean|x|^2 / fs)`, units dBFS/Hz (full-scale-squared per hertz, one sided complex baseband; the band is `-fs/2 .. fs/2`, so total power is the PSD integrated over `fs`). A periodogram bin of an `N`-point DFT of a rectangular-windowed record gives
`|X_k|^2 / N^2` as power in the bin (this is how `band_power_dbfs` is defined); the PSD of a bin is that power divided by the bin width `fs/N`.

**Windows, coherent gain and ENBW.** For window `w[n]`, `n = 0..N-1` (periodic forms for spectral analysis): coherent gain `CG = sum(w)/N`; equivalent noise bandwidth `ENBW = fs * sum(w^2) / (sum(w))^2` in hertz, in bins `ENBW_bins = N sum(w^2) / (sum w)^2`. Rectangular 1.0 bins, Hann 1.5, 4-term Blackman-Harris about 2.0044 (`a0..a3 = 0.35875, 0.48829, 0.14128, 0.01168`).
A line (tone) power is read by dividing the windowed DFT peak magnitude by `N CG` (amplitude) and squaring, then correcting for scalloping at off-bin frequencies or integrating the main lobe. Noise PSD is read as `|X_k|^2 / (fs sum(w^2))`, which is power per hertz with the window energy removed (equal to dividing the bin power by `ENBW`). A noise band power uses the same normalisation.
The log detector of a spectrum analyser adds its own bias (-2.51 dB for log-averaging of exponential periodogram bins); the fixtures' `band_power_dbfs` is the power-domain mean, not a log average.

## Metric vocabulary

Powers are in dBFS: `10 log10(|A|^2)` for a complex tone `A exp(j...)`; a complex tone of amplitude 1 is 0 dBFS.
Band power is `10 log10` of the mean `|x|^2` contained in the band (sum of `|X_k|^2 / N^2` over bins, all bands add to the total).
Frequencies are in Hz, signed, in `(-fs/2, fs/2]`. List metrics are ordered by ascending frequency (tones), by band order, by symbol order or by index.

| metric | definition |
|---|---|
| `tone_freqs_hz`, `tone_powers_dbfs` | frequency and line power of each tone; an estimator may use any window but must correct for its gain and scalloping (or integrate the line) |
| `snr_db` | total tone power over total remaining power (noise plus quantisation), whole Nyquist band |
| `total_power_dbfs`, `band_power_dbfs`, `mean_psd_dbfs_hz` | mean power; power in the bands of `meta.bands_hz` (bin range `[lo, hi)` of the 65 536-point DFT, `meta.bands_bins`); total power per hertz |
| `carrier_freq_hz`, `carrier_power_dbfs`, `am_mod_index`, `am_mod_freq_hz`, `sideband_dbc` | AM `A(1+m cos)`: carrier line, `m` as the ratio of the envelope's message amplitude to its mean, level of each sideband relative to the carrier |
| `fm_peak_deviation_hz`, `fm_mod_freq_hz`, `fm_beta`, `bessel_lines_dbfs_k_minus5_to_5` | FM: amplitude of the sinusoid in the instantaneous frequency (phase difference of consecutive samples), its frequency, ratio, and the 11 lines at `fc + k fm` |
| `evm_rms`, `ber`, `bit_errors`, `symbol_rate_hz`, `n_symbols` | digital: see "Digital reference receiver" |
| `freq_offset_hz`, `initial_phase_rad` | frequency and phase of the complex tone at sample 0 |
| `phase_offset_mod_quarter_turn_rad` | QPSK rotation phase at sample 0 (see the rotation note in the meta), wrapped to [-pi/4, pi/4) |
| `clip_fraction`, `peak_component` | fraction of samples with I or Q at a wire-format rail; largest absolute decoded I or Q value. Rails: cf32 `abs(v) >= 1 - 1e-6`; cs16 codes 32767 and -32768 (decoded `1 - 1/32768` and `-1`); cs8 codes 127 and -128 (decoded `1 - 1/128` and `-1`); cu8 codes 255 and 0 (decoded +-1) |
| `dc_i`, `dc_q`, `tone_power_dbfs` | mean of I and of Q; power of the tone after removing the mean |
| `image_rejection_db`, `image_freq_hz`, `signal_power_dbfs`, `image_power_dbfs` | tone at `f` and its image at `-f` |
| `discontinuity_indices`, `phase_jump_rad` | index of the first sample after the break; phase step in radians, wrapped to [-pi, pi) |
| `zero_runs`, `n_zero_runs` | `[start, length]` of every run of samples whose I and Q are both exactly zero |

Informational entries have tolerance `null` and are not checked.

## Result interface (what every backend implements)

One JSON file: `{"schema": "rftk-dsp-ref-result/1", "backend": "<name>", "results": {"<fixture>.<fmt>": {"<metric>": number | [numbers]}}}`.
For each id listed by `check.py --list`: load the file named in the manifest, convert to complex samples with the table above, measure,
and report the metrics. `meta` in the manifest gives the structure a real receiver would be told (number of tones, band edges,
pulse taps, symbol timing). A metric is passed when every element is within the stated tolerance. `--tight` uses `tol_tight`
(5 sigma Cramer-Rao bound, plus a deterministic leakage term for the weak-tone fixtures) where the manifest defines it, for estimators that should be efficient.
`--require-all` turns missing metrics into failures. The interface does not constrain the production API.

## Tolerance rules

A tolerance is `5 sigma` of the stated random error plus any named allowance. Five sigma gives a false-failure rate near 6e-7 per
Gaussian check. Allowances that are engineering judgement rather than derived (flagged in the basis column) are: 0.02 bin for frequency
interpolation (0.05 bin for non-data-aided QPSK), 0.1 dB for window scalloping and gain correction (0.05 dB on exact-bin tones), 0.002 for
the AM envelope detector, 0.2% for FM deviation, 0.1% for the symbol rate, 0.02 rad for phase-jump and constellation-phase estimators, 2 samples for discontinuity location.
Where the sanity backend passes with lots of margin the allowances may be tightened later; do not loosen them to make a backend pass.

Derivations used:

- Noise realisation. Complex noise of total variance `s2` has `s2/2` per axis. Realised power over `N` samples has relative standard deviation `1/sqrt(N)` (4.343/sqrt(N) dB).
- Tone amplitude. A coherent estimate of `A` has axis noise variance `s2/(2N)`, so the dB error has standard deviation `8.686 sqrt(s2/(2N))/A`.
- Tone frequency and phase (Rife-Boorstyn complex form, `n = 0..N-1`). Fisher information per sample `(2A^2/s2) [[1,n],[n,n^2]]` for `(phi, omega)` gives
  `var(omega) = (s2/2A^2) 12 / (N (N^2 - 1))` rad^2/sample^2 and `var(phi) = (s2/2A^2) 2 (2N - 1) / (N (N + 1))`. Frequency in hertz is `omega fs / 2 pi`.
- Window leakage (weak-tone fixtures). Amplitude ratio `eps = max_{|d|<=0.5} |W(sep + d)| / |W(0)| * A_strong / A_weak` with `W` the DTFT of the periodic
  4-term Blackman-Harris window (a0..a3 = 0.35875, 0.48829, 0.14128, 0.01168), evaluated in float64 over the half-bin grid an estimator may land on. Power error bound `max(20 log10(1+eps), -20 log10(1-eps))` dB, frequency bias bound `0.5 eps` bin.
  Estimators with a worse window than this must be judged on `tone_freqs_hz` alone and are expected to fail the weak-tone power metric; that is a finding about the window, not about the fixture.
- Band power of coloured noise. Bins of the periodogram are exponentially distributed with mean `S_k`; a band sum has relative variance `sum S_k^2 / (sum S_k)^2`. Windowed and averaged (Welch) estimators have at worst about twice that variance, hence the factor `sqrt(2)`; `+0.1 dB` covers band-edge leakage.
  Coloured noise is synthesised in the frequency domain as `x[m] = sum_k sqrt(S_k) z_k exp(j 2 pi k m / N)`, `z_k` unit-variance circular Gaussian, so `E|x|^2 = sum S_k` and the shape is exact (circular, periodic in the record).
- Clipping of a coherent tone of amplitude `A` at +-1 (`c = 1/A`, quadrature tone). Both axes are inside the rails when `|cos| <= c` and `|sin| <= c`, which per quadrant is an arc of length `2 asin(c) - pi/2` (positive for `c >= 1/sqrt 2`). Fraction clipped `= 2 - 4 asin(c)/pi`. Arc ends are quantised to samples: tolerance `8/N`.
  Gaussian axis noise of std `s` clipped at +-1: `q = erfc(1/(s sqrt 2))` per axis, fraction `1 - (1-q)^2`, tolerance 5 sigma binomial.
- IQ imbalance. With `Q' = g (Q cos phi + I sin phi)`, `y = mu x + nu conj(x)`, `mu = (1 + g e^{j phi})/2`, `nu = (1 - g e^{j phi})/2`, image rejection `|mu|^2/|nu|^2 = (1 + 2g cos phi + g^2) / (1 - 2g cos phi + g^2)`. The generator asserts this equals the complex-coefficient form.
- FM. `x = A exp(j(2 pi fc n/fs + beta sin(2 pi fm n/fs)))`, `beta = deviation/fm`. Lines at `fc + k fm` have amplitude `A J_k(beta)` (Jacobi-Anger), evaluated with mpmath at 40 digits.
  Carson bandwidth `2(deviation + fm)` is informational.
- AM. `x = A (1 + m cos(2 pi fm n/fs)) exp(j 2 pi fc n/fs)`: carrier `A`, each sideband `A m / 2`, i.e. `20 log10(m/2)` dBc.
- Discontinuities. Removing `M` samples of a tone at `f` cycles/sample adds a phase step `2 pi f M` (mod `2 pi`) at the join. The index is exact by construction. A single-increment estimate has noise std `sqrt(2) * sqrt(s2/2)/A` = 2e-3 rad at the fixture SNR.

### Digital reference receiver (BPSK, QPSK, 16-QAM)

Transmit: Gray-coded bits mapped per axis (bits-per-axis levels listed in `meta.constellation`, mean symbol power 1), 8 samples per symbol
(symbol rate 256 kS/s), root-raised-cosine pulse, roll-off 0.35, span 8 symbols, 65 taps, unit energy (taps in `meta.rrc_taps`, closed form of the
standard RRC impulse response with its two singular points handled analytically). 8000 symbols, the rest of the record is zero plus noise. Noise is added at the sample rate.
Receive: `y = convolve(rx, taps)`; symbol `k` is `y[64 + 8k]`; scale by the known transmit gain `meta.tx_gain_g`; remove the residual real gain `gh = sum Re(y a*) / sum |a|^2`; decide per axis by the nearest level.

- EVM. The matched filter has unit energy, so noise at the symbol instants has variance `s2` (complex) and `EVM_noise = sqrt(s2)/g`. The truncated RC pulse (RRC convolved with itself) leaves inter-symbol interference of power `2 sum_{m>=1} c_m^2` where `c_m` is the pulse autocorrelation at lag `8m` (computed in float64 and stored in `meta.isi_power`, 2.5e-4 here, 20 dB below the noise power of the 16-QAM fixture). `EVM = sqrt(s2e/g^2 + ISI)`, `s2e` including quantisation noise. Estimate of a mean of `K` exponential variables: relative std of `EVM^2` is `1/sqrt(K)`, of EVM `1/(2 sqrt K)`.
- BER. Per-axis noise std `s = EVM/sqrt 2`. For each transmitted level the probability of landing in each decision region is a difference of Gaussian CDFs (mpmath `erfc`, 40 digits); the bit error probability is the Hamming-weighted average, divided by bits per axis. ISI is folded in as extra Gaussian variance (an approximation; ISI is at least 20 dB below the noise power in every fixture).
  Tolerance 5 sigma of a binomial, times `sqrt 2` because the bits of one symbol are not independent.
- Timing and phase are known and perfect; carrier, timing and equaliser recovery are not part of this metric.

### Known limits of the expectations

- Metrics that depend on a backend's window or estimator choice (noise band powers at the edges, tone powers beside very strong tones) carry allowances that cannot be derived independently of that choice.
- `symbol_rate_hz` and `am_mod_freq_hz` are exact by construction; the tolerances are allowances for estimators, not statistics.
- 8-bit quantisation of low-level noise is not exactly white; tolerances cover the white approximation only.
- QPSK frequency and phase tolerances use twice the data-aided Cramer-Rao standard deviation as the non-data-aided estimator penalty; this factor is taken from the usual 4th-power estimator behaviour at high SNR and has not been derived here.

## Fixtures

Class 1: `tone_single`, `tone_multi`. Class 2: `ws_sep8_dr40`, `ws_sep32_dr60`, `ws_sep128_dr80`, `ws_sep512_dr90` (strong tone at -6 dBFS and bin 10000.37, weak tone `sep` bins above, `dr` dB down, noise -110 dBFS).
Class 3: `noise_white`, `noise_pink`, `noise_lorentz`. Class 4: `am`, `fm`, `bpsk`, `qpsk`, `qam16`. Class 5: `tone_cfo_phase`, `qpsk_cfo_phase`.
Class 6: `clip_tone`, `clip_noise`, `dc_offset`, `iq_g105_p2`, `iq_g100_p5`, `iq_g102_p05`. Class 7: `drop_removed`, `drop_zerofill`, `phase_step`.
Parameters of each fixture are in `manifest.json` under `meta`. The tables below are the cf32 expectations (generated from the manifest).

### am

class 4: AM, m=0.6, fm=1 kHz. Formats: cf32. Seed sequence [20261214, 10].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| am_mod_freq_hz | 1000 | 2.5 | exact; 0.08 bin allowance |
| am_mod_index | 0.6 | 0.00203906 | exact; tol = 5 sigma amplitude noise + 0.002 envelope-detector allowance |
| carrier_freq_hz | 128000 | 0.625 | exact |
| carrier_power_dbfs | -6.0206 | 0.10024 | carrier line power A^2 |
| sideband_dbc | -10.4576 | 0.1008 | each sideband has amplitude A m/2 relative to carrier amplitude A |

### bpsk

class 4: BPSK, RRC 0.35, 8 sps, EVM about 0.6. Formats: cf32. Seed sequence [20261214, 12].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| ber | 0.0092317 | 0.00768579 | exact Gray-coded per-axis Gaussian bit error probability (mpmath erfc); tol = 5 sigma binomial, x sqrt(2) for correlated bits |
| bit_errors | 73.8536 | 61.4863 | ber * transmitted bits |
| evm_rms | 0.600212 | 0.0177764 | sqrt(noise var/g^2 + exact ISI power); tol = 5 sigma of a K-symbol mean of exponential /noise/^2, +0.001 |
| n_symbols | 8000 | 0 | exact |
| symbol_rate_hz | 256000 | 256 | exact fs/sps; 0.1% estimator allowance (engineering, not derived) |

### clip_noise

class 6: Gaussian noise clipped at full scale. Formats: cf32. Seed sequence [20261214, 18].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| clip_fraction | 0.0518466 | 0.00434567 | 1-(1-erfc(1/(s sqrt2)))^2 for Gaussian axis std s=0.45 (mpmath); tol = 5 sigma binomial |
| peak_component | 1 | 1e-06 | full-scale rail |

### clip_tone

class 6: tone amplitude 1.2 hard clipped at full scale. Formats: cf32, cs16. Seed sequence [20261214, 17].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| clip_fraction | 0.745718 | 0.00012207 | closed form 2 - 4 asin(1/A)/pi: samples where I or Q is at the rail; 4 arcs, each end +-1 sample (8/N) |
| peak_component | 1 | 1e-06 | full-scale rail |

Other formats (cs16): same metrics with the format quantisation noise added to the noise variance; values and tolerances in `manifest.json`.

### dc_offset

class 6: tone plus noise with DC offset. Formats: cf32, cs8. Seed sequence [20261214, 19].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| dc_i | 0.1 | 0.000277214 | exact; the coherent tone has zero mean over the record; tol = 5 sigma mean of noise |
| dc_q | -0.05 | 0.000277214 | exact; as dc_i |
| tone_power_dbfs | -10.4576 | 0.0579972 | A^2 (coherent bin) |

Other formats (cs8): same metrics with the format quantisation noise added to the noise variance; values and tolerances in `manifest.json`.

### drop_removed

class 7: four blocks of samples removed from a tone (phase jumps). Formats: cf32. Seed sequence [20261214, 23].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| discontinuity_indices | [10000, 28000, 45000, 58000] | 2 | exact output index of the first sample after each removed block; tol +-2 samples (increment-based detectors resolve +-1) |
| dropped_samples_total | 5876 | info | info only: lengths are not recoverable from phase alone (ambiguous mod 2 pi); stored in meta |
| phase_jump_rad | [1.88239, -2.99629, 1.78934, 1.43821] | 0.02 | 2 pi f_cycles_per_sample M wrapped to [-pi,pi); 5 sigma of a single-increment estimate is 0.014 rad; 0.02 rad used |

### drop_zerofill

class 7: four blocks replaced by exact zeros. Formats: cf32, cs16. Seed sequence [20261214, 24].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| n_zero_runs | 4 | 0 | exact |
| zero_runs | [[10000, 4096], [30000, 16384], [50000, 1], [60000, 7]] | 0 | exact [start index, length] of runs of samples with I=Q=0 exactly; no tolerance |

Other formats (cs16): same metrics with the format quantisation noise added to the noise variance; values and tolerances in `manifest.json`.

### fm

class 4: FM, deviation 5 kHz, fm=1 kHz (beta=5). Formats: cf32. Seed sequence [20261214, 11].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| bessel_lines_dbfs_k_minus5_to_5 | [-17.6831, -14.1719 ... (11)] | [0.100919, 0.100613 ... (11)] | A^2 J_k(beta)^2 (mpmath 40 digits) for spectral lines at fc + k fm |
| carrier_freq_hz | 128000 | 0.625 | exact (centre of Bessel pattern) |
| carson_bandwidth_hz | 12000 | info | info only: 2(deviation + fm), a rule of thumb, not checked |
| fm_beta | 5 | 0.0280063 | dev/fm |
| fm_mod_freq_hz | 1000 | 2.5 | exact |
| fm_peak_deviation_hz | 5000 | 28.0063 | exact; sinusoid fit to instantaneous frequency; 5 sigma phase-difference noise + 0.2% allowance |

### iq_g100_p5

class 6: IQ gain 1.00, phase 5 deg. Formats: cf32. Seed sequence [20261214, 21].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| image_freq_hz | -256000 | 0.625 | mirror of the tone frequency |
| image_power_dbfs | -33.227 | 0.0500557 | /nu/^2 A^2 |
| image_rejection_db | 27.1981 | 0.100058 | 10log10((1+2g cos(phi)+g^2)/(1-2g cos(phi)+g^2)); closed form; tol = tone power tols summed (noise + 0.05 dB + window leakage of the signal tone into the image bin) |
| signal_power_dbfs | -6.02887 | 0.0500024 | /mu/^2 A^2 |

### iq_g102_p05

class 6: IQ gain 1.02, phase 0.5 deg. Formats: cf32. Seed sequence [20261214, 22].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| image_freq_hz | -256000 | 0.625 | mirror of the tone frequency |
| image_power_dbfs | -45.2499 | 0.0502224 | /nu/^2 A^2 |
| image_rejection_db | 39.3156 | 0.100225 | 10log10((1+2g cos(phi)+g^2)/(1-2g cos(phi)+g^2)); closed form; tol = tone power tols summed (noise + 0.05 dB + window leakage of the signal tone into the image bin) |
| signal_power_dbfs | -5.93426 | 0.0500024 | /mu/^2 A^2 |

### iq_g105_p2

class 6: IQ gain 1.05, phase 2 deg. Formats: cf32. Seed sequence [20261214, 20].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| image_freq_hz | -256000 | 0.625 | mirror of the tone frequency |
| image_power_dbfs | -36.2671 | 0.0500791 | /nu/^2 A^2 |
| image_rejection_db | 30.4597 | 0.100081 | 10log10((1+2g cos(phi)+g^2)/(1-2g cos(phi)+g^2)); closed form; tol = tone power tols summed (noise + 0.05 dB + window leakage of the signal tone into the image bin) |
| signal_power_dbfs | -5.80744 | 0.0500023 | /mu/^2 A^2 |

### noise_lorentz

class 3: one-pole low-pass shaped noise. Formats: cf32. Seed sequence [20261214, 9].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| band_power_dbfs | [-28.2047, -22.59 ... (11)] | [0.358446, 0.59945 ... (11)] | sum of S_k over bins [lo,hi); tol = 5 sigma of exponential bins, x sqrt(2) for windowed (Welch) estimators, + 0.1 dB edge leakage |
| total_power_dbfs | -13.0103 | 0.286205 | mean /x/^2 of a periodogram with exponential bins: relative std sqrt(sum S^2)/sum S |

### noise_pink

class 3: 1/f noise (floor at 16 bins), frequency-domain synthesis. Formats: cf32. Seed sequence [20261214, 8].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| band_power_dbfs | [-23.9598, -23.9602 ... (11)] | [0.311955, 0.523903 ... (11)] | sum of S_k over bins [lo,hi); tol = 5 sigma of exponential bins, x sqrt(2) for windowed (Welch) estimators, + 0.1 dB edge leakage |
| total_power_dbfs | -13.0103 | 0.639435 | mean /x/^2 of a periodogram with exponential bins: relative std sqrt(sum S^2)/sum S |

### noise_white

class 3: white Gaussian noise, known PSD. Formats: cf32, cs8, cu8. Seed sequence [20261214, 7].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| band_power_dbfs | [-26.0206, -26.0206 ... (8)] | [0.439289, 0.439289 ... (8)] | sum of S_k over bins [lo,hi); tol = 5 sigma of exponential bins, x sqrt(2) for windowed (Welch) estimators, + 0.1 dB edge leakage |
| mean_psd_dbfs_hz | -80.103 | 0.0948223 | total power over fs (flat spectrum) |
| total_power_dbfs | -16.9897 | 0.0948223 | mean /x/^2 of a periodogram with exponential bins: relative std sqrt(sum S^2)/sum S |

Other formats (cs8, cu8): same metrics with the format quantisation noise added to the noise variance; values and tolerances in `manifest.json`.

### phase_step

class 7: two phase steps, no samples lost. Formats: cf32. Seed sequence [20261214, 25].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| discontinuity_indices | [30000, 50000] | 2 | exact index of the first sample with the new phase; tol +-2 samples |
| phase_jump_rad | [1, -0.7] | 0.02 | exact applied step; 5 sigma single-increment estimate 0.014 rad; 0.02 rad used |

### qam16

class 4: 16-QAM Gray, RRC 0.35, 8 sps, EVM about 0.15. Formats: cf32. Seed sequence [20261214, 14].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| ber | 0.00113605 | 0.00136281 | exact Gray-coded per-axis Gaussian bit error probability (mpmath erfc); tol = 5 sigma binomial, x sqrt(2) for correlated bits |
| bit_errors | 36.3536 | 43.61 | ber * transmitted bits |
| evm_rms | 0.150845 | 0.00521623 | sqrt(noise var/g^2 + exact ISI power); tol = 5 sigma of a K-symbol mean of exponential /noise/^2, +0.001 |
| n_symbols | 8000 | 0 | exact |
| symbol_rate_hz | 256000 | 256 | exact fs/sps; 0.1% estimator allowance (engineering, not derived) |

### qpsk

class 4: QPSK, RRC 0.35, 8 sps, EVM about 0.4. Formats: cf32, cu8. Seed sequence [20261214, 13].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| ber | 0.0062445 | 0.00446616 | exact Gray-coded per-axis Gaussian bit error probability (mpmath erfc); tol = 5 sigma binomial, x sqrt(2) for correlated bits |
| bit_errors | 99.912 | 71.4585 | ber * transmitted bits |
| evm_rms | 0.400317 | 0.0121892 | sqrt(noise var/g^2 + exact ISI power); tol = 5 sigma of a K-symbol mean of exponential /noise/^2, +0.001 |
| n_symbols | 8000 | 0 | exact |
| symbol_rate_hz | 256000 | 256 | exact fs/sps; 0.1% estimator allowance (engineering, not derived) |

Other formats (cu8): same metrics with the format quantisation noise added to the noise variance; values and tolerances in `manifest.json`.

### qpsk_cfo_phase

class 5: QPSK with carrier frequency and phase offset. Formats: cf32. Seed sequence [20261214, 16].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| freq_offset_hz | 400 | 1.70198 | exact; 5 x 2 sigma (non-data-aided = 2x data-aided CRB std) + 0.05 bin |
| phase_offset_mod_quarter_turn_rad | 0.3 | 0.0358099 | exact phase at n=0 of the rotation, wrapped to [-pi/4, pi/4); 5 x 2 sigma + 0.02 rad (matched filter smoothing of the rotation) |

### tone_cfo_phase

class 5: tone with known frequency and phase offset. Formats: cf32. Seed sequence [20261214, 15].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| freq_offset_hz | 3136.56 | 0.625 | exact generating offset from the tuned centre |
| initial_phase_rad | 1 | 0.0737053 | exact phase at n=0 (wrapped to [-pi,pi)); 5 sigma CRB + pi*0.02 rad for a 0.02 bin frequency allowance referred to n=0 |

### tone_multi

class 1: three tones (two negative-frequency side), SNR from total power. Formats: cf32, cs16. Seed sequence [20261214, 2].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| snr_db | 53.6642 | 0.186023 | total tone power over total noise power (incl. quantisation); tol = 5 sigma realised noise power + power tol |
| tone_freqs_hz | [-375008, 93765.6, 625025] | [0.625, 0.625, 0.625] | exact generating frequency; tol = max(5 sigma CRB, 0.02 bin) + leakage bias |
| tone_powers_dbfs | [-7.9588, -12.0412, -20] | [0.1003, 0.10048, 0.1012] | 10log10(A^2), A the complex tone amplitude; tol = 5 sigma amplitude noise + 0.1 dB estimator + leakage bound |

Other formats (cs16): same metrics with the format quantisation noise added to the noise variance; values and tolerances in `manifest.json`.

### tone_single

class 1: one off-bin tone, 40 dB SNR. Formats: cf32, cs16, cs8, cu8. Seed sequence [20261214, 1].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| snr_db | 40 | 0.186023 | total tone power over total noise power (incl. quantisation); tol = 5 sigma realised noise power + power tol |
| tone_freqs_hz | [228793] | [0.625] | exact generating frequency; tol = max(5 sigma CRB, 0.02 bin) + leakage bias |
| tone_powers_dbfs | [-3.09804] | [0.1012] | 10log10(A^2), A the complex tone amplitude; tol = 5 sigma amplitude noise + 0.1 dB estimator + leakage bound |

Other formats (cs16, cs8, cu8): same metrics with the format quantisation noise added to the noise variance; values and tolerances in `manifest.json`.

### ws_sep128_dr80

class 2: 128 bins, 80 dB. Formats: cf32. Seed sequence [20261214, 5].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| leakage_amp_ratio_at_weak_tone | 0.00405455 | info | info: max_{/d/<=0.5 bin} /W(sep+d)///W(0)/ * As/Aw of the periodic 4-term Blackman-Harris window |
| tone_freqs_hz | [312512, 316512] | [0.625, 0.688352] | exact generating frequency; tol = max(5 sigma CRB, 0.02 bin) + leakage bias |
| tone_powers_dbfs | [-6.0206, -86.0206] | [0.100001, 0.142876] | 10log10(A^2), A the complex tone amplitude; tol = 5 sigma amplitude noise + 0.1 dB estimator + leakage bound |

### ws_sep32_dr60

class 2: 32 bins, 60 dB. Formats: cf32. Seed sequence [20261214, 4].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| leakage_amp_ratio_at_weak_tone | 0.000927055 | info | info: max_{/d/<=0.5 bin} /W(sep+d)///W(0)/ * As/Aw of the periodic 4-term Blackman-Harris window |
| tone_freqs_hz | [312512, 313512] | [0.625, 0.639485] | exact generating frequency; tol = max(5 sigma CRB, 0.02 bin) + leakage bias |
| tone_powers_dbfs | [-6.0206, -66.0206] | [0.100001, 0.108815] | 10log10(A^2), A the complex tone amplitude; tol = 5 sigma amplitude noise + 0.1 dB estimator + leakage bound |

### ws_sep512_dr90

class 2: 512 bins, 90 dB. Formats: cf32. Seed sequence [20261214, 6].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| leakage_amp_ratio_at_weak_tone | 0.00328567 | info | info: max_{/d/<=0.5 bin} /W(sep+d)///W(0)/ * As/Aw of the periodic 4-term Blackman-Harris window |
| tone_freqs_hz | [312512, 328512] | [0.625, 0.676339] | exact generating frequency; tol = max(5 sigma CRB, 0.02 bin) + leakage bias |
| tone_powers_dbfs | [-6.0206, -96.0206] | [0.100001, 0.152578] | 10log10(A^2), A the complex tone amplitude; tol = 5 sigma amplitude noise + 0.1 dB estimator + leakage bound |

### ws_sep8_dr40

class 2: weak tone 8 bins from a strong one, 40 dB down. Formats: cf32. Seed sequence [20261214, 3].

Expected values (format cf32):

| metric | value | tolerance | basis |
|---|---|---|---|
| leakage_amp_ratio_at_weak_tone | 0.00221104 | info | info: max_{/d/<=0.5 bin} /W(sep+d)///W(0)/ * As/Aw of the periodic 4-term Blackman-Harris window |
| tone_freqs_hz | [312512, 312762] | [0.625003, 0.659548] | exact generating frequency; tol = max(5 sigma CRB, 0.02 bin) + leakage bias |
| tone_powers_dbfs | [-6.0206, -46.0206] | [0.100001, 0.119302] | 10log10(A^2), A the complex tone amplitude; tol = 5 sigma amplitude noise + 0.1 dB estimator + leakage bound |


## Deterministic BER check

Besides the analytical `ber` and `bit_errors` expectations (wide binomial windows), `check.py` always compares against
`deterministic-ber.json`: `bit_errors` must equal the NumPy receiver's integer count on the exact stored IQ file (bpsk.cf32, qpsk.cf32,
qpsk.cu8, qam16.cf32), and `ber` must equal `bit_errors / n_bits` within 1e-15 relative (n_bits is the fixture's `.symbols` length, 32000 for
qam16). Results appear on a separate `deterministic:` line and in the exit status. See `../MISSING-METRICS.md`.
