//! rftk-dsp: RF DSP kernels for the rftk feasibility study (research code, not published).
//!
//! Conventions (identical to research/dsp-engine/bench/kernels.ts so results are comparable):
//! - complex data is interleaved `[re, im, re, im, ...]` as f32 (f64 where marked);
//! - hot kernels never allocate; callers pass preallocated outputs;
//! - the FFT is the unnormalised forward DFT X[k] = sum x[n] exp(-j 2 pi k n / N).
//!
//! `exports` holds the raw `extern "C"` surface used from WebAssembly; `bg` (feature `bindgen`) is the wasm-bindgen layer.
// The hot loops use chunks_exact and index loops on purpose: they match bench/kernels.ts line for line and
// were measured, so style lints that would restructure them are allowed here.
#![allow(clippy::chunks_exact_to_as_chunks, clippy::needless_range_loop)]
pub mod allocstats;
pub mod conv;
pub mod exports;
pub mod fft;
pub mod fir;
pub mod fixture;
pub mod nco;
pub mod pipeline;
pub mod spectrum;

#[cfg(feature = "bindgen")]
pub mod bg;

/// Windowed-sinc low-pass FIR (Hamming), unity DC gain. `cutoff` in cycles per sample. Same as bench/fixture.ts designLowpass.
pub fn design_lowpass(num_taps: usize, cutoff: f64) -> Vec<f64> {
    use std::f64::consts::PI;
    let m = (num_taps as f64 - 1.0) / 2.0;
    let mut h: Vec<f64> = (0..num_taps)
        .map(|i| {
            let x = i as f64 - m;
            let sinc = if x == 0.0 {
                2.0 * cutoff
            } else {
                (2.0 * PI * cutoff * x).sin() / (PI * x)
            };
            sinc * (0.54 - 0.46 * (2.0 * PI * i as f64 / (num_taps as f64 - 1.0)).cos())
        })
        .collect();
    let sum: f64 = h.iter().sum();
    h.iter_mut().for_each(|v| *v /= sum);
    h
}
