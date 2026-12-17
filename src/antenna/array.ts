/**
 * Uniform linear arrays and phased-array scan loss.
 * Array factor: Staelin, Electromagnetics and Applications (MIT 6.013), section 10.4.4, equations 10.4.7 to 10.4.14.
 * Scan loss: projected-aperture loss, Coupled-Oscillator Based Active-Array Antennas (JPL DESCANSO), chapter 4.
 */
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';

const DEG = Math.PI / 180;
/** pi - Math.PI, for the lobe-centre reduction of the half phase. */
const PI_LO = 1.2246467991473532e-16;

export interface UniformLinearArrayParams {
  /** Number of equal-amplitude elements N (integer >= 1). */
  elementCount: number;
  /** Element spacing a over wavelength (> 0). */
  spacingWavelengths: number;
  /** Excitation phase step delta between adjacent elements, rad (a phase lag of delta along the array). */
  phaseStepRad: number;
}

function checkArray(p: UniformLinearArrayParams): void {
  if (!Number.isInteger(p.elementCount) || p.elementCount < 1) {
    throw new RftkDomainError(`elementCount = ${p.elementCount} must be an integer >= 1`);
  }
  requirePositive('spacingWavelengths', p.spacingWavelengths, 'wavelengths');
  requireFinite('phaseStepRad', p.phaseStepRad);
}

/**
 * Power pattern of the array factor of N equal-amplitude isotropic elements on a line, relative to its peak (1 at a main
 * lobe, 0 at a null): sin^2(N psi / 2) / (N^2 sin^2(psi / 2)), psi = delta + k a cos(theta), theta measured from the array
 * axis (equation 10.4.11 normalised by N^2). Where sin(psi / 2) = 0 the ratio is 1 (main and grating lobes); it is evaluated
 * as a sinc quotient about the nearest lobe centre, so there is no small-denominator shortcut and N may be any integer.
 * Multiply by the element power pattern for the total pattern.
 */
export function uniformLinearArrayPowerPattern(params: UniformLinearArrayParams & { thetaDeg: number }): number {
  checkArray(params);
  requireFinite('thetaDeg', params.thetaDeg);
  const n = params.elementCount;
  // cos(theta) = sin(90 deg - theta): exact at broadside, where cos(90 deg * DEG) would carry 6e-17 into psi
  const psi = params.phaseStepRad + 2 * Math.PI * params.spacingWavelengths * Math.sin((90 - params.thetaDeg) * DEG);
  // Lobe centres are at half = m pi. With half = m pi + x, sin(half) = (-1)^m sin x and sin(n half) = (-1)^(n m) sin(n x),
  // so the squared ratio is (sin(n x) / (n sin x))^2 = (sinc(n x) / sinc(x))^2, sinc(0) = 1. This is valid for any
  // N (no cutoff on sin(half)): the main and grating lobe peaks come out as exactly 1, and a lobe narrower than 1e-12 rad
  // (N above ~1e12) is resolved.
  const half = psi / 2;
  const m = Math.round(half / Math.PI);
  const x = half - m * Math.PI - m * PI_LO;
  const r = sinc(n * x) / sinc(x);
  return r * r;
}

function sinc(x: number): number {
  return x === 0 ? 1 : Math.sin(x) / x;
}

/**
 * Excitation phase step, rad, that puts the main beam at theta = 90 deg - scan, i.e. `scanFromBroadsideDeg` off broadside
 * toward the theta = 0 end of the axis: delta = -k a sin(scan). The main beam satisfies delta + k a cos(theta) = 0; equation
 * 10.4.14 writes the same condition with theta = 90 deg + beta, sin(beta) = delta / (k a).
 */
export function uniformLinearArraySteeringPhaseRad(params: { spacingWavelengths: number; scanFromBroadsideDeg: number }): number {
  requirePositive('spacingWavelengths', params.spacingWavelengths, 'wavelengths');
  requireRange('scanFromBroadsideDeg', params.scanFromBroadsideDeg, -90, 90, 'deg');
  return -2 * Math.PI * params.spacingWavelengths * Math.sin(params.scanFromBroadsideDeg * DEG) + 0;
}

/**
 * Angles theta (degrees from the array axis, 0 to 180, ascending) of every full-strength lobe of the array factor: the
 * solutions of (delta + k a cos(theta)) / 2 = m pi for integer m (the denominator of equation 10.4.11 vanishes), that is
 * cos(theta) = (2 pi m - delta) / (k a). More than one entry is a main lobe plus grating lobes.
 */
export function uniformLinearArrayLobeAnglesDeg(params: Omit<UniformLinearArrayParams, 'elementCount'>): number[] {
  requirePositive('spacingWavelengths', params.spacingWavelengths, 'wavelengths');
  requireFinite('phaseStepRad', params.phaseStepRad);
  const ka = 2 * Math.PI * params.spacingWavelengths;
  // Shifting delta by 2 pi k only renumbers the lobes (m -> m - k), so the phase step is reduced modulo 2 pi (exactly,
  // from the binary value of the double) and the first and last lobe index follow from |2 pi m - delta| <= k a.
  const delta = reducePhaseToPi(params.phaseStepRad);
  const mFirst = Math.ceil((delta - ka) / (2 * Math.PI));
  const mLast = Math.floor((delta + ka) / (2 * Math.PI));
  const count = mLast - mFirst + 1;
  if (!(count <= MAX_LOBES)) {
    throw new RftkDomainError(
      `spacingWavelengths = ${params.spacingWavelengths} gives about ${count} lobes, more than the supported ${MAX_LOBES}`,
    );
  }
  const out: number[] = [];
  for (let m = mFirst; m <= mLast; m += 1) {
    const c = (2 * Math.PI * m - delta) / ka;
    if (c >= -1 && c <= 1) out.push(Math.acos(c) / DEG);
  }
  return out.sort((x, y) => x - y);
}

/** Largest number of lobes uniformLinearArrayLobeAnglesDeg will list (a spacing of about 5e5 wavelengths). */
const MAX_LOBES = 1_000_000;

let piFixed: bigint | undefined;
const PI_BITS = 2400n; // fractional bits of pi: the reduction of a double up to 1.8e308 (2^1024) needs 1024 + 1074 + guard

/** pi to PI_BITS fractional bits (Machin: 16 atan(1/5) - 4 atan(1/239)). */
function fixedPi(): bigint {
  if (piFixed !== undefined) return piFixed;
  const one = 1n << (PI_BITS + 64n);
  const atanInv = (x: bigint): bigint => {
    const x2 = x * x;
    let term = one / x;
    let sum = term;
    for (let k = 1n; term !== 0n; k += 1n) {
      term /= x2;
      const t = term / (2n * k + 1n);
      sum += k % 2n === 1n ? -t : t;
    }
    return sum;
  };
  piFixed = (16n * atanInv(5n) - 4n * atanInv(239n)) >> 64n;
  return piFixed;
}

/**
 * x reduced modulo 2 pi into [-pi, pi], from the exact binary value of x and pi to 2400 bits, so that a phase of 1e18 rad
 * (a double that is itself only resolved to 128 rad) still maps to the right place within one rounding of the result.
 */
function reducePhaseToPi(x: number): number {
  if (Math.abs(x) <= Math.PI) return x;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(x));
  const bits = view.getBigUint64(0);
  const biasedExponent = Number((bits >> 52n) & 0x7ffn);
  const mantissa = (bits & 0xfffffffffffffn) | (biasedExponent === 0 ? 0n : 1n << 52n);
  const exponent = (biasedExponent === 0 ? 1 : biasedExponent) - 1075; // |x| = mantissa 2^exponent
  const shift = PI_BITS; // fractional bits of the fixed-point remainder; shift + exponent >= 0 for every double
  const value = mantissa << BigInt(Number(shift) + exponent);
  const twoPi = fixedPi() << 1n;
  const rem = value % twoPi;
  // keep 64 significant bits of the remainder, then scale by 2^-(shift - drop) (a power of two, exact)
  const drop = BigInt(Math.max(0, rem.toString(2).length - 64));
  let r = Number(rem >> drop) * 2 ** -Number(shift - drop);
  if (r > Math.PI) r -= 2 * Math.PI;
  return x < 0 ? -r : r;
}

/**
 * Largest spacing, in wavelengths, below which a uniform linear array scanned `scanFromBroadsideDeg` off broadside has
 * only its main lobe in visible space: a / lambda < 1 / (1 + |sin(scan)|). It gives a < lambda at broadside, and a < lambda / 2 at
 * 90 degrees (Staelin, text after equation 10.4.14: "a < lambda, or even a < lambda / 2 if the array is scanned").
 */
export function gratingLobeFreeSpacingLimitWavelengths(scanFromBroadsideDeg: number): number {
  requireRange('scanFromBroadsideDeg', scanFromBroadsideDeg, -90, 90, 'deg');
  return 1 / (1 + Math.abs(Math.sin(scanFromBroadsideDeg * DEG)));
}

/**
 * Phased-array scan loss, dB (positive): -10 n log10(cos(scan)), i.e. G(scan) = G0 + 10 n log10(cos(scan)).
 * n = 1 is the projected-aperture loss (the aperture seen from the beam direction shrinks as cos(scan)); other n model an
 * element pattern cos^n and are a property of the element, so the caller supplies them. +Infinity at 90 degrees.
 */
export function phasedArrayScanLossDb(params: { scanAngleDeg: number; exponent: number }): number {
  requireRange('scanAngleDeg', params.scanAngleDeg, -90, 90, 'deg');
  requireNonNegative('exponent', params.exponent, '');
  if (Math.abs(params.scanAngleDeg) === 90) return params.exponent === 0 ? 0 : Number.POSITIVE_INFINITY;
  return -10 * params.exponent * Math.log10(Math.cos(params.scanAngleDeg * DEG)) + 0;
}

/**
 * Half-power beamwidth, degrees, of a planar or linear phased array scanned `scanAngleDeg` off broadside:
 * broadsideBeamwidthDeg / cos(scan). The array factor depends on the direction only through the sine of the angle from
 * broadside, so its half-power width in sin(theta) is constant and the width in angle grows as 1 / cos(scan)
 * (derived in docs/validation/derivations.md, "phased-array-scanned-beamwidth", and checked against a 50-digit phasor sum of the
 * array factor; no textbook equation number is cited for the 1 / cos law). A small-width
 * approximation: it is accurate for a beamwidth well below the scan angle's distance from 90 degrees. The scan is a
 * range of -90 to 90 degrees; at +-90 the width is unbounded and the function throws. The result can exceed 180 degrees
 * near end-fire; the caller limits it.
 */
export function phasedArrayScannedBeamwidthDeg(params: { broadsideBeamwidthDeg: number; scanAngleDeg: number }): number {
  requirePositive('broadsideBeamwidthDeg', params.broadsideBeamwidthDeg, 'deg');
  requireRange('scanAngleDeg', params.scanAngleDeg, -90, 90, 'deg');
  if (Math.abs(params.scanAngleDeg) === 90) {
    throw new RftkDomainError('scanAngleDeg = +-90: the scanned beamwidth is unbounded');
  }
  return params.broadsideBeamwidthDeg / Math.cos(params.scanAngleDeg * DEG);
}
