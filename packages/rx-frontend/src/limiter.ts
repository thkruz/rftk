/**
 * ADC clipping as an envelope limiter.
 *
 * The RTL2832U digitises the tuner's real low-IF output and forms I and Q digitally, then filters and decimates.
 * A hard clip at +-c of a real band-pass signal r(t) cos(w t + p(t)) keeps, in the band around w, a signal with the
 * same phase p(t) and the envelope of the clipped cosine's fundamental (first-zone output of a memoryless band-pass
 * nonlinearity; N. M. Blachman, "Band-pass nonlinearities", IEEE Trans. Inf. Theory 10(2), 1964):
 *
 *   g(r) = r                                                  for r <= c
 *   g(r) = (2 / pi) (r asin(c / r) + c sqrt(1 - (c / r)^2))   for r > c,  tending to 4c / pi.
 *
 * The harmonics fall at multiples of the IF and are removed by the decimation filter (ASSUMED: the IF is a few MHz,
 * high enough that zones do not overlap; the IF used by the driver was not measured). There is no separate soft
 * compression stage: the 89.7 MHz station tracked the gain steps within the step-to-step scatter (no sign of
 * compression) up to 29.7 dB, the last step without clipping, so the measurements do not support one.
 */
export function envelopeLimit(r: number, c: number): number {
  if (r <= c) return r;
  const k = c / r;
  return (2 / Math.PI) * (r * Math.asin(k) + c * Math.sqrt(1 - k * k));
}

/** Saturated output envelope of the limiter, 4c / pi. */
export function limiterSaturation(c: number): number {
  return (4 * c) / Math.PI;
}
