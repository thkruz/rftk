/**
 * Noise on a unit-energy constellation.
 * Source: R. Gallager, Principles of Digital Communication, MIT 6.450 course manuscript (Fall 2006), chapter 7:
 * white Gaussian noise of spectral density N0/2 gives each orthonormal real coordinate a variance N0/2 (eq. (7.65)),
 * and the QAM signal to noise ratio is Es/N0 with N0 the noise energy of the two real dimensions (eq. (7.79)).
 * Derivation: docs/validation/derivations.md#constellation-noise-sigma.
 */
import { requirePositive } from '../core/validate';

/**
 * Standard deviation of the noise added to each of the in-phase and quadrature components of a symbol whose
 * average energy is normalised to 1 (E[|s|^2] = 1), for a symbol energy to noise density ratio Es/N0 (linear power ratio):
 * sigma = sqrt(N0 / (2 Es)) = 1 / sqrt(2 Es/N0). The two components are independent. Throws for Es/N0 <= 0.
 */
export function constellationNoiseSigmaPerAxis(esN0Linear: number): number {
  requirePositive('esN0Linear', esN0Linear, '');
  return 1 / Math.sqrt(2 * esN0Linear);
}

/** {@link constellationNoiseSigmaPerAxis} for Es/N0 in dB. */
export function constellationNoiseSigmaPerAxisFromDb(esN0Db: number): number {
  return constellationNoiseSigmaPerAxis(10 ** (esN0Db / 10));
}
