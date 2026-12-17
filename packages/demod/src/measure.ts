/** Measurement helpers. */

export interface ToneFit {
  /** Fitted tone amplitude (peak). */
  amplitude: number;
  /** Fitted tone phase, radians, in x[n] ~ amplitude * cos(2 pi f n / rate + phase). */
  phase: number;
  /** SINAD in dB: power of everything but DC over power of everything but DC and the tone. */
  sinadDb: number;
}

/** Least-squares fit of a cosine at toneHz plus a constant to audio. Exact for any length and any tone phase. */
export function toneFit(audio: ArrayLike<number>, rateHz: number, toneHz: number): ToneFit {
  const n = audio.length;
  const w = (2 * Math.PI * toneHz) / rateHz;
  // Normal equations for [cos, sin, 1].
  let scc = 0;
  let sss = 0;
  let scs = 0;
  let sc = 0;
  let ss = 0;
  let xc = 0;
  let xs = 0;
  let x1 = 0;
  let xx = 0;
  for (let k = 0; k < n; k++) {
    const c = Math.cos(w * k);
    const s = Math.sin(w * k);
    const x = audio[k]!;
    scc += c * c;
    sss += s * s;
    scs += c * s;
    sc += c;
    ss += s;
    xc += x * c;
    xs += x * s;
    x1 += x;
    xx += x * x;
  }
  const a = [
    [scc, scs, sc, xc],
    [scs, sss, ss, xs],
    [sc, ss, n, x1],
  ] as number[][];
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(a[r]![i]!) > Math.abs(a[p]![i]!)) p = r;
    [a[i], a[p]] = [a[p]!, a[i]!];
    for (let r = i + 1; r < 3; r++) {
      const f = a[r]![i]! / a[i]![i]!;
      for (let c = i; c < 4; c++) a[r]![c] = a[r]![c]! - f * a[i]![c]!;
    }
  }
  const sol = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let v = a[i]![3]!;
    for (let c = i + 1; c < 3; c++) v -= a[i]![c]! * sol[c]!;
    sol[i] = v / a[i]![i]!;
  }
  const [ac, as, dc] = sol as [number, number, number];
  // Residual energy via the normal equations: sum r^2 = xx - sol . rhs.
  const fitEnergy = ac * xc + as * xs + dc * x1;
  const resid = Math.max(xx - fitEnergy, 0);
  const total = Math.max(xx - (x1 * x1) / n, 1e-300);
  return {
    amplitude: Math.hypot(ac, as),
    phase: Math.atan2(-as, ac),
    sinadDb: 10 * Math.log10(total / Math.max(resid, 1e-300)),
  };
}

/** SINAD in dB of audio containing a tone at toneHz. Trim start-up transients before calling. */
export function sinad(audio: ArrayLike<number>, rateHz: number, toneHz: number): number {
  return toneFit(audio, rateHz, toneHz).sinadDb;
}
