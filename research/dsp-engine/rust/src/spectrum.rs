//! Windowed power spectrum, averaged over frames: P[k] = mean_frames |FFT(w x)[k]|^2 / (sum w)^2, FFT bin order.
//! Accumulation is always f64. `f64path` runs window, FFT and square in f64 (precision reference path).
use crate::fft::{FftF32, FftF64};
use std::f64::consts::PI;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Window {
    /// Periodic Hann, scipy get_window('hann').
    Hann = 0,
    /// Four-term Blackman-Harris (a0 .35875, a1 .48829, a2 .14128, a3 .01168), periodic, scipy get_window('blackmanharris').
    BlackmanHarris = 1,
}
impl Window {
    pub fn from_code(c: u32) -> Window {
        if c == 1 {
            Window::BlackmanHarris
        } else {
            Window::Hann
        }
    }
    pub fn coeffs(self, n: usize) -> Vec<f64> {
        (0..n)
            .map(|i| {
                let x = 2.0 * PI * i as f64 / n as f64;
                match self {
                    Window::Hann => 0.5 - 0.5 * x.cos(),
                    Window::BlackmanHarris => {
                        0.35875 - 0.48829 * x.cos() + 0.14128 * (2.0 * x).cos()
                            - 0.01168 * (3.0 * x).cos()
                    }
                }
            })
            .collect()
    }
}
enum Engine {
    F32 {
        fft: FftF32,
        win: Vec<f32>,
        work: Vec<f32>,
    },
    F64 {
        fft: FftF64,
        win: Vec<f64>,
        work: Vec<f64>,
    },
}
pub struct PowerSpectrum {
    n: usize,
    eng: Engine,
    pub acc: Vec<f64>,
    frames: usize,
    sum_w: f64,
}
impl PowerSpectrum {
    pub fn new(n: usize, window: Window, f64path: bool) -> Self {
        let w = window.coeffs(n);
        let sum_w = w.iter().sum();
        let eng = if f64path {
            Engine::F64 {
                fft: FftF64::new(n),
                win: w,
                work: vec![0.0; 2 * n],
            }
        } else {
            Engine::F32 {
                fft: FftF32::new(n),
                win: w.iter().map(|&v| v as f32).collect(),
                work: vec![0.0; 2 * n],
            }
        };
        PowerSpectrum {
            n,
            eng,
            acc: vec![0.0; n],
            frames: 0,
            sum_w,
        }
    }
    pub fn reset(&mut self) {
        self.acc.fill(0.0);
        self.frames = 0;
    }
    pub fn frames(&self) -> usize {
        self.frames
    }
    /// Consumes floor(n_in / n) frames from src; returns the frame count.
    pub fn accumulate(&mut self, src: &[f32], n_in: usize) -> usize {
        let n = self.n;
        let mut f = 0;
        let mut done = 0;
        while f + n <= n_in {
            let s = &src[2 * f..2 * (f + n)];
            match &mut self.eng {
                Engine::F32 { fft, win, work } => {
                    for ((o, x), w) in work
                        .chunks_exact_mut(2)
                        .zip(s.chunks_exact(2))
                        .zip(win.iter())
                    {
                        o[0] = x[0] * w;
                        o[1] = x[1] * w;
                    }
                    fft.forward(work);
                    for (a, x) in self.acc.iter_mut().zip(work.chunks_exact(2)) {
                        let (re, im) = (x[0] as f64, x[1] as f64);
                        *a += re * re + im * im;
                    }
                }
                Engine::F64 { fft, win, work } => {
                    for ((o, x), w) in work
                        .chunks_exact_mut(2)
                        .zip(s.chunks_exact(2))
                        .zip(win.iter())
                    {
                        o[0] = x[0] as f64 * w;
                        o[1] = x[1] as f64 * w;
                    }
                    fft.forward(work);
                    for (a, x) in self.acc.iter_mut().zip(work.chunks_exact(2)) {
                        *a += x[0] * x[0] + x[1] * x[1];
                    }
                }
            }
            f += n;
            done += 1;
        }
        self.frames += done;
        done
    }
    /// Averaged spectrum in dB (10 log10, floor 1e-30); resets the accumulator. No-op when no frame was accumulated.
    pub fn finish_db(&mut self, dst: &mut [f64]) {
        if self.frames > 0 {
            let k = 1.0 / (self.frames as f64 * self.sum_w * self.sum_w);
            for (d, a) in dst.iter_mut().zip(&self.acc) {
                *d = 10.0 * (a * k).max(1e-30).log10();
            }
        }
        self.reset();
    }
    pub fn finish_linear(&mut self, dst: &mut [f64]) {
        if self.frames > 0 {
            let k = 1.0 / (self.frames as f64 * self.sum_w * self.sum_w);
            for (d, a) in dst.iter_mut().zip(&self.acc) {
                *d = a * k;
            }
        }
        self.reset();
    }
}
