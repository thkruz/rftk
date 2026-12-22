import { hermitianEigen } from './eigen.js';
import type { CMatrix } from './types.js';

function checkSteering(r: CMatrix, steering: readonly Float64Array[]): void {
  for (const a of steering) {
    if (a.length !== 2 * r.n) throw new RangeError(`steering vector length ${a.length}, expected ${2 * r.n} for order ${r.n}`);
  }
}

/** Bartlett (conventional beamformer) power a^H R a / (a^H a) for each steering vector. */
export function bartlettSpectrum(r: CMatrix, steering: readonly Float64Array[]): Float64Array {
  checkSteering(r, steering);
  const n = r.n;
  return Float64Array.from(steering, (a) => {
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      let tr = 0;
      let ti = 0;
      for (let j = 0; j < n; j++) {
        const rr = r.data[2 * (i * n + j)] as number;
        const ri = r.data[2 * (i * n + j) + 1] as number;
        tr += rr * (a[2 * j] as number) - ri * (a[2 * j + 1] as number);
        ti += rr * (a[2 * j + 1] as number) + ri * (a[2 * j] as number);
      }
      // conj(a_i) * t
      num += (a[2 * i] as number) * tr + (a[2 * i + 1] as number) * ti;
      den += (a[2 * i] as number) ** 2 + (a[2 * i + 1] as number) ** 2;
    }
    return num / den;
  });
}

/** Inverse of a complex n x n matrix by Gauss-Jordan with partial pivoting. Throws if singular. */
export function invertComplex(m: CMatrix): CMatrix {
  const n = m.n;
  const w = 2 * n;
  // augmented [A | I], each row 2 * 2n floats
  const aug = new Float64Array(n * 2 * w);
  const at = (i: number, j: number): number => 2 * (i * w + j);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      aug[at(i, j)] = m.data[2 * (i * n + j)] as number;
      aug[at(i, j) + 1] = m.data[2 * (i * n + j) + 1] as number;
    }
    aug[at(i, n + i)] = 1;
  }
  for (let col = 0; col < n; col++) {
    let piv = col;
    let best = 0;
    for (let i = col; i < n; i++) {
      const v = Math.hypot(aug[at(i, col)] as number, aug[at(i, col) + 1] as number);
      if (v > best) {
        best = v;
        piv = i;
      }
    }
    if (best < 1e-300) throw new Error('invertComplex: singular matrix');
    if (piv !== col) {
      for (let j = 0; j < w; j++) {
        for (let k = 0; k < 2; k++) {
          const t = aug[at(col, j) + k] as number;
          aug[at(col, j) + k] = aug[at(piv, j) + k] as number;
          aug[at(piv, j) + k] = t;
        }
      }
    }
    const pr = aug[at(col, col)] as number;
    const pi = aug[at(col, col) + 1] as number;
    const d = pr * pr + pi * pi;
    const ir = pr / d;
    const ii = -pi / d;
    for (let j = 0; j < w; j++) {
      const xr = aug[at(col, j)] as number;
      const xi = aug[at(col, j) + 1] as number;
      aug[at(col, j)] = xr * ir - xi * ii;
      aug[at(col, j) + 1] = xr * ii + xi * ir;
    }
    for (let i = 0; i < n; i++) {
      if (i === col) continue;
      const fr = aug[at(i, col)] as number;
      const fi = aug[at(i, col) + 1] as number;
      if (fr === 0 && fi === 0) continue;
      for (let j = 0; j < w; j++) {
        const xr = aug[at(col, j)] as number;
        const xi = aug[at(col, j) + 1] as number;
        aug[at(i, j)] = (aug[at(i, j)] as number) - (fr * xr - fi * xi);
        aug[at(i, j) + 1] = (aug[at(i, j) + 1] as number) - (fr * xi + fi * xr);
      }
    }
  }
  const out = new Float64Array(2 * n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      out[2 * (i * n + j)] = aug[at(i, n + j)] as number;
      out[2 * (i * n + j) + 1] = aug[at(i, n + j) + 1] as number;
    }
  }
  return { n, data: out };
}

/**
 * Capon (MVDR) power 1 / (a^H (R + delta I)^-1 a) with delta = diagonalLoading * trace(R) / M (a relative loading;
 * default 0). The steering vectors are used as given, so a unit-modulus-per-element a gives P = power of a source
 * seen through the unit-gain-towards-a beamformer divided by M. Throws if R + delta I is singular.
 */
export function caponSpectrum(r: CMatrix, steering: readonly Float64Array[], diagonalLoading = 0): Float64Array {
  checkSteering(r, steering);
  if (!(diagonalLoading >= 0)) throw new RangeError('diagonalLoading must be >= 0');
  const n = r.n;
  const loaded = new Float64Array(r.data);
  let tr = 0;
  for (let i = 0; i < n; i++) tr += r.data[2 * (i * n + i)] as number;
  const delta = (diagonalLoading * tr) / n;
  for (let i = 0; i < n; i++) loaded[2 * (i * n + i)] = (loaded[2 * (i * n + i)] as number) + delta;
  const inv = invertComplex({ n, data: loaded });
  return Float64Array.from(steering, (a) => {
    let q = 0;
    for (let i = 0; i < n; i++) {
      let tre = 0;
      let tim = 0;
      for (let j = 0; j < n; j++) {
        const rr = inv.data[2 * (i * n + j)] as number;
        const ri = inv.data[2 * (i * n + j) + 1] as number;
        tre += rr * (a[2 * j] as number) - ri * (a[2 * j + 1] as number);
        tim += rr * (a[2 * j + 1] as number) + ri * (a[2 * j] as number);
      }
      q += (a[2 * i] as number) * tre + (a[2 * i + 1] as number) * tim;
    }
    return 1 / q;
  });
}

/**
 * MUSIC pseudospectrum 1 / (a^H En En^H a), En the eigenvectors of the (M - nSources) smallest eigenvalues of R.
 * Unitless; peaks, not heights, carry the information. nSources must be 1..M-1.
 */
export function musicSpectrum(r: CMatrix, steering: readonly Float64Array[], nSources: number): Float64Array {
  checkSteering(r, steering);
  const n = r.n;
  if (!Number.isInteger(nSources) || nSources < 1 || nSources >= n) throw new RangeError(`nSources must be 1..${n - 1}, got ${nSources}`);
  const { vectors } = hermitianEigen(r);
  const noise = n - nSources; // columns 0..noise-1 (ascending eigenvalues)
  return Float64Array.from(steering, (a) => {
    let sum = 0;
    for (let c = 0; c < noise; c++) {
      let pr = 0;
      let pi = 0;
      for (let i = 0; i < n; i++) {
        const er = vectors.data[2 * (i * n + c)] as number;
        const ei = vectors.data[2 * (i * n + c) + 1] as number;
        // conj(e_i) * a_i
        pr += er * (a[2 * i] as number) + ei * (a[2 * i + 1] as number);
        pi += er * (a[2 * i + 1] as number) - ei * (a[2 * i] as number);
      }
      sum += pr * pr + pi * pi;
    }
    return 1 / sum;
  });
}

/**
 * Indices-to-angles of the n largest local maxima (strictly greater than the left neighbour, at least equal to the
 * right; the two end points count if they exceed their single neighbour), largest first. grid.length must equal
 * spectrum.length. Fewer than n angles come back if fewer maxima exist. Not circular: a peak on the wrap point of a
 * 0..2pi UCA grid is reported at the end it falls on.
 */
export function peakAngles(spectrum: ArrayLike<number>, grid: ArrayLike<number>, n: number): number[] {
  if (spectrum.length !== grid.length) throw new RangeError(`spectrum has ${spectrum.length} points, grid ${grid.length}`);
  const len = spectrum.length;
  const idx: number[] = [];
  for (let i = 0; i < len; i++) {
    const v = spectrum[i] as number;
    const left = i > 0 ? (spectrum[i - 1] as number) : Number.NEGATIVE_INFINITY;
    const right = i < len - 1 ? (spectrum[i + 1] as number) : Number.NEGATIVE_INFINITY;
    if (v > left && v >= right) idx.push(i);
  }
  idx.sort((a, b) => (spectrum[b] as number) - (spectrum[a] as number));
  return idx.slice(0, n).map((i) => grid[i] as number);
}
