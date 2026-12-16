//! Signal measurements over a whole record of interleaved f32 IQ (Experimental). Twin of packages/dsp/src/measurements.ts; both
//! implement the algorithms in research/dsp-engine/MISSING-METRICS.md and are checked against the reference fixtures and the
//! Python-generated vectors in packages/dsp/test/vectors/measure-vectors.json.
//!
//! Everything is f64 and reports cycles per sample (multiply by the sample rate for hertz). One flat entry point, [`measure`],
//! is shared by the wasm export, the addon and the native fixture runner; the kinds and their output layouts are the `KIND_*`
//! constants below.
use crate::error::DspError;
use crate::estimator::estimate_tones;
use rustfft::{num_complex::Complex, FftPlanner};
use std::f64::consts::PI;

const TWO_PI: f64 = 2.0 * PI;

pub const KIND_TONE_PHASE: u32 = 1;
pub const KIND_AM: u32 = 2;
pub const KIND_FM: u32 = 3;
pub const KIND_JUMPS: u32 = 4;
pub const KIND_DIGITAL: u32 = 5;
pub const KIND_QPSK_CARRIER: u32 = 6;

/// Largest result vector any kind returns (jumps: 1 + 2 per event).
pub const MAX_JUMPS: usize = 1024;
pub const MAX_OUT: usize = 1 + 2 * MAX_JUMPS;

fn bad<T>(m: impl Into<String>) -> Result<T, DspError> {
    Err(DspError::InvalidParameter(m.into()))
}

fn bh4(n: usize) -> Vec<f64> {
    (0..n)
        .map(|k| {
            let t = TWO_PI * k as f64 / n as f64;
            0.35875 - 0.48829 * t.cos() + 0.14128 * (2.0 * t).cos() - 0.01168 * (3.0 * t).cos()
        })
        .collect()
}

#[inline]
fn wrap_pi(x: f64) -> f64 {
    let r = x - TWO_PI * (x / TWO_PI).round();
    if r >= PI {
        r - TWO_PI
    } else if r < -PI {
        r + TWO_PI
    } else {
        r
    }
}

struct Record {
    re: Vec<f64>,
    im: Vec<f64>,
}

fn load(iq: &[f32], min_samples: usize) -> Result<Record, DspError> {
    if !iq.len().is_multiple_of(2) {
        return Err(DspError::MalformedFrame("interleaved IQ must hold whole complex samples".into()));
    }
    let n = iq.len() / 2;
    if n < min_samples {
        return bad(format!("need at least {min_samples} samples, got {n}"));
    }
    if iq.iter().any(|v| !v.is_finite()) {
        return bad("samples must be finite");
    }
    Ok(Record {
        re: (0..n).map(|i| f64::from(iq[2 * i])).collect(),
        im: (0..n).map(|i| f64::from(iq[2 * i + 1])).collect(),
    })
}

/// Windowed DTFT amplitude sum(x w e^{-j 2 pi f n}) / sum(w); `f` in cycles per sample. Phase is reduced before the trig call.
fn dtft(re: &[f64], im: &[f64], w: &[f64], wsum: f64, f: f64) -> (f64, f64) {
    let (mut sr, mut si) = (0.0, 0.0);
    for i in 0..w.len() {
        let p = f * i as f64;
        let (s, c) = (-TWO_PI * (p - p.round())).sin_cos();
        let (wc, ws) = (w[i] * c, w[i] * s);
        sr += re[i] * wc - im[i] * ws;
        si += re[i] * ws + im[i] * wc;
    }
    (sr / wsum, si / wsum)
}

/// Golden-section maximum of the windowed |DTFT| on [f0 - half, f0 + half].
fn refine(re: &[f64], im: &[f64], w: &[f64], wsum: f64, f0: f64, half: f64) -> f64 {
    let gr = (5f64.sqrt() - 1.0) / 2.0;
    let mag = |f: f64| {
        let (a, b) = dtft(re, im, w, wsum, f);
        a * a + b * b
    };
    let (mut lo, mut hi) = (f0 - half, f0 + half);
    let (mut c, mut d) = (hi - gr * (hi - lo), lo + gr * (hi - lo));
    let (mut fc, mut fd) = (mag(c), mag(d));
    for _ in 0..60 {
        if fc > fd {
            hi = d;
            d = c;
            fd = fc;
            c = hi - gr * (hi - lo);
            fc = mag(c);
        } else {
            lo = c;
            c = d;
            fc = fd;
            d = lo + gr * (hi - lo);
            fd = mag(d);
        }
    }
    (lo + hi) / 2.0
}

fn next_pow2(n: usize) -> usize {
    n.next_power_of_two()
}

/// Power spectrum of the zero-padded, windowed record on `m` bins (m a power of two, m >= n).
fn power_spectrum(re: &[f64], im: &[f64], w: &[f64], m: usize) -> Vec<f64> {
    let mut buf: Vec<Complex<f64>> = (0..m)
        .map(|i| {
            if i < re.len() {
                Complex::new(re[i] * w[i], im[i] * w[i])
            } else {
                Complex::new(0.0, 0.0)
            }
        })
        .collect();
    FftPlanner::<f64>::new().plan_fft_forward(m).process(&mut buf);
    buf.iter().map(|c| c.norm_sqr()).collect()
}

/// Strongest bin of `p` among indices [lo, hi); returned as a signed cycles-per-sample value in (-0.5, 0.5].
fn peak_cps(p: &[f64], lo: usize, hi: usize) -> f64 {
    let m = p.len();
    let mut kb = lo;
    for k in lo..hi.min(m) {
        if p[k] > p[kb] {
            kb = k;
        }
    }
    let k = if kb <= m / 2 { kb as f64 } else { kb as f64 - m as f64 };
    k / m as f64
}

fn db20(a: f64) -> f64 {
    20.0 * a.max(1e-300).log10()
}

// ---- tone phase -------------------------------------------------------------------------------------------------------------

/// Frequency (cycles per sample), amplitude and phase at sample 0 of the dominant tone (joint-ml fit).
pub fn tone_phase(iq: &[f32]) -> Result<[f64; 3], DspError> {
    let e = estimate_tones(iq, 1)?;
    Ok([
        e.freqs_cycles_per_sample[0],
        e.amp_re[0].hypot(e.amp_im[0]),
        e.amp_im[0].atan2(e.amp_re[0]),
    ])
}

// ---- AM -------------------------------------------------------------------------------------------------------------------

/// `[carrier_cps, carrier_dbfs, mod_index, mod_freq_cps, sideband_dbc]` for `A (1 + m cos(2 pi fm n)) exp(j 2 pi fc n)`.
pub fn am(iq: &[f32]) -> Result<[f64; 5], DspError> {
    let r = load(iq, 256)?;
    let n = r.re.len();
    let w = bh4(n);
    let wsum: f64 = w.iter().sum();
    let m = next_pow2(n);
    let fc0 = peak_cps(&power_spectrum(&r.re, &r.im, &w, m), 0, m);
    let fc = refine(&r.re, &r.im, &w, wsum, fc0, 1.5 / m as f64);
    let env: Vec<f64> = (0..n).map(|i| r.re[i].hypot(r.im[i])).collect();
    let mean = env.iter().sum::<f64>() / n as f64;
    let d: Vec<f64> = env.iter().map(|v| v - mean).collect();
    let zero = vec![0.0; n];
    let fm0 = peak_cps(&power_spectrum(&d, &zero, &w, m), 3, m / 2);
    let fm = refine(&d, &zero, &w, wsum, fm0, 1.5 / m as f64);
    let (ar, ai) = dtft(&d, &zero, &w, wsum, fm);
    let index = 2.0 * ar.hypot(ai) / mean;
    let amp = |f: f64| {
        let (a, b) = dtft(&r.re, &r.im, &w, wsum, f);
        a.hypot(b)
    };
    let (c, u, l) = (amp(fc), amp(fc + fm), amp(fc - fm));
    Ok([fc, db20(c), index, fm, db20((u + l) / 2.0 / c)])
}

// ---- FM -------------------------------------------------------------------------------------------------------------------

/// Phase increments of consecutive samples, in cycles per sample (each in [-0.5, 0.5)).
fn increments(r: &Record) -> Vec<f64> {
    (1..r.re.len())
        .map(|k| {
            let re = r.re[k] * r.re[k - 1] + r.im[k] * r.im[k - 1];
            let im = r.im[k] * r.re[k - 1] - r.re[k] * r.im[k - 1];
            im.atan2(re) / TWO_PI
        })
        .collect()
}

/// `[carrier_cps, mod_freq_cps, peak_deviation_cps, beta, line_dbfs_k-5 .. k+5]` for constant-envelope FM.
pub fn fm(iq: &[f32]) -> Result<[f64; 15], DspError> {
    let r = load(iq, 256)?;
    let n = r.re.len();
    let inc = increments(&r);
    let mean = inc.iter().sum::<f64>() / inc.len() as f64;
    let d: Vec<f64> = inc.iter().map(|v| v - mean).collect();
    let zero = vec![0.0; d.len()];
    let wd = bh4(d.len());
    let wdsum: f64 = wd.iter().sum();
    let m = next_pow2(d.len());
    let fm0 = peak_cps(&power_spectrum(&d, &zero, &wd, m), 3, m / 2);
    let fm = refine(&d, &zero, &wd, wdsum, fm0, 1.5 / m as f64);
    let (fc, dev) = fit_sinusoid(&inc, fm);
    let w = bh4(n);
    let wsum: f64 = w.iter().sum();
    let mut out = [0.0; 15];
    out[0] = fc;
    out[1] = fm;
    out[2] = dev;
    out[3] = dev / fm;
    for (j, k) in (-5i32..=5).enumerate() {
        let (a, b) = dtft(&r.re, &r.im, &w, wsum, fc + f64::from(k) * fm);
        out[4 + j] = db20(a.hypot(b));
    }
    Ok(out)
}

// ---- discontinuities ------------------------------------------------------------------------------------------------------

/// Least-squares fit of offset + a cos + b sin at frequency f (cycles per sample): (offset, amplitude). Unbiased for non-integer periods.
fn fit_sinusoid(x: &[f64], f: f64) -> (f64, f64) {
    let (mut c, mut s, mut cc, mut ss, mut cs, mut x0, mut xc, mut xs) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    for (i, &xi) in x.iter().enumerate() {
        let (si, ci) = (2.0 * std::f64::consts::PI * f * i as f64).sin_cos();
        c += ci;
        s += si;
        cc += ci * ci;
        ss += si * si;
        cs += ci * si;
        x0 += xi;
        xc += xi * ci;
        xs += xi * si;
    }
    let mut m = [[x.len() as f64, c, s, x0], [c, cc, cs, xc], [s, cs, ss, xs]];
    for i in 0..3 {
        let mut p = i;
        for r in i + 1..3 {
            if m[r][i].abs() > m[p][i].abs() {
                p = r;
            }
        }
        m.swap(i, p);
        for r in i + 1..3 {
            let k = m[r][i] / m[i][i];
            for c2 in i..4 {
                m[r][c2] -= k * m[i][c2];
            }
        }
    }
    let mut sol = [0.0; 3];
    for i in (0..3).rev() {
        let mut v = m[i][3];
        for c2 in i + 1..3 {
            v -= m[i][c2] * sol[c2];
        }
        sol[i] = v / m[i][i];
    }
    (sol[0], sol[1].hypot(sol[2]))
}

fn median(v: &mut [f64]) -> f64 {
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    if n % 2 == 1 {
        v[n / 2]
    } else {
        (v[n / 2 - 1] + v[n / 2]) / 2.0
    }
}

/// Phase steps in a tone: `(first sample after each break, step in radians wrapped to [-pi, pi))`.
/// An increment is flagged when it departs from the median increment by more than max(0.1 rad, 10 robust sigma); consecutive
/// flagged increments form one event whose step is their sum. Steps below the threshold are not detected.
pub fn jumps(iq: &[f32], threshold: f64) -> Result<Vec<(usize, f64)>, DspError> {
    let r = load(iq, 8)?;
    let inc = increments(&r);
    let med = median(&mut inc.clone());
    let res: Vec<f64> = inc.iter().map(|v| wrap_pi(TWO_PI * (v - med))).collect();
    let mut a: Vec<f64> = res.iter().map(|v| v.abs()).collect();
    let sigma = 1.4826 * median(&mut a);
    let thr = if threshold > 0.0 { threshold } else { (10.0 * sigma).max(0.1) };
    let mut out: Vec<(usize, f64)> = Vec::new();
    let mut k = 0;
    while k < res.len() {
        if res[k].abs() > thr {
            let start = k;
            let mut sum = 0.0;
            while k < res.len() && res[k].abs() > thr {
                sum += res[k];
                k += 1;
            }
            out.push((start + 1, wrap_pi(sum)));
        } else {
            k += 1;
        }
    }
    if out.len() > MAX_JUMPS {
        return Err(DspError::ResourceLimitExceeded(format!("more than {MAX_JUMPS} discontinuities")));
    }
    Ok(out)
}

// ---- digital receiver -----------------------------------------------------------------------------------------------------

/// What a receiver is told about the transmission (reference README, "Result interface").
#[derive(Debug, Clone, PartialEq)]
pub struct DigitalConfig {
    pub bits_per_symbol: usize,
    /// (amplitude, label) per axis level; the label is the Gray-coded bit group of that level, most significant bit first.
    pub levels: Vec<(f64, u32)>,
    pub samples_per_symbol: usize,
    /// Index into the full convolution `conv(rx, taps)` of symbol 0.
    pub first_symbol_index: usize,
    pub n_symbols: usize,
    /// Known transmit gain (amplitude of a unit-power constellation point at the symbol instant).
    pub tx_gain: f64,
    pub taps: Vec<f64>,
    /// One 0/1 per transmitted bit (`n_symbols * bits_per_symbol`); empty when the kind needs none.
    pub bits: Vec<u8>,
}

impl DigitalConfig {
    /// Flat layout: `[bps, nLevels, (amp, label) x nLevels, sps, firstIndex, nSymbols, gain, nTaps, taps.., bits..]`.
    pub fn from_params(p: &[f64]) -> Result<DigitalConfig, DspError> {
        let take = |i: usize| -> Result<f64, DspError> {
            match p.get(i) {
                Some(v) if v.is_finite() => Ok(*v),
                _ => bad("digital parameters are truncated or not finite"),
            }
        };
        let int = |i: usize| -> Result<usize, DspError> {
            let v = take(i)?;
            if v < 0.0 || v.fract() != 0.0 || v > 1e9 {
                return bad("digital parameter must be a non-negative integer");
            }
            Ok(v as usize)
        };
        let bps = int(0)?;
        let nl = int(1)?;
        if !(1..=8).contains(&bps) || !(2..=16).contains(&nl) {
            return bad("bitsPerSymbol must be 1..8 and levels 2..16");
        }
        let mut levels = Vec::with_capacity(nl);
        for i in 0..nl {
            levels.push((take(2 + 2 * i)?, int(3 + 2 * i)? as u32));
        }
        let b = 2 + 2 * nl;
        let (sps, first, nsym, g, nt) = (int(b)?, int(b + 1)?, int(b + 2)?, take(b + 3)?, int(b + 4)?);
        if sps < 2 || nsym < 1 || nt < 1 || g.is_nan() || g <= 0.0 || p.len() < b + 5 + nt {
            return bad("invalid samplesPerSymbol, nSymbols, txGain or taps");
        }
        let taps = p[b + 5..b + 5 + nt].to_vec();
        let bits: Vec<u8> = p[b + 5 + nt..].iter().map(|v| u8::from(*v != 0.0)).collect();
        Ok(DigitalConfig {
            bits_per_symbol: bps,
            levels,
            samples_per_symbol: sps,
            first_symbol_index: first,
            n_symbols: nsym,
            tx_gain: g,
            taps,
            bits,
        })
    }
}

/// Matched-filter outputs at the symbol instants, y[first + k sps] of the full convolution with the taps.
fn matched_symbols(r: &Record, c: &DigitalConfig) -> Result<Vec<(f64, f64)>, DspError> {
    let n = r.re.len();
    let last = c.first_symbol_index + (c.n_symbols - 1) * c.samples_per_symbol;
    if last >= n + c.taps.len() - 1 {
        return bad("record is shorter than the configured symbols");
    }
    Ok((0..c.n_symbols)
        .map(|k| {
            let i = c.first_symbol_index + k * c.samples_per_symbol;
            let (mut yr, mut yi) = (0.0, 0.0);
            for (j, h) in c.taps.iter().enumerate() {
                if i >= j && i - j < n {
                    yr += h * r.re[i - j];
                    yi += h * r.im[i - j];
                }
            }
            (yr, yi)
        })
        .collect())
}

fn nearest(levels: &[(f64, u32)], v: f64) -> (f64, u32) {
    let mut best = levels[0];
    for l in levels {
        if (v - l.0).abs() < (v - best.0).abs() {
            best = *l;
        }
    }
    best
}

fn label_of(levels: &[(f64, u32)], bits: &[u8]) -> Result<f64, DspError> {
    let v = bits.iter().fold(0u32, |a, b| (a << 1) | u32::from(*b));
    levels
        .iter()
        .find(|l| l.1 == v)
        .map(|l| l.0)
        .ok_or_else(|| DspError::InvalidParameter("bit group has no constellation level".into()))
}

/// Blind symbol rate (cycles per sample): the strongest line of the spectrum of |x|^2 between 0.01 and 0.5 cycles per sample.
pub fn symbol_rate(iq: &[f32]) -> Result<f64, DspError> {
    let r = load(iq, 256)?;
    let n = r.re.len();
    let p: Vec<f64> = (0..n).map(|i| r.re[i] * r.re[i] + r.im[i] * r.im[i]).collect();
    let mean = p.iter().sum::<f64>() / n as f64;
    let d: Vec<f64> = p.iter().map(|v| v - mean).collect();
    let zero = vec![0.0; n];
    let w = bh4(n);
    let wsum: f64 = w.iter().sum();
    let m = next_pow2(n);
    let ps = power_spectrum(&d, &zero, &w, m);
    let lo = (0.01 * m as f64).ceil() as usize;
    let f0 = peak_cps(&ps, lo, m / 2);
    Ok(refine(&d, &zero, &w, wsum, f0, 1.5 / m as f64))
}

/// `[symbol_rate_cps, n_symbols, evm_rms, bit_errors, ber]`. Data-aided: EVM and BER are measured against the transmitted bits.
pub fn digital(iq: &[f32], c: &DigitalConfig) -> Result<[f64; 5], DspError> {
    let nb = c.n_symbols * c.bits_per_symbol;
    if c.bits.len() != nb {
        return bad(format!("expected {nb} bits, got {}", c.bits.len()));
    }
    let r = load(iq, 256)?;
    let y = matched_symbols(&r, c)?;
    let bpa = if c.bits_per_symbol == 1 { 1 } else { c.bits_per_symbol / 2 };
    let two_axis = c.bits_per_symbol > 1;
    if two_axis && !c.bits_per_symbol.is_multiple_of(2) {
        return bad("two-axis constellations need an even number of bits per symbol");
    }
    // reference symbols from the bits
    let mut a = Vec::with_capacity(c.n_symbols);
    for k in 0..c.n_symbols {
        let b = &c.bits[k * c.bits_per_symbol..(k + 1) * c.bits_per_symbol];
        a.push(if two_axis {
            (label_of(&c.levels, &b[..bpa])?, label_of(&c.levels, &b[bpa..])?)
        } else {
            (label_of(&c.levels, b)?, 0.0)
        });
    }
    let y: Vec<(f64, f64)> = y.iter().map(|(re, im)| (re / c.tx_gain, im / c.tx_gain)).collect();
    let (mut num, mut den) = (0.0, 0.0);
    for k in 0..c.n_symbols {
        num += y[k].0 * a[k].0 + y[k].1 * a[k].1;
        den += a[k].0 * a[k].0 + a[k].1 * a[k].1;
    }
    let gh = num / den;
    let (mut err, mut pow) = (0.0, 0.0);
    let mut errors = 0usize;
    for k in 0..c.n_symbols {
        let (vr, vi) = (y[k].0 / gh, y[k].1 / gh);
        err += (vr - a[k].0).powi(2) + (vi - a[k].1).powi(2);
        pow += a[k].0 * a[k].0 + a[k].1 * a[k].1;
        let mut count = |v: f64, tx: &[u8]| {
            let (_, lab) = nearest(&c.levels, v);
            for (j, t) in tx.iter().enumerate() {
                if u8::from((lab >> (tx.len() - 1 - j)) & 1 == 1) != *t {
                    errors += 1;
                }
            }
        };
        let b = &c.bits[k * c.bits_per_symbol..(k + 1) * c.bits_per_symbol];
        if two_axis {
            count(vr, &b[..bpa]);
            count(vi, &b[bpa..]);
        } else {
            count(vr, b);
        }
    }
    Ok([
        symbol_rate(iq)?,
        c.n_symbols as f64,
        (err / pow).sqrt(),
        errors as f64,
        errors as f64 / nb as f64,
    ])
}

/// QPSK carrier offset: `[freq_cps, phase_offset_rad]`, the frequency and the phase at sample 0 of the rotation
/// `exp(j (2 pi f n + phi0))`, with phi0 wrapped to [-pi/4, pi/4) because QPSK is blind to quarter turns.
/// 4th-power estimate, then decision-directed derotation, then a joint-ml tone fit to the symbol-rate sequence.
pub fn qpsk_carrier(iq: &[f32], c: &DigitalConfig) -> Result<[f64; 2], DspError> {
    let r = load(iq, 256)?;
    let y = matched_symbols(&r, c)?;
    let ns = y.len();
    if ns < 64 {
        return bad("need at least 64 symbols");
    }
    // coarse: peak of the 4th power spectrum, in cycles per symbol
    let q: Vec<(f64, f64)> = y
        .iter()
        .map(|&(a, b)| {
            let (s_r, s_i) = (a * a - b * b, 2.0 * a * b);
            (s_r * s_r - s_i * s_i, 2.0 * s_r * s_i)
        })
        .collect();
    let (qr, qi): (Vec<f64>, Vec<f64>) = q.into_iter().unzip();
    let w = bh4(ns);
    let wsum: f64 = w.iter().sum();
    let m = next_pow2(4 * ns);
    let nu0 = peak_cps(&power_spectrum(&qr, &qi, &w, m), 0, m);
    let nu = refine(&qr, &qi, &w, wsum, nu0, 1.5 / m as f64);
    let w0 = nu / 4.0;
    let derot = |wk: f64, phi: f64, k: usize, v: (f64, f64)| {
        let p = wk * k as f64;
        let (s, cc) = (-TWO_PI * (p - p.round()) - phi).sin_cos();
        (v.0 * cc - v.1 * s, v.0 * s + v.1 * cc)
    };
    let (mut sr, mut si) = (0.0, 0.0);
    for (k, v) in y.iter().enumerate() {
        let z = derot(w0, 0.0, k, *v);
        let z2 = (z.0 * z.0 - z.1 * z.1, 2.0 * z.0 * z.1);
        sr += z2.0 * z2.0 - z2.1 * z2.1;
        si += 2.0 * z2.0 * z2.1;
    }
    let phi0 = (si.atan2(sr) - PI) / 4.0;
    // decision-directed residual
    let mut zs = Vec::with_capacity(2 * ns);
    for (k, v) in y.iter().enumerate() {
        let z = derot(w0, phi0, k, *v);
        let (sr_, si_) = (if z.0 >= 0.0 { 1.0 } else { -1.0 }, if z.1 >= 0.0 { 1.0 } else { -1.0 });
        let s = (sr_ / 2f64.sqrt(), si_ / 2f64.sqrt());
        // z conj(s)
        zs.push((z.0 * s.0 + z.1 * s.1) as f32);
        zs.push((z.1 * s.0 - z.0 * s.1) as f32);
    }
    let e = estimate_tones(&zs, 1)?;
    let f_sym = w0 + e.freqs_cycles_per_sample[0];
    let phi_sym0 = phi0 + e.amp_im[0].atan2(e.amp_re[0]);
    let f_cps = f_sym / c.samples_per_symbol as f64;
    // symbol 0 is centred on rx sample first - (taps - 1) / 2
    let centre = c.first_symbol_index as f64 - (c.taps.len() as f64 - 1.0) / 2.0;
    let phi = phi_sym0 - TWO_PI * f_cps * centre;
    let quarter = PI / 2.0;
    let wrapped = (phi + quarter / 2.0).rem_euclid(quarter) - quarter / 2.0;
    Ok([f_cps, wrapped])
}

// ---- flat entry point -----------------------------------------------------------------------------------------------------

/// Dispatches one measurement. Output layouts:
/// - `KIND_TONE_PHASE`: `[freq_cps, amplitude, phase_rad_at_sample_0]`
/// - `KIND_AM`: `[carrier_cps, carrier_dbfs, mod_index, mod_freq_cps, sideband_dbc]`
/// - `KIND_FM`: `[carrier_cps, mod_freq_cps, peak_dev_cps, beta, 11 line powers dBFS for k = -5..5]`
/// - `KIND_JUMPS` (params `[threshold_rad]`, 0 or absent for automatic): `[count, index.., step_rad..]`
/// - `KIND_DIGITAL` (params: `DigitalConfig::from_params`): `[symbol_rate_cps, n_symbols, evm_rms, bit_errors, ber]`
/// - `KIND_QPSK_CARRIER` (same params, bits optional): `[freq_cps, phase_offset_mod_quarter_turn_rad]`
pub fn measure(kind: u32, iq: &[f32], params: &[f64]) -> Result<Vec<f64>, DspError> {
    match kind {
        KIND_TONE_PHASE => Ok(tone_phase(iq)?.to_vec()),
        KIND_AM => Ok(am(iq)?.to_vec()),
        KIND_FM => Ok(fm(iq)?.to_vec()),
        KIND_JUMPS => {
            let j = jumps(iq, params.first().copied().unwrap_or(0.0))?;
            let mut v = vec![j.len() as f64];
            v.extend(j.iter().map(|e| e.0 as f64));
            v.extend(j.iter().map(|e| e.1));
            Ok(v)
        }
        KIND_DIGITAL => Ok(digital(iq, &DigitalConfig::from_params(params)?)?.to_vec()),
        KIND_QPSK_CARRIER => Ok(qpsk_carrier(iq, &DigitalConfig::from_params(params)?)?.to_vec()),
        _ => bad(format!("unknown measurement kind {kind}")),
    }
}
