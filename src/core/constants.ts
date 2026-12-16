/**
 * Physical constants. Exact SI defining values (2019 redefinition) unless stated.
 * Source: BIPM, The International System of Units (SI), 9th edition (2019), Table 1.
 */

/** Speed of light in vacuum, m/s (exact). */
export const SPEED_OF_LIGHT_M_PER_S = 299_792_458;

/** Boltzmann constant, J/K (exact). */
export const BOLTZMANN_J_PER_K = 1.380_649e-23;

/** IEEE standard reference temperature for noise figure, K (IEEE Std 1983 definition of T0). */
export const REFERENCE_TEMPERATURE_K = 290;

/** Degrees to radians. */
export const DEG_TO_RAD = Math.PI / 180;

/**
 * Temperature of the cosmic microwave background, K: 2.72548 (uncertainty 0.00057 K, 1 sigma).
 * Source: D. J. Fixsen, "The Temperature of the Cosmic Microwave Background", The Astrophysical Journal 707 (2009) 916-920,
 * abstract (arXiv:0911.1955): the combined result 2.72548 +/- 0.00057 K.
 */
export const CMB_TEMPERATURE_K = 2.72548;
