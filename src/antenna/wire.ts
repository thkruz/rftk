/**
 * Far-field pattern of a centre-fed thin linear dipole with the sinusoidal current distribution of a resonant TEM line
 * (Staelin, Electromagnetics and Applications, MIT 6.013, section 11.2, equations 11.2.7 and 11.2.8).
 */
import { SPEED_OF_LIGHT_M_PER_S } from '../core/constants';
import { requireFinite, requirePositive } from '../core/validate';

/**
 * Field-strength pattern F(theta) = |cos(pi L / lambda cos(theta)) - cos(pi L / lambda)| / sin(theta) of a thin dipole of
 * length L (`lengthWavelengths` = L / lambda) at angle `thetaDeg` from the dipole axis. The value is the factor of equation
 * 11.2.7 that multiplies the constant j eta I0 / (2 pi r); for the half-wave dipole of equation 11.2.8 it is
 * cos(pi/2 cos theta) / sin theta with peak 1 at 90 degrees, and it is 0 on the axis (theta = 0 and 180 degrees) for any
 * length. Power pattern: the square. The current maximum I0 is taken as the reference, so the factor is not normalised to
 * its own peak for lengths other than a half wave (the peak moves off 90 degrees above about 1.25 wavelengths).
 */
export function dipoleFieldPattern(params: { lengthWavelengths: number; thetaDeg: number }): number {
  requirePositive('lengthWavelengths', params.lengthWavelengths, 'wavelengths');
  requireFinite('thetaDeg', params.thetaDeg);
  const th = (params.thetaDeg * Math.PI) / 180;
  const s = Math.sin(th);
  // sin(theta) is rounded to ~1e-16 at 180 degrees; the pattern tends to 0 on the axis
  if (Math.abs(s) < 1e-12) return 0;
  const half = Math.PI * params.lengthWavelengths;
  return Math.abs((Math.cos(half * Math.cos(th)) - Math.cos(half)) / s);
}

/**
 * Resonant frequency of a centre-fed wire dipole of total length L: f0 = k c / (2 L). `shorteningFactor` k is the end-effect
 * factor that makes the resonant length a fraction k of the free-space half wavelength. k = 1 is the free-space half
 * wavelength itself; it is not resonant for a real wire (Balanis, Antenna Theory 4th ed., section 4.6, gives an input
 * impedance of about 73 + j42.5 ohm at L = lambda / 2, so the dipole must be shortened for zero reactance). Resonance needs
 * k below 1: about 0.95 for thin wire, which is the "468 / f(MHz) feet" rule of the ARRL Antenna Book (dipole chapter),
 * 468 / (c / 2 in ft MHz). k depends on the wire diameter and is supplied by the caller; the function does not predict
 * it and does not clamp it to 1.
 */
export function halfWaveDipoleResonanceHz(params: { totalLengthM: number; shorteningFactor: number }): number {
  requirePositive('totalLengthM', params.totalLengthM, 'm');
  requirePositive('shorteningFactor', params.shorteningFactor, '');
  return (params.shorteningFactor * SPEED_OF_LIGHT_M_PER_S) / (2 * params.totalLengthM);
}

/** Inverse of {@link halfWaveDipoleResonanceHz}: total length L = k c / (2 f0) of a dipole resonant at `frequencyHz`. */
export function halfWaveDipoleLengthM(params: { frequencyHz: number; shorteningFactor: number }): number {
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  requirePositive('shorteningFactor', params.shorteningFactor, '');
  return (params.shorteningFactor * SPEED_OF_LIGHT_M_PER_S) / (2 * params.frequencyHz);
}

/**
 * Impedance of a series resonant R-L-C circuit, Z = R + j (w L - 1 / (w C)), written with the resonant frequency f0 and the
 * unloaded quality factor Q = w0 L / R (Pozar, Microwave Engineering 4th ed., section 6.1): the reactance is exactly
 * X = R Q (f / f0 - f0 / f), zero at f0 where Z = R. Models an antenna feed point near one resonance; it is not valid far
 * from f0 for a real antenna, whose reactance is not that of one lumped circuit.
 */
export function seriesRlcImpedance(params: { resistanceOhm: number; resonanceHz: number; q: number; frequencyHz: number }): {
  re: number;
  im: number;
} {
  requirePositive('resistanceOhm', params.resistanceOhm, 'ohm');
  requirePositive('resonanceHz', params.resonanceHz, 'Hz');
  requirePositive('q', params.q, '');
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  const x = params.resistanceOhm * params.q * (params.frequencyHz / params.resonanceHz - params.resonanceHz / params.frequencyHz);
  return { re: params.resistanceOhm, im: x };
}
