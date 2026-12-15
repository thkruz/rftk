//! Numerically controlled oscillator: y[n] = x[n] exp(j 2 pi f n), f in cycles per sample. Phase kept in f64.
use std::f64::consts::PI;

pub struct Nco {
    f: f64,
    phase: f64, // cycles, [0,1)
    step4: (f64, f64),
    step1: (f64, f64),
}
impl Nco {
    pub fn new(f: f64) -> Self {
        Nco {
            f,
            phase: 0.0,
            step4: ((8.0 * PI * f).cos(), (8.0 * PI * f).sin()),
            step1: ((2.0 * PI * f).cos(), (2.0 * PI * f).sin()),
        }
    }
    pub fn reset(&mut self) {
        self.phase = 0.0;
    }
    pub fn phase(&self) -> f64 {
        self.phase
    }
    fn advance(&mut self, n: usize) {
        let p = self.phase + self.f * n as f64;
        self.phase = p - p.floor();
    }
    /// Four interleaved recurrence rotators (breaks the serial dependency), resynchronised to exact sin/cos at the start of each call.
    pub fn mix_recurrence(&mut self, src: &[f32], n: usize, dst: &mut [f32]) {
        let mut c = [0.0f64; 4];
        let mut s = [0.0f64; 4];
        for k in 0..4 {
            let w = 2.0 * PI * (self.phase + self.f * k as f64);
            c[k] = w.cos();
            s[k] = w.sin();
        }
        let (cd, sd) = self.step4;
        let quads = n / 4;
        for q in 0..quads {
            let i = 8 * q;
            for k in 0..4 {
                let xr = src[i + 2 * k] as f64;
                let xi = src[i + 2 * k + 1] as f64;
                dst[i + 2 * k] = (xr * c[k] - xi * s[k]) as f32;
                dst[i + 2 * k + 1] = (xr * s[k] + xi * c[k]) as f32;
                let nc = c[k] * cd - s[k] * sd;
                s[k] = c[k] * sd + s[k] * cd;
                c[k] = nc;
            }
        }
        let (mut cc, mut ss) = (c[0], s[0]);
        let (c1, s1) = self.step1;
        for i in quads * 4..n {
            let xr = src[2 * i] as f64;
            let xi = src[2 * i + 1] as f64;
            dst[2 * i] = (xr * cc - xi * ss) as f32;
            dst[2 * i + 1] = (xr * ss + xi * cc) as f32;
            let nc = cc * c1 - ss * s1;
            ss = cc * s1 + ss * c1;
            cc = nc;
        }
        self.advance(n);
    }
    /// Exact sin/cos per sample (accuracy reference path).
    pub fn mix_exact(&mut self, src: &[f32], n: usize, dst: &mut [f32]) {
        for i in 0..n {
            let mut ph = self.phase + self.f * i as f64;
            ph -= ph.floor();
            let (s, c) = (2.0 * PI * ph).sin_cos();
            let xr = src[2 * i] as f64;
            let xi = src[2 * i + 1] as f64;
            dst[2 * i] = (xr * c - xi * s) as f32;
            dst[2 * i + 1] = (xr * s + xi * c) as f32;
        }
        self.advance(n);
    }
}
/// Deliberately poor variant for the error budget: phase accumulated in f32, exact sin/cos of the f32 phase.
pub struct NcoF32Phase {
    f: f32,
    pub phase: f32,
}
impl NcoF32Phase {
    pub fn new(f: f32) -> Self {
        NcoF32Phase { f, phase: 0.0 }
    }
    pub fn run(&mut self, n: usize) {
        for _ in 0..n {
            self.phase += self.f;
            if self.phase >= 1.0 {
                self.phase -= 1.0;
            }
        }
    }
}
