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
errors dominate (high SNR).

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
