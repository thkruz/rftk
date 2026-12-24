/**
 * ADC clipping as an envelope limiter.
 *
 * A low-IF receiver digitises the tuner's real IF output and forms I and Q digitally, then filters and decimates.
 * A hard clip at +-c of a real band-pass signal r(t) cos(w t + p(t)) keeps, in the band around w, a signal with the
 * same phase p(t) and the envelope of the clipped cosine's fundamental (first-zone output of a memoryless band-pass
 * nonlinearity; N. M. Blachman, "Band-pass nonlinearities", IEEE Trans. Inf. Theory 10(2), 1964):
 *
 *   g(r) = r                                                  for r <= c
 *   g(r) = (2 / pi) (r asin(c / r) + c sqrt(1 - (c / r)^2))   for r > c,  tending to 4c / pi.
 *
 * The harmonics fall at multiples of the IF and are removed by the decimation filter (ASSUMED: the IF is high enough
 * that zones do not overlap). There is no separate soft compression stage.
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
