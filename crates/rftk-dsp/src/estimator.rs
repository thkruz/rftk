//! Frequency estimator for stationary complex tones ("joint-ml"). Method, derivation and evidence: research/dsp-engine/ESTIMATOR.md.
//! Twin of packages/dsp/src/estimator.ts; both reproduce the numpy specification the test vectors were made with.
//!
//! 1. Coarse: per tone, the strongest bin of a 4-term Blackman-Harris FFT of the residual (largest power-of-two prefix), Newton
//!    refinement of the windowed |DTFT|^2 over all samples, least-squares amplitude, subtraction.
//! 2. Joint: Gauss-Newton on the rectangular-window nonlinear least-squares cost over all frequencies and complex amplitudes
//!    together (maximum likelihood for tones in white Gaussian noise).
//!
//! f64 throughout. Frequencies are cycles per sample, ascending; amplitudes refer to sample index 0.
use crate::error::DspError;
use rustfft::{num_complex::Complex, FftPlanner};
use std::f64::consts::PI;

pub const MAX_TONES: usize = 16;
const TWO_PI: f64 = 2.0 * PI;
const GN_MAX_ITER: usize = 20;
const GN_STEP_BINS: f64 = 1e-12;

/// Name reported with every result.
pub const ESTIMATOR_NAME: &str = "joint-ml";

#[derive(Debug, Clone, PartialEq)]
pub struct ToneEstimate {
    pub freqs_cycles_per_sample: Vec<f64>,
    pub amp_re: Vec<f64>,
    pub amp_im: Vec<f64>,
    pub iterations: u32,
    pub converged: bool,
}

impl ToneEstimate {
    /// Flat wire layout shared with the WASM export and the addon: [f.., ampRe.., ampIm.., iterations, converged].
    pub fn pack(&self) -> Vec<f64> {
        let mut v = Vec::with_capacity(3 * self.freqs_cycles_per_sample.len() + 2);
        v.extend_from_slice(&self.freqs_cycles_per_sample);
        v.extend_from_slice(&self.amp_re);
        v.extend_from_slice(&self.amp_im);
        v.push(f64::from(self.iterations));
        v.push(if self.converged { 1.0 } else { 0.0 });
        v
    }
}

fn bh4(n: usize) -> Vec<f64> {
    (0..n)
        .map(|k| {
            let t = TWO_PI * k as f64 / n as f64;
            0.35875 - 0.48829 * t.cos() + 0.14128 * (2.0 * t).cos() - 0.01168 * (3.0 * t).cos()
        })
        .collect()
}

/// angle 2 pi frac(f t) with round-to-nearest reduction
#[inline]
fn phase(f: f64, t: f64) -> f64 {
    let p = f * t;
    TWO_PI * (p - p.round())
}

/// Gaussian elimination with partial pivoting on a row-major n x n matrix; None when singular or non-finite.
fn solve(a: &mut [f64], g: &mut [f64], n: usize) -> Option<Vec<f64>> {
    for c in 0..n {
        let mut p = c;
        let mut best = a[c * n + c].abs();
        for r in c + 1..n {
            let v = a[r * n + c].abs();
            if v > best {
                best = v;
                p = r;
            }
        }
        if best.is_nan() || best <= 1e-300 {
            return None;
        }
        if p != c {
            for k in 0..n {
                a.swap(c * n + k, p * n + k);
            }
            g.swap(c, p);
        }
        let piv = a[c * n + c];
        for r in c + 1..n {
            let m = a[r * n + c] / piv;
            if m == 0.0 {
                continue;
            }
            for k in c..n {
                a[r * n + k] -= m * a[c * n + k];
            }
            g[r] -= m * g[c];
        }
    }
    let mut s = vec![0.0; n];
    for r in (0..n).rev() {
        let mut v = g[r];
        for k in r + 1..n {
            v -= a[r * n + k] * s[k];
        }
        s[r] = v / a[r * n + r];
    }
    if s.iter().all(|v| v.is_finite()) {
        Some(s)
    } else {
        None
    }
}

fn newton_peak(rr: &[f64], ri: &[f64], w: &[f64], f0: f64) -> f64 {
    let n = w.len();
    let c = (n as f64 - 1.0) / 2.0;
    let lim = 0.5 / n as f64;
    let mut f = f0;
    for _ in 0..12 {
        let (mut xr, mut xi, mut x1r, mut x1i, mut x2r, mut x2i) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
        for i in 0..n {
            let t = i as f64 - c;
            let ang = -phase(f, t);
            let wc = w[i] * ang.cos();
            let ws = w[i] * ang.sin();
            let yr = rr[i] * wc - ri[i] * ws;
            let yi = rr[i] * ws + ri[i] * wc;
            xr += yr;
            xi += yi;
            let k1 = TWO_PI * t;
            x1r += k1 * yi;
            x1i -= k1 * yr;
            let k2 = k1 * k1;
            x2r -= k2 * yr;
            x2i -= k2 * yi;
        }
        let g1 = 2.0 * (xr * x1r + xi * x1i);
        let g2 = 2.0 * (xr * x2r + xi * x2i) + 2.0 * (x1r * x1r + x1i * x1i);
        if g2.is_nan() || g2 >= 0.0 {
            break;
        }
        let mut step = -g1 / g2;
        if step.abs() > lim {
            step = lim.copysign(step);
        }
        f += step;
        if step.abs() < 1e-13 / n as f64 {
            break;
        }
    }
    f
}

#[allow(clippy::too_many_arguments)]
fn residual(xr: &[f64], xi: &[f64], f: &[f64], ar: &[f64], ai: &[f64], reference: f64, out_r: &mut [f64], out_i: &mut [f64]) -> f64 {
    let mut cost = 0.0;
    for i in 0..xr.len() {
        let (mut rr, mut ri) = (xr[i], xi[i]);
        let t = i as f64 - reference;
        for q in 0..f.len() {
            let ang = phase(f[q], t);
            let (s, c) = ang.sin_cos();
            rr -= ar[q] * c - ai[q] * s;
            ri -= ar[q] * s + ai[q] * c;
        }
        out_r[i] = rr;
        out_i[i] = ri;
        cost += rr * rr + ri * ri;
    }
    cost
}

/// Estimates `count` tone frequencies in interleaved f32 complex samples (I, Q, I, Q, ...).
/// Needs `1 <= count <= MAX_TONES`, at least 16 samples per tone and finite samples.
pub fn estimate_tones(iq: &[f32], count: usize) -> Result<ToneEstimate, DspError> {
    if !(1..=MAX_TONES).contains(&count) {
        return Err(DspError::InvalidParameter(format!(
            "tone count must be an integer in 1..{MAX_TONES}, got {count}"
        )));
    }
    if !iq.len().is_multiple_of(2) {
        return Err(DspError::MalformedFrame("interleaved IQ must hold whole complex samples".into()));
    }
    let n = iq.len() / 2;
    if n < 16 * count {
        return Err(DspError::InvalidParameter(format!(
            "need at least {} samples for {count} tone(s), got {n}",
            16 * count
        )));
    }
    if iq.iter().any(|v| !v.is_finite()) {
        return Err(DspError::InvalidParameter("samples must be finite".into()));
    }
    let xr: Vec<f64> = (0..n).map(|i| f64::from(iq[2 * i])).collect();
    let xi: Vec<f64> = (0..n).map(|i| f64::from(iq[2 * i + 1])).collect();
    // ---- stage 1
    let m = 1usize << (usize::BITS - 1 - n.leading_zeros());
    let w_m = bh4(m);
    let w_n = bh4(n);
    let wsum: f64 = w_n.iter().sum();
    let mut rr = xr.clone();
    let mut ri = xi.clone();
    let mut f0 = vec![0.0; count];
    let fft = FftPlanner::<f64>::new().plan_fft_forward(m);
    for slot in f0.iter_mut() {
        let mut buf: Vec<Complex<f64>> = (0..m).map(|i| Complex::new(rr[i] * w_m[i], ri[i] * w_m[i])).collect();
        fft.process(&mut buf);
        let mut kbest = 0;
        let mut pbest = -1.0;
        for (k, v) in buf.iter().enumerate() {
            let p = v.re * v.re + v.im * v.im;
            if p > pbest {
                pbest = p;
                kbest = k;
            }
        }
        let k0 = if kbest < m / 2 { kbest as f64 } else { kbest as f64 - m as f64 };
        let f = newton_peak(&rr, &ri, &w_n, k0 / m as f64);
        let (mut sr, mut si) = (0.0, 0.0);
        for i in 0..n {
            let ang = -phase(f, i as f64);
            let wc = w_n[i] * ang.cos();
            let ws = w_n[i] * ang.sin();
            sr += rr[i] * wc - ri[i] * ws;
            si += rr[i] * ws + ri[i] * wc;
        }
        let (ar, ai) = (sr / wsum, si / wsum);
        for i in 0..n {
            let (s, c) = phase(f, i as f64).sin_cos();
            rr[i] -= ar * c - ai * s;
            ri[i] -= ar * s + ai * c;
        }
        *slot = f;
    }
    f0.sort_by(|a, b| a.total_cmp(b));
    // ---- stage 2
    let k = count;
    let reference = (n as f64 - 1.0) / 2.0;
    let mut f = f0.clone();
    let mut gr = vec![0.0; k * k];
    let mut gi = vec![0.0; k * k];
    let mut br = vec![0.0; k];
    let mut bi = vec![0.0; k];
    let mut ec = vec![0.0; k];
    let mut es = vec![0.0; k];
    for i in 0..n {
        let t = i as f64 - reference;
        for q in 0..k {
            let (s, c) = phase(f[q], t).sin_cos();
            ec[q] = c;
            es[q] = s;
        }
        for p in 0..k {
            br[p] += ec[p] * xr[i] + es[p] * xi[i];
            bi[p] += ec[p] * xi[i] - es[p] * xr[i];
            for q in 0..k {
                gr[p * k + q] += ec[p] * ec[q] + es[p] * es[q];
                gi[p * k + q] += ec[p] * es[q] - es[p] * ec[q];
            }
        }
    }
    let mut big = vec![0.0; 4 * k * k];
    for p in 0..k {
        for q in 0..k {
            big[p * 2 * k + q] = gr[p * k + q];
            big[p * 2 * k + k + q] = -gi[p * k + q];
            big[(k + p) * 2 * k + q] = gi[p * k + q];
            big[(k + p) * 2 * k + k + q] = gr[p * k + q];
        }
    }
    let mut rhs: Vec<f64> = br.iter().chain(bi.iter()).copied().collect();
    let amps = solve(&mut big, &mut rhs, 2 * k);
    let mut ar = vec![0.0; k];
    let mut ai = vec![0.0; k];
    let mut iterations = 0u32;
    let mut converged = false;
    let mut usable = amps.is_some();
    let mut res_r = vec![0.0; n];
    let mut res_i = vec![0.0; n];
    if let Some(a) = amps {
        ar.copy_from_slice(&a[..k]);
        ai.copy_from_slice(&a[k..]);
        let mut cost = residual(&xr, &xi, &f, &ar, &ai, reference, &mut res_r, &mut res_i);
        let np = 3 * k;
        let mut d_re = vec![0.0; np];
        let mut d_im = vec![0.0; np];
        let mut trial_r = vec![0.0; n];
        let mut trial_i = vec![0.0; n];
        for it in 1..=GN_MAX_ITER {
            iterations = it as u32;
            let mut h = vec![0.0; np * np];
            let mut g = vec![0.0; np];
            for i in 0..n {
                let t = i as f64 - reference;
                for q in 0..k {
                    let (s, c) = phase(f[q], t).sin_cos();
                    d_re[q] = c;
                    d_im[q] = s;
                    d_re[k + q] = -s;
                    d_im[k + q] = c;
                    let er = ar[q] * c - ai[q] * s;
                    let ei = ar[q] * s + ai[q] * c;
                    let sc = TWO_PI * t / n as f64;
                    d_re[2 * k + q] = -sc * ei;
                    d_im[2 * k + q] = sc * er;
                }
                let (r0, r1) = (res_r[i], res_i[i]);
                for p in 0..np {
                    let (pr, pi) = (d_re[p], d_im[p]);
                    g[p] += pr * r0 + pi * r1;
                    for q in p..np {
                        h[p * np + q] += pr * d_re[q] + pi * d_im[q];
                    }
                }
            }
            for p in 0..np {
                for q in 0..p {
                    h[p * np + q] = h[q * np + p];
                }
            }
            let Some(st) = solve(&mut h, &mut g, np) else {
                converged = false;
                break;
            };
            let mut lam = 1.0;
            let mut ok = false;
            let mut fn_ = f.clone();
            let mut an = ar.clone();
            let mut ain = ai.clone();
            let mut cn = cost;
            for _ in 0..10 {
                for q in 0..k {
                    fn_[q] = f[q] + lam * st[2 * k + q] / n as f64;
                    an[q] = ar[q] + lam * st[q];
                    ain[q] = ai[q] + lam * st[k + q];
                }
                cn = residual(&xr, &xi, &fn_, &an, &ain, reference, &mut trial_r, &mut trial_i);
                if cn <= cost {
                    ok = true;
                    break;
                }
                lam /= 2.0;
            }
            if !ok {
                converged = true;
                break;
            }
            let max_step = (0..k).map(|q| (lam * st[2 * k + q]).abs()).fold(0.0, f64::max);
            f = fn_;
            ar = an;
            ai = ain;
            cost = cn;
            res_r.copy_from_slice(&trial_r);
            res_i.copy_from_slice(&trial_i);
            if max_step < GN_STEP_BINS {
                converged = true;
                break;
            }
        }
        if f.iter().chain(ar.iter()).chain(ai.iter()).any(|v| !v.is_finite()) {
            usable = false;
        }
    }
    if !usable {
        f = f0;
        ar = vec![0.0; k];
        ai = vec![0.0; k];
        converged = false;
    } else {
        for q in 0..k {
            let (s, c) = (-phase(f[q], reference)).sin_cos();
            let (a0, a1) = (ar[q] * c - ai[q] * s, ar[q] * s + ai[q] * c);
            ar[q] = a0;
            ai[q] = a1;
        }
    }
    let mut order: Vec<usize> = (0..k).collect();
    order.sort_by(|&p, &q| f[p].total_cmp(&f[q]));
    Ok(ToneEstimate {
        freqs_cycles_per_sample: order.iter().map(|&i| f[i]).collect(),
        amp_re: order.iter().map(|&i| ar[i]).collect(),
        amp_im: order.iter().map(|&i| ai[i]).collect(),
        iterations,
        converged,
    })
}
