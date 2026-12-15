//! Windowed FFT, normalised power and linear-power accumulation (API.md section 4.2).
//! P_k = |FFT(w x)_k|^2 / (sum w)^2; P is summed linearly in f64 over `averages` non-overlapping frames, divided by the count
//! and converted once to dBFS, floored at 10 log10(1e-30) = -300.
use crate::fft::{FftBackend, C32};
use crate::window::Window;

pub struct SpectrumFrame {
    pub segment: u64,
    pub first_sample: u64,
    pub last_sample: u64,
    pub frames_averaged: u32,
    /// Some decimated sample in this spectrum came from a FIR that still held zero history after a reset.
    pub warmup: bool,
    /// RF centre of the segment this spectrum belongs to; `None` = unknown.
    pub center_frequency_hz: Option<f64>,
    /// dBFS per bin in FFT order (DC at 0).
    pub dbfs: Vec<f32>,
}

pub struct Spectrum {
    n: usize,
    averages: u32,
    win: Vec<f32>,
    inv_sum_w2: f64,
    fft: Box<dyn FftBackend>,
    buf: Vec<C32>,
    fill: usize,
    acc: Vec<f64>,
    frames: u32,
    first_dec: u64,
    last_dec: u64,
}

pub fn enbw_bins(w: &[f64]) -> f64 {
    let s: f64 = w.iter().sum();
    let s2: f64 = w.iter().map(|v| v * v).sum();
    w.len() as f64 * s2 / (s * s)
}

impl Spectrum {
    pub fn new(fft: Box<dyn FftBackend>, window: Window, averages: u32) -> Spectrum {
        let n = fft.size();
        let w = window.coefficients(n);
        let sum_w: f64 = w.iter().sum();
        Spectrum {
            n,
            averages,
            win: w.iter().map(|&v| v as f32).collect(),
            inv_sum_w2: 1.0 / (sum_w * sum_w),
            fft,
            buf: vec![C32::new(0.0, 0.0); n],
            fill: 0,
            acc: vec![0.0; n],
            frames: 0,
            first_dec: 0,
            last_dec: 0,
        }
    }
    pub fn memory_bytes(n: usize) -> usize {
        n * (8 + 8 + 4) + n * 16 // buf, acc, window, FFT scratch estimate
    }
    pub fn fft_name(&self) -> (&'static str, &'static str) {
        (self.fft.name(), self.fft.version())
    }
    /// Work a reset would discard: (complete FFT frames accumulated toward an average, samples in the open window).
    pub fn pending(&self) -> (u32, usize) {
        (self.frames, self.fill)
    }
    /// Discards the partial frame and the partial average (a discontinuity; API.md 2.4 R1).
    pub fn reset(&mut self) {
        self.fill = 0;
        self.frames = 0;
        self.acc.fill(0.0);
    }
    /// Pushes `count` interleaved decimated samples whose first has decimated index `first_index`.
    /// Returns a frame (via `emit`) each time `averages` FFT frames have accumulated.
    pub fn push(&mut self, data: &[f32], count: usize, first_index: u64, mut emit: impl FnMut(u32, u64, u64, Vec<f32>)) {
        let _ = &mut emit;
        for i in 0..count {
            let idx = first_index + i as u64;
            if self.fill == 0 && self.frames == 0 {
                self.first_dec = idx;
            }
            self.buf[self.fill] = C32::new(data[2 * i] * self.win[self.fill], data[2 * i + 1] * self.win[self.fill]);
            self.fill += 1;
            if self.fill == self.n {
                self.last_dec = idx;
                self.fft.forward(&mut self.buf);
                for (a, b) in self.acc.iter_mut().zip(self.buf.iter()) {
                    let (re, im) = (b.re as f64, b.im as f64);
                    *a += (re * re + im * im) * self.inv_sum_w2;
                }
                self.fill = 0;
                self.frames += 1;
                if self.frames == self.averages {
                    let k = self.frames as f64;
                    let db: Vec<f32> = self.acc.iter().map(|&p| (10.0 * (p / k).max(1e-30).log10()) as f32).collect();
                    emit(self.frames, self.first_dec, self.last_dec, db);
                    self.frames = 0;
                    self.acc.fill(0.0);
                }
            }
        }
    }
}
