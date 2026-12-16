/**
 * Far-field pattern of a centre-fed thin linear dipole with the sinusoidal current distribution of a resonant TEM line
 * (Staelin, Electromagnetics and Applications, MIT 6.013, section 11.2, equations 11.2.7 and 11.2.8).
 */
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
