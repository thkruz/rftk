/**
 * Mixer spurious products (the m LO +- n RF spur chart) and the image rejection of an I/Q (image-reject) mixer.
 *
 * Products. An ideal multiplier gives LO and RF only to the first order; a real mixer is a nonlinear element, so its
 * output holds every frequency |m f_LO +- n f_RF| for non-negative integers m and n; the order is m + n. The IF is
 * the (1,1) difference product. The spur chart lists these frequencies; the levels of the spurs are a property of the
 * mixer (diode or FET, drive level, termination) and are not computed here. NAWCWD TP 8347 (table of mixer types and
 * the 8.5 GHz RF / 6 GHz LO / 2.5 GHz IF example of the frequency plan) states the principle; the enumeration is
 * the arithmetic of the product terms, and the test reference derives the same line set independently by taking the FFT
 * of a polynomial nonlinearity applied to a two-tone signal.
 *
 * Image rejection. An I/Q mixer with amplitude ratio g between its two arms and a quadrature error phi
 * rejects the image by IRR = (1 + g^2 + 2 g cos phi) / (1 + g^2 - 2 g cos phi) (power ratio of desired to image response).
 * Derivation (complex envelope of the two arms): docs/validation/derivations.md#mixer-products-and-image-rejection.
 * A perfect mixer (g = 1, phi = 0) has infinite rejection. The rejection of an image-reject filter or a
 * passive mixer's conversion loss are not modelled.
 */
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

function requireOrderIndex(name: string, v: number): void {
  if (!Number.isInteger(v) || v < 0) throw new RftkDomainError(`${name} = ${v} must be an integer >= 0`);
}

/** The two product frequencies of harmonic pair (m, n): m f_LO + n f_RF and |m f_LO - n f_RF|, Hz. */
export function mixerProductFrequenciesHz(params: { m: number; n: number; loHz: number; rfHz: number }): {
  sumHz: number;
  differenceHz: number;
} {
  requireOrderIndex('m', params.m);
  requireOrderIndex('n', params.n);
  requireNonNegative('loHz', params.loHz, 'Hz');
  requireNonNegative('rfHz', params.rfHz, 'Hz');
  const a = params.m * params.loHz;
  const b = params.n * params.rfHz;
  return { sumHz: a + b, differenceHz: Math.abs(a - b) };
}

export interface MixerSpur {
  /** LO harmonic number. */
  m: number;
  /** RF harmonic number. */
  n: number;
  /** m + n. */
  order: number;
  /** Product frequency, Hz. */
  frequencyHz: number;
  /** 'sum' = m LO + n RF; 'difference' = |m LO - n RF|. Pure harmonics (m = 0 or n = 0) are listed once, as 'sum'. */
  kind: 'sum' | 'difference';
}

/** Largest maxOrder of mixerSpurTable: about 1e6 rows, a fraction of a second. */
const MAX_SPUR_ORDER = 1000;

/**
 * Spur chart: every product of order 1 to `maxOrder` (m, n >= 0, m + n <= maxOrder), sorted by frequency then order.
 * `minHz` and `maxHz` (inclusive) keep only the products in a band, for example the IF passband. The (0, 0) term is not a product.
 */
export function mixerSpurTable(params: { loHz: number; rfHz: number; maxOrder: number; minHz?: number; maxHz?: number }): MixerSpur[] {
  requireOrderIndex('maxOrder', params.maxOrder);
  if (params.maxOrder > MAX_SPUR_ORDER) {
    throw new RftkDomainError(`maxOrder = ${params.maxOrder} exceeds ${MAX_SPUR_ORDER} (the table has about maxOrder^2 rows)`);
  }
  requirePositive('loHz', params.loHz, 'Hz');
  requirePositive('rfHz', params.rfHz, 'Hz');
  const minHz = params.minHz ?? Number.NEGATIVE_INFINITY;
  const maxHz = params.maxHz ?? Number.POSITIVE_INFINITY;
  if (!(minHz <= maxHz)) throw new RftkDomainError('minHz must not exceed maxHz');
  const out: MixerSpur[] = [];
  for (let order = 1; order <= params.maxOrder; order++) {
    for (let m = 0; m <= order; m++) {
      const n = order - m;
      const { sumHz, differenceHz } = mixerProductFrequenciesHz({ m, n, loHz: params.loHz, rfHz: params.rfHz });
      const push = (frequencyHz: number, kind: 'sum' | 'difference'): void => {
        if (frequencyHz >= minHz && frequencyHz <= maxHz) out.push({ m, n, order, frequencyHz, kind });
      };
      push(sumHz, 'sum');
      if (m > 0 && n > 0) push(differenceHz, 'difference');
    }
  }
  return out.sort((x, y) => x.frequencyHz - y.frequencyHz || x.order - y.order || x.m - y.m);
}

/**
 * Image rejection ratio (dB, desired over image) of an I/Q mixer with arm gain imbalance `gainImbalanceDb` (20 log10 of the
 * amplitude ratio between the arms, either sign) and quadrature phase error `phaseErrorRad` (|phase error| < pi / 2 here).
 * Returns +Infinity for a perfect mixer. Small errors: IRR ~ 4 / (e^2 + phi^2) with e the fractional gain error.
 */
export function imageRejectionRatioDb(params: { gainImbalanceDb: number; phaseErrorRad: number }): number {
  requireFinite('gainImbalanceDb', params.gainImbalanceDb);
  requireFinite('phaseErrorRad', params.phaseErrorRad);
  if (!(Math.abs(params.phaseErrorRad) < Math.PI / 2)) {
    throw new RftkDomainError(`|phaseErrorRad| = ${Math.abs(params.phaseErrorRad)} must be below pi/2`);
  }
  const gm1 = Math.expm1((params.gainImbalanceDb * Math.LN10) / 20); // g - 1 without the 1 - 1 cancellation
  const g = 1 + gm1;
  const c = 2 * g * Math.cos(params.phaseErrorRad);
  // 1 + g^2 - 2 g cos(phi) written as (g - 1)^2 + 4 g sin^2(phi / 2): no cancellation near a perfect mixer.
  const s = Math.sin(params.phaseErrorRad / 2);
  const image = gm1 * gm1 + 4 * g * s * s;
  if (image === 0) return Number.POSITIVE_INFINITY;
  return 10 * Math.log10((1 + g * g + c) / image);
}
