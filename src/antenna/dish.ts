/**
 * Parabolic-dish antenna math: aperture gain, surface-error (Ruze) and blockage efficiency, half-power beamwidth,
 * the ITU-R S.580 / S.465 sidelobe envelopes and a composite off-axis pattern for pointing loss.
 *
 * Gain is quoted at the aperture (feed flange); feed loss is charged separately by the caller.
 */
import { wavelengthM } from '../core/fundamentals';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';

/**
 * Aperture gain of a circular reflector, dBi: 10 log10(eta (pi D / lambda)^2).
 * `efficiency` is the total aperture efficiency (0, 1], including any surface-error and blockage factors the caller
 * has applied (see {@link ruzeEfficiency}, {@link blockageEfficiency}). Valid for D/lambda >> 1.
 */
export function apertureGainDbi(params: { diameterM: number; frequencyHz: number; efficiency: number }): number {
  requirePositive('diameterM', params.diameterM, 'm');
  requireRange('efficiency', params.efficiency, Number.MIN_VALUE, 1, '');
  const k = (Math.PI * params.diameterM) / wavelengthM(params.frequencyHz);
  return 10 * Math.log10(params.efficiency * k * k);
}

/**
 * Ruze surface-error efficiency: exp(-(4 pi sigma / lambda)^2), sigma the rms surface error normal to the aperture
 * (Ruze, "Antenna tolerance theory", Proc. IEEE 54(4), 1966). Valid for small, uncorrelated errors
 * (sigma well below lambda / 4 pi); it is not clamped here.
 */
export function ruzeEfficiency(params: { surfaceRmsM: number; frequencyHz: number }): number {
  requireNonNegative('surfaceRmsM', params.surfaceRmsM, 'm');
  const x = (4 * Math.PI * params.surfaceRmsM) / wavelengthM(params.frequencyHz);
  return Math.exp(-(x * x));
}

/** Ruze surface-error loss, dB (positive): -10 log10(exp(-(4 pi sigma / lambda)^2)). */
export function ruzeLossDb(params: { surfaceRmsM: number; frequencyHz: number }): number {
  // -10 log10(exp(-x^2)) = 10 x^2 log10(e), directly: the efficiency exp(-x^2) underflows for x^2 above 745.
  requireNonNegative('surfaceRmsM', params.surfaceRmsM, 'm');
  const x = (4 * Math.PI * params.surfaceRmsM) / wavelengthM(params.frequencyHz);
  return (10 * x * x) / Math.LN10;
}

/**
 * Aperture blockage gain efficiency (1 - a)^2 for an obstruction (subreflector, struts) covering the fraction `a`
 * of the aperture area, under uniform illumination and fixed input power: the blocked area contributes no field, so
 * the on-axis field falls by (1 - a) and the gain by its square, and the power that hits the blockage is lost.
 *
 * This is the gain efficiency G / G0 (normalised to the input power). It is not the directivity normalised to the
 * power actually radiated, which is (1 - a)^2 / (1 - a) = 1 - a for a uniform field. rftk returns the gain
 * efficiency. A tapered illumination concentrates the field at the centre, so a central blockage costs more than
 * this value (for example a parabolic taper to -10 dB at the edge with a = 0.1 gives 0.728, not 0.81); this
 * function does not model a taper. Struts and subreflector scattering are ignored (NRAO 25M memo 134 Figure 1
 * K = [A0 - A1 - ICR (A2 + A3)]^2 / A0^2 with illumination-weighted areas is the general form;
 * this is its ICR = 1, uniform-illumination, single-blockage special case).
 * See docs/validation/derivations.md#antenna-ruze-blockage.
 */
export function blockageEfficiency(params: { blockedAreaFraction: number }): number {
  requireRange('blockedAreaFraction', params.blockedAreaFraction, 0, 1, '');
  return (1 - params.blockedAreaFraction) ** 2;
}

/**
 * Half-power (-3 dB) beamwidth of a dish, degrees: k lambda / D. The constant `kFactorDeg` is the caller's
 * illumination-dependent factor in degrees. The sourced value is k = 70 (NAWCWD TP 8347 p. 3-1.1 rule 7,
 * BW = 70 lambda / d); any other k is the caller's own model and is not backed by a source here.
 */
export function halfPowerBeamwidthDeg(params: { diameterM: number; frequencyHz: number; kFactorDeg: number }): number {
  requirePositive('diameterM', params.diameterM, 'm');
  requirePositive('kFactorDeg', params.kFactorDeg, 'deg');
  return (params.kFactorDeg * wavelengthM(params.frequencyHz)) / params.diameterM;
}

/** Which ITU-R co-polar sidelobe envelope applies. */
export type SidelobeEnvelope = 's580' | 's465';

/**
 * ITU-R S.580-6 co-polar sidelobe envelope (a regulatory MAXIMUM envelope for earth-station antennas, not a measured
 * pattern), dBi at `offAxisDeg`: 29 - 25 log10(theta) to 20 deg, -3.5 dBi to 26.3 deg, 32 - 25 log10(theta) to
 * 48 deg, -10 dBi beyond. The standard defines it from 100 lambda / D out; nearer in, use the main-lobe model.
 */
export function s580EnvelopeDbi(offAxisDeg: number): number {
  requirePositive('offAxisDeg', offAxisDeg, 'deg');
  if (offAxisDeg >= 48) return -10;
  if (offAxisDeg <= 20) return 29 - 25 * Math.log10(offAxisDeg);
  return Math.max(-10, Math.min(-3.5, 32 - 25 * Math.log10(offAxisDeg)));
}

/**
 * ITU-R S.465-6 co-polar sidelobe envelope (regulatory maximum, not a measured pattern), dBi at `offAxisDeg`:
 * 32 - 25 log10(theta) to 48 deg, -10 dBi beyond. Defined from 1 deg out.
 */
export function s465EnvelopeDbi(offAxisDeg: number): number {
  requirePositive('offAxisDeg', offAxisDeg, 'deg');
  if (offAxisDeg >= 48) return -10;
  return Math.max(-10, 32 - 25 * Math.log10(offAxisDeg));
}

/**
 * First-sidelobe level G1 = 2 + 15 log10(D / lambda), dBi: "gain of the first side-lobe" in ITU-R F.699-6 (04/2004)
 * recommends 2.1 (D/lambda > 100) and 2.2 (D/lambda <= 100), a reference pattern for fixed wireless system antennas,
 * 1 GHz to about 70 GHz. The equation is unnumbered; the same G1 serves both ranges. It is not from the Radio
 * Regulations (earlier versions of this comment said Appendix 8; no such source was found). Later F.699 revisions
 * (-7, -8) were not read. S.1428-1 uses -1 + 15 log10(D / lambda) for non-GSO earth stations, 3 dB lower.
 */
export function firstSidelobeLevelDbi(params: { diameterM: number; frequencyHz: number }): number {
  requirePositive('diameterM', params.diameterM, 'm');
  return 2 + 15 * Math.log10(params.diameterM / wavelengthM(params.frequencyHz));
}

/**
 * Parabolic main-lobe approximation, dBi: peak - 12 (theta / theta3)^2, theta3 the half-power beamwidth. Exactly
 * -3 dB at theta3 / 2. Only meaningful in the main lobe; it keeps falling without bound further out.
 */
export function dishMainLobeGainDbi(params: { peakGainDbi: number; offAxisDeg: number; beamwidthDeg: number }): number {
  requireFinite('peakGainDbi', params.peakGainDbi);
  requireNonNegative('offAxisDeg', params.offAxisDeg, 'deg');
  requirePositive('beamwidthDeg', params.beamwidthDeg, 'deg');
  return params.peakGainDbi - 12 * (params.offAxisDeg / params.beamwidthDeg) ** 2;
}

/**
 * Off-axis angle, degrees, at which the parabolic main lobe of `dishMainLobeGainDbi` has fallen to `firstSidelobeDbi`:
 * the inverse theta = beamwidth sqrt((peak - G1) / 12) of G = peak - 12 (theta / beamwidth)^2 (ITU-R S.672-4 Annex 1
 * eq. (1) with psi_b = beamwidth / 2). It is the point where the main-lobe parabola meets a sidelobe plateau. 0 when the
 * two levels are equal. A peak below the sidelobe level has no main lobe above the plateau and throws. No minimum drop
 * (such as 3 dB) is imposed: that is caller policy.
 */
export function dishMainLobeEdgeDeg(params: { peakGainDbi: number; firstSidelobeDbi: number; beamwidthDeg: number }): number {
  requireFinite('peakGainDbi', params.peakGainDbi);
  requireFinite('firstSidelobeDbi', params.firstSidelobeDbi);
  requirePositive('beamwidthDeg', params.beamwidthDeg, 'deg');
  const drop = params.peakGainDbi - params.firstSidelobeDbi;
  if (drop < 0) {
    throw new RftkDomainError(`peakGainDbi = ${params.peakGainDbi} is below firstSidelobeDbi = ${params.firstSidelobeDbi}`);
  }
  return params.beamwidthDeg * Math.sqrt(drop / 12);
}

/**
 * Composite dish pattern used for off-axis (pointing and adjacent-satellite) loss, dBi. It is an engineering
 * composite, not a standard pattern: the larger of the parabolic main lobe and the sidelobe floor, where the floor is
 * the lower of G1 and the chosen ITU envelope, all capped at the peak. The ITU envelopes are maxima, so the floor
 * is a worst-case estimate of sidelobe level, not a measured sidelobe. When `envelope` is omitted, S.580 is chosen for
 * D / lambda >= 50 (S.580-6 Note 3: it applies to D / lambda greater than or equal to 50; S.465-6 recommends 2 uses the same
 * 50 as the limit between its two phi_min rules) and S.465 below.
 * Copolar only.
 */
export function dishPatternGainDbi(params: {
  peakGainDbi: number;
  offAxisDeg: number;
  beamwidthDeg: number;
  diameterM: number;
  frequencyHz: number;
  envelope?: SidelobeEnvelope;
}): number {
  const mainLobe = dishMainLobeGainDbi(params);
  if (params.offAxisDeg === 0) return params.peakGainDbi;
  const dOverLambda = params.diameterM / wavelengthM(params.frequencyHz);
  const envelope = params.envelope ?? (dOverLambda >= 50 ? 's580' : 's465');
  const env = envelope === 's580' ? s580EnvelopeDbi(params.offAxisDeg) : s465EnvelopeDbi(params.offAxisDeg);
  if (envelope !== 's580' && envelope !== 's465') throw new RftkDomainError(`unknown envelope ${String(envelope)}`);
  const floor = Math.min(firstSidelobeLevelDbi(params), env);
  return Math.min(params.peakGainDbi, Math.max(mainLobe, floor));
}

/** Pointing loss, dB (positive): peak gain minus the composite pattern gain at the pointing error. */
export function dishPointingLossDb(params: {
  peakGainDbi: number;
  pointingErrorDeg: number;
  beamwidthDeg: number;
  diameterM: number;
  frequencyHz: number;
  envelope?: SidelobeEnvelope;
}): number {
  return params.peakGainDbi - dishPatternGainDbi({ ...params, offAxisDeg: params.pointingErrorDeg });
}
