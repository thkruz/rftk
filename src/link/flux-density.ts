/**
 * Power flux density and isotropic received power. Flux density in W/m^2 (dBW/m^2), powers in dBW, frequency in Hz.
 * Free-space, far field, matched polarisation and no antenna or line losses: the power is the one delivered by a
 * lossless isotropic antenna (0 dBi) at the stated flux density.
 */
import { SPEED_OF_LIGHT_M_PER_S } from '../core/constants';
import { requireFinite, requirePositive } from '../core/validate';

/**
 * Effective aperture of an isotropic antenna, dB(m^2): 10 log10(lambda^2 / (4 pi)), lambda = c / f.
 * Source: M. Steer, Microwave and RF Design I: Radio Systems, section 4.5, "Effective Aperture Size":
 * A_e = G lambda^2 / (4 pi) with G = 1.
 */
export function isotropicApertureDbM2(frequencyHz: number): number {
  requirePositive('frequencyHz', frequencyHz, 'Hz');
  const lambda = SPEED_OF_LIGHT_M_PER_S / frequencyHz;
  return 10 * Math.log10((lambda * lambda) / (4 * Math.PI));
}

/** Power, dBW, received by an isotropic antenna in a power flux density `fluxDensityDbwPerM2` (dBW/m^2): P = Phi + 10 log10(lambda^2 / 4 pi). */
export function fluxDensityToIsotropicPowerDbw(params: { fluxDensityDbwPerM2: number; frequencyHz: number }): number {
  requireFinite('fluxDensityDbwPerM2', params.fluxDensityDbwPerM2);
  return params.fluxDensityDbwPerM2 + isotropicApertureDbM2(params.frequencyHz);
}

/** Inverse of {@link fluxDensityToIsotropicPowerDbw}: the flux density, dBW/m^2, that delivers `isotropicPowerDbw` to an isotropic antenna. */
export function isotropicPowerToFluxDensityDbwPerM2(params: { isotropicPowerDbw: number; frequencyHz: number }): number {
  requireFinite('isotropicPowerDbw', params.isotropicPowerDbw);
  return params.isotropicPowerDbw - isotropicApertureDbM2(params.frequencyHz);
}
