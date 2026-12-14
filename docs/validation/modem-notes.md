# Modem derivations and source notes

Written 2026-12-14 for the Phase 2 modem batch. Where no readable copy of a textbook exists (Proakis and Salehi,
Sklar, Abramowitz and Stegun, Widrow, IEEE Std 1241, Bussgang), the equation is derived here from stated
assumptions and then checked numerically against an independent evaluation (mpmath 60 digits; the scripts are in
`validation/reference/`). Those books are cited in the matrix as **unconfirmed**: nothing here says they print the same
form. Readable sources used: ETSI EN 302 307-1 V1.4.1 (2014-11) (PDF read with pypdf), DLMF chapter 7 (online),
K. H. Lundberg, "Analog-to-Digital Converter Testing", MIT, 2002, section 1.2 (PDF read).

Symbols: Es symbol energy, Eb information-bit energy, N0 one-sided noise density (W/Hz), Rs symbol rate, M
constellation size, k = log2 M, Q the Gaussian upper tail.

## 1. Error rates over AWGN (src/modem/error-rate.ts)

Assumptions: ideal coherent detection with a matched filter, perfect carrier and timing, Gaussian noise of one-sided
density N0, equiprobable symbols, Gray mapping where a bit error rate is stated.

**Q and erfc.** Q(x) = P(Z > x) for Z ~ N(0,1) = integral from x to infinity of exp(-t^2/2)/sqrt(2 pi) dt. The
substitution t = sqrt(2) s gives Q(x) = (1/sqrt(pi)) integral from x/sqrt(2) of exp(-s^2) ds. DLMF 7.2.2 defines
erfc z = (2/sqrt(pi)) integral from z of exp(-t^2) dt, so Q(x) = erfc(x / sqrt 2) / 2. The script integrates the
normal density directly by quadrature and compares with erfc/2 (agreement below 1e-40) and with `scipy.stats.norm.sf`
(below 1e-13).

**Matched-filter output.** After the matched filter the decision variable for an antipodal pair of energy Es is
+-sqrt(Es) plus Gaussian noise of variance N0/2 (per real dimension).

**BPSK.** Signals +-sqrt(Eb), threshold 0: Pb = P(N > sqrt(Eb)) with N of variance N0/2, so Pb = Q(sqrt(2 Eb/N0)).

**QPSK, Gray.** Two orthogonal BPSK on the in-phase and quadrature axes, each carrying one bit with energy Eb = Es/2
and independent noise of variance N0/2. Bit error rate = Q(sqrt(2 Eb/N0)) = Q(sqrt(Es/N0)). A symbol is correct only
if both axes are, so SER = 1 - (1 - p)^2 = 2p - p^2 with p = Q(sqrt(Es/N0)) (exact).

**M-PSK nearest neighbour.** Points sqrt(Es) exp(j 2 pi i / M). The distance to a neighbour is 2 sqrt(Es) sin(pi/M); the
pairwise error probability to one neighbour is Q(d / (2 sigma)) with sigma^2 = N0/2, i.e. Q(sqrt(2 Es/N0) sin(pi/M)).
Two nearest neighbours bound the decision region (union bound, edges only), so SER ~ 2 Q(sqrt(2 Es/N0) sin(pi/M)).
This overestimates the exact SER (overlap of the two half-planes is counted twice and the wedge is smaller than the
two half-planes' union) and converges to it at high Es/N0. Exact reference in the script: the phase of
sqrt(Es) + complex Gaussian has the density p(phi) = e^(-Es/N0) / (2 pi) + sqrt(Es/(4 pi N0)) cos(phi)
exp(-(Es/N0) sin^2 phi) (1 + erf(sqrt(Es/N0) cos phi)); integrating it over a wedge of width 2 pi / M centred on
each symbol gives the exact transition probabilities, hence the exact Gray bit error rate (sum over transitions
of probability times Hamming distance of the Gray labels, divided by M k). Craig's form
SER = (1/pi) integral from 0 to pi - pi/M of exp(-(Es/N0) sin^2(pi/M) / sin^2 theta) d theta is used for the exact
SER; the script asserts that it equals 2p - p^2 at M = 4 and Q(sqrt(2 Es/N0)) at M = 2 to 1e-35, and the wedge
probabilities from the density sum to 1 within 1e-30.

**M-PSK bit error rate.** BER ~ SER / k: one bit error per symbol error to an adjacent symbol, valid when adjacent
errors dominate (high SNR). Limits kept with the rows: it assumes Gray mapping, inherits the SER approximation (an overestimate of
the exact SER, meaningful only below a result of about 0.1, can exceed 1 at very low Es/N0), is poorest at low Es/N0, and
is not tested at SER above 1e-6 or against an exact Gray BER for M = 4, 32, 64.

**Square M-QAM.** M = L^2, each axis an L-level PAM with levels (2 i - L + 1) d, i = 0 to L-1, thresholds midway.
Each axis has mean square level d^2 (L^2 - 1) / 3, so Es = 2 d^2 (L^2 - 1) / 3 = 2 d^2 (M - 1) / 3. With
sigma^2 = N0/2 this gives d^2 / sigma^2 = 3 Es / ((M - 1) N0), the tail argument d / sigma. The two outer levels err on one side only
(probability Q(d/sigma)), the L - 2 inner levels err on both sides (2 Q(d/sigma)), so the per-axis symbol error is
Pc = (2 (L - 1) / L) Q(d / sigma) = 2 (1 - 1/sqrt M) Q(sqrt(3 Es / ((M - 1) N0))). Both axes independent:
SER = 1 - (1 - Pc)^2. The script enumerates every transition probability between PAM regions (not the closed form)
and asserts equality with the closed Pc to 1e-40, then uses the enumeration for the exact Gray bit error rate.
At M = 4 the form reduces to the QPSK result.

**Numerical note (finding F7).** 1 - (1 - Pc)^2 subtracts numbers near 1; the result has an absolute error of
about 1e-16, so the relative error is about 1e-16 / SER. Observed (rftk against the 60-digit values): relative error
4e-14 at SER 1e-3, 1e-10 at 1e-6, 2e-8 at 1e-9 and 9e-5 at 1e-12, identical output 1.000088900582341e-12 for all four
M at the 1e-12 target (the result is quantised in steps of 1.1e-16).

## 2. Pulse shaping, bandwidth and Es/N0 relations

Script: `validation/reference/modem-pulse-shaping-p2.py` (mpmath, 60 digits). Test: `test/p2modem-pulse-shaping.test.ts`.

**Spectra.** The only printed source is ETSI EN 302 307-1 V1.4.1 clause 5.6: the root-raised-cosine amplitude
H(f) = 1 below fN (1 - a), sqrt(1/2 + 1/2 sin[(pi / (2 fN)) (fN - f) / a]) between fN (1 - a) and fN (1 + a), 0 above,
with fN = Rs / 2. The script evaluates that sine form directly. The raised cosine is RC = H^2 = 1/2 + 1/2 sin(...),
which is the textbook raised cosine because both forms are the same function (the sine is a shifted cosine). The
unit-energy RRC used by rftk is H / sqrt(Rs), so that the integral of its square over f is 1 (Parseval); the script checks
the integral of H^2 over all f is 1 Rs at every roll-off, by quadrature split at the corner frequencies.

**Impulses.** The time-domain pulses are the inverse Fourier transforms, p(t) = integral of RC(f) exp(j 2 pi f t) df, evaluated
by mpmath quadrature over [0, fN (1 - a)] and [fN (1 - a), fN (1 + a)] with the cosine kernel (both spectra are even and real).
At Rs = 1 the closed form of p(t) is sinc(t) cos(pi a t) / (1 - 4 a^2 t^2) and has a removable singularity at t = 1 / (2 a); the RRC
closed form has one at t = 1 / (4 a) and its value at t = 0 is 1 - a + 4 a / pi. The quadrature has neither singularity, so it
checks the closed forms at those points and in their neighbourhood (1e-6, 1e-7, 1e-8 symbol periods either side). Roll-off 0 is the sinc
(inverse transform of the brick wall). The RRC impulse in rftk carries the sqrt(Rs) of the unit-energy normalisation, so the test divides it out.

**Bandwidths.** H is exactly zero above fN (1 + a), so the null-to-null occupied bandwidth is 2 fN (1 + a) = Rs (1 + a), and
its inverse is the symbol rate from occupied bandwidth. At Rs = 27.5 Msym/s the three printed roll-offs give 37.125, 34.375 and 33 MHz.
The noise bandwidth of the matched filter is the integral of RC over f, which is Rs (RC satisfies the Nyquist criterion, so its aliased sum is 1 and the
integral equals the value of the aliased sum times Rs); the script integrates it numerically at five roll-offs. The partial power integral is the
same quadrature over a sub-interval, tested on signed, one-sided and straddling spans.

**dB relations.** With carrier power C, noise density N0, symbol rate Rs and noise bandwidth B: Es = C / Rs (energy per symbol), N = N0 B,
so C/N = (Es Rs) / (N0 B), Es/N0 = C/N + 10 log10 (B / Rs). Directly from the definition, Es/N0 = C - N0 - 10 log10 Rs in dBW and dBW/Hz.
With m bits per symbol and code rate r the information bit energy is Eb = Es / (m r), so Eb/N0 = Es/N0 - 10 log10 (m r); this is the
relation printed under ETSI EN 302 307-1 Table 13 ("Eb/N0 = Es/N0 - 10 log10 (eta_tot)") with eta_tot = m r when there is no
framing overhead. The information rate is Rs m r. The script evaluates each with mpmath log10 at literal inputs.

## 3. DVB-S2 MODCOD rows

Script: `validation/reference/modem-dvbs2-p2.py`. Test: `test/p2modem-dvbs2-modcod.test.ts`.

**Table 13 and mapping.** The Es/N0 thresholds are the 28 printed values of ETSI EN 302 307-1 V1.4.1 (2014-11) Table 13 (QPSK 11,
8PSK 6, 16APSK 6, 32APSK 5), typed into the test and compared with the printed text layer of the PDF by a throw-away script on
2026-12-14 (28 of 28 rows equal in family, code rate, spectral efficiency and Es/N0). The bits per symbol are printed in clause 5.4
("parallelism level = eta_MOD 2 for QPSK, 3 for 8PSK, 4 for 16APSK, 5 for 32APSK"). As a second, separate check the printed spectral
efficiency eta_tot divided by (bits x nominal code rate) must lie between 0.96 and 1: eta_tot carries the framing overhead (PL header, 80 BCH bits)
that the bare product lacks, so it is a little smaller (observed 0.9888 for QPSK 1/2 up to 0.9967 at the high rates).

**Code-rate labels.** `codeRateValue` is the ratio k/n of the label; the expected value is the exact fraction converted to the nearest double.
The label is nominal: the LDPC code actually used has k_ldpc / n_ldpc of 16200/64800 for rate 1/4 and so on, a different question that this row does not claim (see the next paragraph for the actual-rate functions).

**Actual LDPC rate, FEC rate and total spectral efficiency (normal and short FECFRAME).** Script: `validation/reference/modem-dvbs2-rates.py`.
Test: `test/modem-dvbs2-rates.test.ts`. Sources: EN 302 307-1 V1.4.1 Table 5a (page 22, normal, n_ldpc 64 800), Table 5b (page 23, short,
n_ldpc 16 200, with the printed "Effective LDPC Rate" column), clause 5.5 and Figure 13 (page 31), Table 11 (S per XFECFRAME, page 31),
clause 5.5.2 (PLHEADER is one 90-symbol slot, page 31), clause 5.5.3 (pilot block of 36 symbols, first one 16 slots after the PLHEADER,
none where it would meet the next SOF, page 33). The label of `codeRateValue` is nominal. The actual LDPC rate is k_ldpc / n_ldpc and the
combined FEC rate is Kbch / n_ldpc (BCH parity included). They equal the label on the normal frame (LDPC) and differ from it on the short
frame for 1/4 (3240/16200 = 1/5), 1/2 (7200/16200 = 4/9), 3/4 (11880/16200 = 11/15), 4/5 (12600/16200 = 7/9) and 5/6 (13320/16200 = 37/45).
Derivation of the total efficiency: the XFECFRAME has n_ldpc / b symbols (b bits per symbol), i.e. S = n_ldpc / (90 b) slots of 90 symbols
(Table 11 prints S = 360, 240, 180, 144 normal and 90, 60, 45, 36 short). The PLHEADER adds one slot. With pilots a 36-symbol block follows
each complete group of 16 slots, except after the last slot (it would meet the next SOF), so the number of blocks is int((S - 1) / 16)
and PLFRAME = 90 (S + 1) + 36 int((S - 1) / 16). A BBFRAME carries Kbch - 80 user bits (80-bit BBHEADER), so
eta_tot = (Kbch - 80) / PLFRAME bit/symbol, the same quantity Table 13 prints for the normal frame without pilots (28 of 28 reproduced by
`dvbS2SpectralEfficiency`). The Python reference does not use the closed form: it lays the frame out slot by slot and adds a pilot block
after every 16th slot that is not the last. Result: the new function and `dvbS2SpectralEfficiency` agree exactly for all 28 normal MODCODs
with and without pilots (no discrepancy). Short frames are not printed in any efficiency table; Table 11 percentages (98.90, 98.36, 97.83,
97.30) are reproduced from the layout.

**Required C/N.** From section 2, Es/N0 = C/N + 10 log10(B/Rs), so C/N = Es/N0 - 10 log10(B/Rs); the reference evaluates it with mpmath log10 at six cases.

## 4. ADC quantisation, clipping and SNR combination

Script: `validation/reference/modem-adc-p2.py`. Test: `test/p2modem-adc.test.ts`.

**Full-scale sine SQNR.** Lundberg, "Analog-to-Digital Converter Testing" (MIT, 2002), section 1.2 "Resolution and Quantization Noise"
derives a uniform quantisation error with E{e^2} = VQ^2 / 12 and a full-scale sine of rms VFS / (2 sqrt 2) = 2^N VQ / (2 sqrt 2), giving
SNR = 20 log10(2^N sqrt(3/2)) = 6.02 N + 1.76 dB. Its Figure 5 prints 37.9, 49.9, 62.0, 74.0, 86.0 and 98.1 dB for 6, 8, 10, 12, 14 and 16 bits;
the test compares with those to 0.05 dB and with the mpmath form at every N from 1 to 32. The formula is unnumbered in the note.
Widrow, IEEE Std 1241 and the ADI tutorial MT-001 (cited by the code) could not be read: unconfirmed, not relied on.

**In-band share.** The same note says the FFT noise floor per bin lies 10 log2(M/2) dB below the rms quantisation noise, which is
the statement that the noise is spread evenly over fs/2. With white noise of total power Pq over fs/2, the part inside a bandwidth Rs is Pq Rs / (fs/2),
so the carrier-to-quantisation-noise ratio in Rs is the full-band SNR (carrier level relative to a full-scale sine, finding F5) plus 10 log10((fs/2)/Rs).
This assumes white noise: not checked for periodic or very low-level signals, and no simulation of a modulated carrier was run.

**Clipping.** x is zero-mean Gaussian with unit variance and y = clip(x, -g, g), g = clip level / rms = sqrt(2 x 10^(-L/10)) for a composite at L dBFS (the
composite rms is L relative to a full-scale sine, so rms^2 = 10^(L/10) / 2 of the squared full scale). Write y = a x + d with a = E[x y] / E[x^2] = E[x y]; then
E[d x] = 0 and the distortion power is E[d^2] = E[y^2] - a^2 (this decomposition is Bussgang's theorem for Gaussian input; the reference book was not readable, the
two lines above prove it for this case). SDR = a^2 / E[d^2]. The script evaluates E[x y] and E[y^2] by mpmath quadrature at 120 digits (levels +3 to -20 dBFS),
and at -25 dBFS with the closed form in mpmath at 400 digits (asserted equal to the quadrature at -10 dBFS to 1e-100). At -30 dBFS the true SDR is 10^439, beyond double
precision, and rftk returns Infinity as documented.

**Combination.** Independent distortion powers add: 1/SNR_eff = sum 1/SNR_i in linear power, so SNR_eff(dB) = -10 log10 sum 10^(-t_i/10). The Es/N0 penalty is the Es/N0
minus the combined value (the Es/N0 itself is one of the terms).

## 5. Demodulator filter distortion

Script: `validation/reference/modem-demod-filter-p2.py`. Test: `test/p2modem-demod-filter.test.ts`.

rftk folds the pulse and noise spectra into the Nyquist zone and integrates there. The script checks the same quantities in the time domain,
which is how a receiver sees them. With symbols of unit power, a pulse p(t) with transform G(f) = RC(f) sqrt(F(f)) (the transmit and receive RRC
filters and a filter of power response F between them) and Rs = 1:
- the decision sample is s_0 p_0 plus ISI sum_{k != 0} s_{-k} p_k, so the signal power is |p_0|^2 and the ISI power is sum_{k != 0} |p_k|^2, with p_k the pulse
  sampled at the symbol instants, p_k = integral G(f) exp(j 2 pi f k) df. The noise at the decision sample has autocorrelation n_k = N0 integral RC(f) F(f) exp(j 2 pi f k) df,
  and n_0 relative to the unfiltered integral of RC (which is 1) is the noise power, so the matched-filter-and-sampler SNR is |p_0|^2 / (n_0 / (Es/N0) + sum |p_k|^2).
- A linear equaliser with 2L + 1 taps c_j minimises E|s_0 - sum c_j^* y_j|^2 for the received samples y; the normal equations are R c = p with
  R_ij = sum_m p_{i-m} conj(p_{j-m}) + n_{i-j} / (Es/N0) and the minimum error is J = 1 - p^H R^-1 p. The unbiased output SNR is (1 - J) / J. The script solves it for
  L = 100 and L = 200 and asserts they agree within 2e-3 (observed below 1e-3, all at roll-off 1 where the pulse is longest), then stores the L = 200 value as the stand-in for the infinite equaliser.
The frequency-domain model of rftk (sampling once per symbol folds G and the noise spectrum into the Nyquist zone; ISI = mean(Gf^2) - mean(Gf)^2 by Parseval)
is a different route to the same numbers. Observed agreement: signal, noise, ISI and both SNRs within 2e-9 relative at the 2048-point default zone for 54 cases.
The six filters include two that are not even in frequency (a Gaussian centred at +0.1 Rs and a one-sided notch), which need the complex pulse.
Proakis and Salehi sec. 9.4-2 (cited by the code) was not readable: unconfirmed, not relied on.

## 6. Numerical precision fixes (Phase 1)

Script: `validation/reference/modem-precision-p3.py`. Test: `test/p3modem-precision.test.ts`. Both fixes are exact algebraic rewrites; the mathematics is unchanged.

**Square QAM.** SER = 1 - (1 - Pc)^2 = 2 Pc - Pc^2 = Pc (2 - Pc). The first form subtracts two numbers near 1, so for small Pc the result keeps only about
16 + log10(SER) digits (relative error 8.9e-5 at SER 1e-12). Pc (2 - Pc) has one subtraction of 2 - Pc with Pc <= 1, no cancellation, relative error a few eps
on top of the error of Q. The bit error rate SER / log2(M) inherits the fix. The reference keeps the original expression and evaluates it at 120 mpmath digits.

**Raised cosine** p(x) = sinc(x) cos(pi a x) / (1 - (2 a x)^2), x = t Rs, even in x. The cosine and the denominator both vanish at x0 = 1/(2a); in double precision
cos(pi a x) loses its relative accuracy there (an absolute error about 1e-16 divided by a denominator of size d). Put x = x0 + dx, dx = x - 1/(2a). Then
cos(pi a x) = cos(pi/2 + pi a dx) = -sin(pi a dx) and 1 - (2 a x)^2 = 1 - (1 + 2 a dx)^2 = -4 a dx (1 + a dx), so exactly

  p = (pi/4) sinc(x) sinc(a dx) / (1 + a dx),   sinc(y) = sin(pi y) / (pi y).

No division by a small number remains; the value at dx = 0 is the limit (pi/4) sinc(1/(2a)), as before.

**Root raised cosine** h(x) / sqrt(Rs) = [sin(pi x (1 - a)) + 4 a x cos(pi x (1 + a))] / [pi x (1 - (4 a x)^2)], singular at x0 = 1/(4a). With dx = x - x0 and
the product formula sin A + sin B = 2 sin((A + B)/2) cos((A - B)/2) applied to sin(pi x (1 - a)) + cos(pi x (1 + a)) = sin(pi x (1 - a)) + sin(pi/2 - pi x (1 + a)):

  sin(pi x (1 - a)) + cos(pi x (1 + a)) = -2 sin(pi a dx) cos(pi x - pi/4),   4 a x = 1 + 4 a dx,
  numerator = -2 sin(pi a dx) cos(pi x - pi/4) + 4 a dx cos(pi x (1 + a)),   1 - (4 a x)^2 = -4 a dx (2 + 4 a dx).

Dividing numerator and denominator by -4 a dx:

  h / sqrt(Rs) = [(pi/2) sinc(a dx) cos(pi x - pi/4) - cos(pi x (1 + a))] / [pi x (2 + 4 a dx)].

**Why this form and where it applies.** Both identities are exact for every x > 0, so no truncation error exists and no Taylor series is needed. The switch point only has to be
where the original form is already stable. In the original form the quantity that cancels is the numerator (RC: cos; RRC: the sum of two terms of size about 1) against a
denominator of size |1 - u| (u = 2 a x for RC, 4 a x for RRC, and 1 - u^2 = (1 - u)(1 + u) with 1 + u >= 1). The amplification of the rounding error eps of the numerator is therefore
at most about 1 / (|1 - u| (1 + u)): 2 at |1 - u| = 1/2 and below 1 beyond, which is a few ulp, not a loss of digits. The new form is used where |1 - u| < 1/2 and the original elsewhere. The choice is
the point where the original's amplification is 2, not tuned against the tests; the reference grid straddles it (d = 0.25/a and 0.125/a symbol periods, plus and minus 1e-9 relative) and the error is the same on both sides.

**Error bound.** In the new forms each factor (sinc, cos, the denominator 1 + a dx or 2 + 4 a dx, bounded away from 0 by 1/2 in the region) has relative error of a few eps. The only
other source is dx itself: 1/(2a) or 1/(4a) is rounded (relative eps), so dx has an absolute error up to eps x0, which moves the result by at most max|p'| eps x0
(the function is smooth there, p' of order 1 at roll-off 1 and smaller at small a, where x0 is large). Together this is a few eps of the peak value 1 (RC) or sqrt(Rs) (RRC), independent of the
distance d from the singularity, in contrast to 1e-16 / d before. Measured against mpmath (50 digits, exact double inputs, 7 roll-offs 0.01 to 1, d = 1e-14 to 1e-1 both
sides, both families, and the switch point): maximum absolute error 3.3e-16 (about 1.5 ulp of 1). The tests assert 1e-15.
