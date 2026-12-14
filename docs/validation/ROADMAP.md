# rftk validation roadmap

Ordered by mathematical dependency, then by validation gap. A function moves to Verified in docs/validation/matrix.json only with published or analytical evidence (see README.md). Agreement with any consumer's output is never evidence. Source: the 2026-12-14 library audit (245 matrix rows: 75 Verified, 91 Implemented, 15 Unverified, 60 Missing, 4 Policy).

1. Correct the open rftk discrepancies (no new scope):
   - scintillation range to 4-55 GHz, and zero fade for x >= 7;
   - the AR 3 dB matched-efficiency test value (0.9716, not 0.9859);
   - the first-sidelobe citation (F.699-6, not RR Appendix 8);
   - Rapp p1dB overflow at large s;
   - the S.580 D/lambda >= 50 boundary;
   - DVB-S2 Eb/N0 and information rate from eta_tot.
2. Close validation gaps on functions already in rftk:
   - the unused ValEx 8.3.1 sheets and columns (A1a/A1b layers, A2_INST, P.452 omega > 0 and rburg rows);
   - P.838-3 Table 5 as a second published check;
   - exact-form tests for the M-PSK/QAM BER approximations;
   - the mismatch and return loss vectors;
   - the Doppler magnitude;
   - AN150 anchors for the analyzer.
   - Then move the 11 Unverified functions (dish pattern family, blockage, beamwidth k, notch, band-pass mapping, interference-in-band, IM C/N0, XPD polarization) to sourced forms or mark their scope.
3. Propagation completeness, using official workbooks:
   - P.840-9 clouds, then the P.618 section 2.5 total attenuation and section 4.1 XPD;
   - the P.836/P.837/P.839/P.453 maps, which unlock annual predictions;
   - P.618 frequency scaling, site diversity, and P.676 Annex 2 statistical gas.
4. Noise: P.372-16 (galactic, man-made, solar/lunar), T_mr from surface temperature, CMB, and noise-rise conversions. SignalRange's galactic fit and 275 K are replaced from here.
5. Link and interference algebra:
   - dBm power sum, remove-one-term C/N, SFD, J/S, PSD to delta-T/T;
   - the multi-carrier transponder operating point (after the amplifier models are sourced).
6. Terrestrial: P.368 ground wave (HF below 10 MHz), radio horizon, P.530 terms, and P.533 if HF sky-wave stays in scope.
7. Antenna and passive: the S.465/S.580/S.1428/S.672/S.1528 patterns, dipole and Yagi, array factor and scan loss, general polarization efficiency, lossy lines, complex reflection, couplers and hybrids.
8. Modem and instruments:
   - the exact Butterworth band-pass transform and a sourced band-stop;
   - DVB-S2 short frames, pilots and S2X; RS(255,223); FM/AM/SSB demodulation;
   - Gaussian RBW of a modulated band, sweep time, OBW/ACPR, the mixer spur chart, and TDOA/FDOA.
9. Consumers (outside this library's scope): only after the matching rows are Verified, SignalRange replaces its duplicates (3 FSPL copies, the inline dB math in 43 files, the LinkBudgetManager C/N code, inline Friis including the wrong term at rf-front-end-core.ts:387, polarization coupling, the ham dipole), then retune equipment and replay gameplay.

## Known matrix limitations (this first version)

- `source.publication` holds the audit's prose; revision, section and equation are parsed only where a pattern matched. Splitting them out row by row is part of step 2.
- `units` are heuristic and often null.
- Twelve rows have an evidence entry with no test file; the three Verified ones are SI or definition constants.
