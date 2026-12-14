# Validation bibliography

Every reference the validation matrix relies on, with the exact equation or definition used and where it sits in the
source. Source text is not reproduced; equations are restated in the form rftk implements. Retrieval date for all
entries first added in the refs batch: 2026-12-14. Entries marked "from the HQ library" were read from the local RF
library copy (`hq/references/rf`), entries marked "downloaded" from the URL given. Matrix rows cite the same sources in
`docs/validation/matrix.json`; derivations are in `docs/validation/derivations.md`.

## Refs batch (amplifier, phase noise, Ruze, antenna)

### Rapp 1991

- Citation: C. Rapp, "Effects of HPA-nonlinearity on a 4-DPSK/OFDM-signal for a digital sound broadcasting system",
  Proc. 2nd European Conference on Satellite Communications, Liege, 22-24 October 1991, ESA SP-332, pp. 179-184.
- URL: https://mediapool.hm.edu/media/fk04/fk04_lokal/professoren_4/rapp/ecsc91.pdf (image-only PDF, read from page
  images). Retrieved 2026-12-14.
- Equations used: (11) Saleh AM/AM `g(A) = aA A / (1 + bA A^2)` and (12) AM/PM `Phi(A) = aPhi A^2 / (1 + bPhi A^2)`,
  printed p. 180, section 3.1 (TWTA); (13) parameters `aA = 1.00, bA = 0.25, aPhi = 0.26, bPhi = 0.25`, p. 180;
  (14) SSPA `g(A) = v A / (1 + (v A/A0)^(2p))^(1/(2p))`, p. 181, section 3.2; (15) the `p -> infinity` limiter;
  (16) output back-off `OBO = 10 log10(P0/Ps)`; Fig. 1 (AM/PM axis 0 to 60 degrees).
- The paper states the normalisation (small-signal gain 1, equal saturated power P0) and prints no gain/Psat
  conversion; the conversion is derived in `derivations.md#amplifier-curves`. The unit of Phi is not stated in the text
  (radians are consistent with Fig. 1).
- Rows: `salehAmplitude`, `salehPhaseRad`, `rappAmplitude`, `envelopeResponse`, `outputBackoffFromSaturationDb` and the
  derived amplifier rows. The original Saleh (1981) paper was not read.

### NIST SP 250-90 (Hati et al.)

- Citation: A. Hati, C. W. Nelson, D. A. Howe, "Calibration Uncertainty for the NIST PM/AM Noise Standards",
  NIST Special Publication 250-90.
- URL: https://tf.nist.gov/general/pdf/2582.pdf (downloaded 2026-12-14, text extractable).
- Equations used: (3) `S_phi(f) = <phi_rms^2(f)>/BW`, rad^2/Hz (double-sideband); (4) `L(f) = S_phi(f)/2`, single-sideband,
  dBc/Hz; (11)-(12) `L(f) = S_phi/2 = phi_peak^2/(4 BW) = P_SSB/Pc`; (13) the small-angle condition (integrated PM noise
  well below 0.01 rad^2), section 2.1.
- Rows: `phaseNoiseResidualJitterRad2`, `phaseNoiseSnrLimitDb`, `combinePhaseNoiseDbcHz`.

### NIST 1840 (Howe 2002)

- Citation: D. A. Howe, "Measuring Clock Jitter at 100 GHz from PM Noise Measurements", IEEE conference paper, 2002
  (NIST publication 1840).
- URL: https://tf.nist.gov/general/pdf/1840.pdf (downloaded 2026-12-14, image-only PDF, read from page images).
- Equations used: (5) jitter as the rms of timing error; (9) `x/T = -delta nu/nu0 = delta phi/(2 pi nu0 T)` (period,
  frequency and phase deviation); (11) `sigma^2 = integral S df` (Parseval); (12) `sigma_phi^2 = 2 integral L(f) |H(f)|^2 df`
  with `S_phi = 2 L(f)` for `delta phi << 1`; (13) the timing variance `sigma_x^2 = (1/(2 (pi nu0)^2)) integral L |H|^2 df`.
  rftk uses (12) with `H = 1`. Printed pages 14 to 17 of the proceedings.
- Rows: `phaseNoiseResidualJitterRad2`, `phaseNoiseSnrLimitDb`.

### TI SLYT379 (jitter and SNR)

- Citation: T. Neu, "Clock jitter analyzed in the time domain, Part 1", Texas Instruments, Analog Applications Journal
  3Q 2010, SLYT379.
- URL: https://www.ti.com/lit/an/slyt379/slyt379.pdf (downloaded 2026-12-14).
- Equation used: (2) `SNR_jitter(dBc) = -20 log10(2 pi f_in t_jitter)`, section "SNR degradation caused by clock jitter".
  The note prints the relation without its limits (sinusoid, jitter only, small error); the limits are stated in
  `derivations.md#phase-noise`. The relation is not implemented in `src/modem/adc.ts` (no jitter term there); it is
  the independent reference for `phaseNoiseSnrLimitDb` with `sigma_phi = 2 pi f_in t_jitter`.

### GBT Memo 302

- Citation: D. T. Frayer, R. J. Maddalena, S. White, G. Watts, A. Kepley, J. Li, A. I. Harris, "Calibration of Argus
  and the 4mm Receiver on the GBT", GBT Memo 302, Green Bank Observatory, 2019-06-05.
- URL: https://www.gb.nrao.edu/scienceDocs/GBT_302.pdf (downloaded 2026-12-14, text extractable).
- Equations and data used: (8) `eta_a = eta_0 exp[-(4 pi sigma/lambda)^2]` with `eta_0 = 0.71`, section 2; section 4.2.2
  (aperture efficiencies consistent with eq. 8 for an effective 235 um); Table 2 (86 GHz: `sigma = 235 +/- 15 um`,
  `eta_a = 0.347 +/- 0.032`); the 230 um optimal-surface value in section 2.
- Rows: `ruzeEfficiency`, `ruzeLossDb`.

### NRAO 25M Memo 134 (ESSCO)

- Citation: Electronic Space Systems Corporation and ESSCO Collins Ltd, "The Performance and Economics of Radome-Enclosed
  Antenna Subsystems", 25 m millimeter-wave telescope memo no. 134, National Radio Astronomy Observatory, January 1980.
- URL: https://library.nrao.edu/public/memos/25/25M/25M_134.pdf (retrieved 2026-12-14; scanned PDF with a text layer, the
  Figure 1 formula was read from the page image).
- Locations used: Figure 1 (PDF page 7, printed page 5), aperture blockage efficiency `K = G/G_0 = (1/A_0^2)
  [A_0 - A_1 - ICR (A_2 + A_3)]^2` with illumination-weighted areas and `ICR` the average induced current ratio; K = 0.83
  (about -0.8 dB, exposed design) and K = 0.94 (about -0.3 dB, radome-enclosed design) for a 13.7 m reflector; section I.A
  (PDF page 6) efficiency factors; section I.B (PDF pages 10 to 11) support blockage, sidelobes and noise temperature.
  Cites Ruze, CAMROC Technical Memorandum 19 (MIT Lincoln Laboratory, 1967) and Lantz (NASA Goddard, 1969), not read.
- Row: `blockageEfficiency` (context for the derivation, not an independent check of `(1 - a)^2`; the printed K values
  rest on areas and ICR values the memo does not give).

### ITU-R F.1245-3

- Citation: Recommendation ITU-R F.1245-3 (01/2019), "Mathematical model of average and related radiation patterns for
  point-to-point fixed wireless system antennas for use in interference assessment in the frequency range from 1 GHz to
  86 GHz".
- URL: https://www.itu.int/dms_pubrec/itu-r/rec/f/R-REC-F.1245-3-201901-I!!PDF-E.pdf (downloaded 2026-12-14).
- Locations used: recommends 2.1.1, 2.1.2 (D/lambda > 100) and 2.2.1, 2.2.2 (D/lambda <= 100): main lobe
  `Gmax - 2.5e-3 (D phi/lambda)^2`, `G1 = 2 + 15 log10(D/lambda)`, `phi_m = 20 (lambda/D) sqrt(Gmax - G1)`,
  `phi_r = 12.02 (D/lambda)^-0.6`, the `29 - 25 log10(phi)` and `39 - 5 log10(D/lambda) - 25 log10(phi)` regions and the
  constant floors; Notes 2 (`20 log10(D/lambda) ~ Gmax - 7.7`), 4, 5 and 7 (half-power angle about `35 lambda/D`).
  The equations are unnumbered; the clause numbers locate them.
- Row: `f1245AveragePatternDbi`.

## Batch 2 and earlier sources recorded here for completeness

### ITU-R SM.337-6

- Citation: Recommendation ITU-R SM.337-6, "Frequency and distance separations" (2008).
- URL: https://www.itu.int/rec/R-REC-SM.337/en (ITU catalogue entry).
- Locations used: the frequency-dependent rejection definition, equation (2) `FDR = 10 log10( integral P(f) df / integral P(f)|H(f+df)|^2 df )`,
  and the off-channel form (7) with infinite limits. rftk specialises to a flat PSD and a unit-gain brick-wall receiver
  (derived in `derivations.md#interference-power-in-band`).
- Row: `interferencePowerInBandW`.

### ITU Handbook on Satellite Communications (FSS)

- Citation: ITU-R Study Group 4, Handbook on Satellite Communications (Fixed-Satellite Service), 3rd edition, 2002
  (R-HDB-42-2002).
- URL: https://www.itu.int/pub/R-HDB-42-2002 (ITU catalogue entry).
- Locations used: sections 2.1.5.2 (intermodulation treated as noise, the term (C/N0)IM), 2.3.4.2 (IM assimilated to white
  noise), 2.3.4.3 relation (35) `(c/n0)_total^-1 = (c/n0)_u^-1 + (c/n0)_d^-1 + (c/n0)_i^-1 + (c/n0)_p^-1`; Annex 2
  Table AN2-3d. The Handbook prints no conversion from an IM power to C/N0; it is derived
  (`derivations.md#intermod-cn0`).
- Row: `intermodCarrierToNoiseDensityDbHz`.

### ITU-R P.525-4

- Citation: Recommendation ITU-R P.525-4 (08/2019), "Calculation of free-space attenuation".
- URL: https://www.itu.int/rec/R-REC-P.525/en (ITU catalogue entry).
- Locations used: section 2.2, free-space basic transmission loss: (3) `Lbf = 20 log10(4 pi d/lambda)` and (4)
  `Lbf = 32.4 + 20 log10 f(MHz) + 20 log10 d(km)`; the same relations appear in NAWCWD TP 8347 section 4-3 pp. 4-3.3
  to 4-3.4, eqs. [9] and [11].
- Row: `freeSpacePathLossDb`.

## Earlier antenna and hardware sources (cited in the matrix)

- NAWCWD TP 8347, Electronic Warfare and Radar Systems Engineering Handbook, 4th edition (October 2013): section 3-1
  rules of thumb (p. 3-1.1 rule 1 aperture gain; rule 7 beamwidth `70 lambda/d`), section 3-2 (polarization, Table 1,
  axial ratio p. 3-2.2). Rows: `apertureGainDbi`, `halfPowerBeamwidthDeg`, polarization rows. From the HQ library.
- ITU-R S.672-4 (09/1997), Annex 1 recommends 1, eq. (1) `G(psi) = Gm - 3 (psi/psi_b)^2`: row `dishMainLobeGainDbi`
  (the `-12 (theta/theta3)^2` form with `psi_b = theta3/2`; kept as an approximation).
- ITU-R S.580-6 (recommends 1, Note 5) and S.465-6 (01/2010, recommends 2): envelope rows.
- ITU-R F.699-6 (04/2004) recommends 2.1 and 2.2: `G1 = 2 + 15 log10(D/lambda)`, row `firstSidelobeLevelDbi`.
- Keysight Application Note 150, Spectrum Analysis Basics, 5952-0292, chapter 6 (TOI and third-order products): row
  `carrierToIm3FromOip3Db` and the spectrum-analyzer rows.
