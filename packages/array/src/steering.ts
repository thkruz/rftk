import { MAX_ELEMENTS } from './types.js';

function checkM(m: number): void {
  if (!Number.isInteger(m) || m < 1 || m > MAX_ELEMENTS) throw new RangeError(`m must be an integer 1..${MAX_ELEMENTS}, got ${m}`);
}

/**
 * Uniform linear array. Element k sits at x = k d (d in wavelengths) on a line; thetaRad is the arrival angle from
 * broadside (the normal to the line), positive towards +x, in (-pi/2, pi/2]. A plane wave s(t) from theta gives
 * x_k(t) = s(t) exp(+j 2 pi d k sin theta) (element k leads element 0 by that phase for positive theta).
 * Returns a(theta), length 2m interleaved. The ULA cannot tell theta from pi - theta (front-back ambiguity).
 */
export function steeringUla(m: number, spacingWavelengths: number, thetaRad: number): Float64Array {
  checkM(m);
  const a = new Float64Array(2 * m);
  const s = Math.sin(thetaRad);
  for (let k = 0; k < m; k++) {
    const p = 2 * Math.PI * spacingWavelengths * k * s;
    a[2 * k] = Math.cos(p);
    a[2 * k + 1] = Math.sin(p);
  }
  return a;
}

/**
 * Uniform circular array of radius r wavelengths. Element k sits at angle 2 pi k / m (counter-clockwise from +x) on
 * the circle; thetaRad is the azimuth the wave arrives from, counter-clockwise from +x. A plane wave from theta gives
 * x_k(t) = s(t) exp(+j 2 pi r cos(theta - 2 pi k / m)): the element nearest the source leads.
 */
export function steeringUca(m: number, radiusWavelengths: number, thetaRad: number): Float64Array {
  checkM(m);
  const a = new Float64Array(2 * m);
  for (let k = 0; k < m; k++) {
    const p = 2 * Math.PI * radiusWavelengths * Math.cos(thetaRad - (2 * Math.PI * k) / m);
    a[2 * k] = Math.cos(p);
    a[2 * k + 1] = Math.sin(p);
  }
  return a;
}
