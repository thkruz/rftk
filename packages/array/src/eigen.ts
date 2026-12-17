import { type CMatrix, MAX_ELEMENTS } from './types.js';

export interface Eigen {
  /** Real eigenvalues, ascending. */
  values: Float64Array;
  /** Unitary matrix whose column j is the unit eigenvector of values[j] (phase of each column is arbitrary). */
  vectors: CMatrix;
}

/**
 * Hermitian eigendecomposition by cyclic complex Jacobi rotations. Only the upper triangle is read. Orders 1..8.
 * Each rotation first turns a(p,q) real with a diagonal phase, then applies a real Jacobi rotation. Iterates until
 * the off-diagonal Frobenius norm is below 1e-15 of the matrix norm (at most 60 sweeps, then throws).
 */
export function hermitianEigen(a: CMatrix): Eigen {
  const n = a.n;
  if (!Number.isInteger(n) || n < 1 || n > MAX_ELEMENTS || a.data.length !== 2 * n * n) {
    throw new RangeError(`matrix must be n x n with n in 1..${MAX_ELEMENTS}`);
  }
  const ar = new Float64Array(n * n);
  const ai = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      const re = a.data[2 * (i * n + j)] as number;
      const im = i === j ? 0 : (a.data[2 * (i * n + j) + 1] as number);
      ar[i * n + j] = re;
      ai[i * n + j] = im;
      ar[j * n + i] = re;
      ai[j * n + i] = -im;
    }
  }
  const vr = new Float64Array(n * n);
  const vi = new Float64Array(n * n);
  for (let i = 0; i < n; i++) vr[i * n + i] = 1;
  let total = 0;
  for (let i = 0; i < n * n; i++) total += (ar[i] as number) ** 2 + (ai[i] as number) ** 2;
  const target = 1e-15 ** 2 * total;

  const offNorm2 = (): number => {
    let s = 0;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) if (i !== j) s += (ar[i * n + j] as number) ** 2 + (ai[i * n + j] as number) ** 2;
    return s;
  };

  let sweep = 0;
  while (offNorm2() > target && total > 0) {
    if (++sweep > 60) throw new Error('hermitianEigen: no convergence');
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const xr = ar[p * n + q] as number;
        const xi = ai[p * n + q] as number;
        const r = Math.hypot(xr, xi);
        if (r === 0) continue;
        const er = xr / r; // e^{j phi}
        const ei = xi / r;
        const theta = ((ar[q * n + q] as number) - (ar[p * n + p] as number)) / (2 * r);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        // U = [[c, s], [-s e^{-j phi}, c e^{-j phi}]] on rows/cols (p, q)
        const upp = [c, 0] as const;
        const upq = [s, 0] as const;
        const uqp = [-s * er, s * ei] as const;
        const uqq = [c * er, -c * ei] as const;
        const colRot = (mr: Float64Array, mi: Float64Array): void => {
          for (let i = 0; i < n; i++) {
            const pr = mr[i * n + p] as number;
            const pi = mi[i * n + p] as number;
            const qr = mr[i * n + q] as number;
            const qi = mi[i * n + q] as number;
            mr[i * n + p] = pr * upp[0] - pi * upp[1] + qr * uqp[0] - qi * uqp[1];
            mi[i * n + p] = pr * upp[1] + pi * upp[0] + qr * uqp[1] + qi * uqp[0];
            mr[i * n + q] = pr * upq[0] - pi * upq[1] + qr * uqq[0] - qi * uqq[1];
            mi[i * n + q] = pr * upq[1] + pi * upq[0] + qr * uqq[1] + qi * uqq[0];
          }
        };
        colRot(ar, ai);
        colRot(vr, vi);
        for (let j = 0; j < n; j++) {
          const pr = ar[p * n + j] as number;
          const pi = ai[p * n + j] as number;
          const qr = ar[q * n + j] as number;
          const qi = ai[q * n + j] as number;
          // row_p' = conj(Upp) row_p + conj(Uqp) row_q ; row_q' = conj(Upq) row_p + conj(Uqq) row_q
          ar[p * n + j] = pr * upp[0] + pi * upp[1] + qr * uqp[0] + qi * uqp[1];
          ai[p * n + j] = pi * upp[0] - pr * upp[1] + qi * uqp[0] - qr * uqp[1];
          ar[q * n + j] = pr * upq[0] + pi * upq[1] + qr * uqq[0] + qi * uqq[1];
          ai[q * n + j] = pi * upq[0] - pr * upq[1] + qi * uqq[0] - qr * uqq[1];
        }
      }
    }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((x, y) => (ar[x * n + x] as number) - (ar[y * n + y] as number));
  const values = new Float64Array(n);
  const vec = new Float64Array(2 * n * n);
  order.forEach((src, dst) => {
    values[dst] = ar[src * n + src] as number;
    for (let i = 0; i < n; i++) {
      vec[2 * (i * n + dst)] = vr[i * n + src] as number;
      vec[2 * (i * n + dst) + 1] = vi[i * n + src] as number;
    }
  });
  return { values, vectors: { n, data: vec } };
}
