//! Phase-continuous NCO mixer: y[n] = x[n] * exp(+j 2 pi f n), f in cycles per sample (freqHz / fs), signed.
//! To bring a signal at +F Hz down to DC, mix with -F.
//! The phase is an f64 in cycles, advanced by `f` per sample and wrapped to [0,1): the operation sequence is the same for
//! every chunking, so output is bit-identical across chunk plans. Accumulated phase error is bounded by n * 2^-53 cycles
//! (about 1e-7 cycles after 1e9 samples).
use std::f64::consts::PI;

pub struct Nco {
    step: f64,
    phase0: f64,
    phase: f64,
}

impl Nco {
    pub fn new(cycles_per_sample: f64, phase0_cycles: f64) -> Nco {
        let p0 = phase0_cycles - phase0_cycles.floor();
        Nco {
            step: cycles_per_sample,
            phase0: p0,
            phase: p0,
        }
    }
    pub fn reset(&mut self) {
        self.phase = self.phase0;
    }
    /// Current phase in cycles, [0,1): the phase of the next sample to be mixed.
    pub fn phase(&self) -> f64 {
        self.phase
    }
    /// Mixes `n` interleaved complex samples in place.
    pub fn mix(&mut self, buf: &mut [f32], n: usize) {
        for i in 0..n {
            let (s, c) = (2.0 * PI * self.phase).sin_cos();
            let xr = buf[2 * i] as f64;
            let xi = buf[2 * i + 1] as f64;
            buf[2 * i] = (xr * c - xi * s) as f32;
            buf[2 * i + 1] = (xr * s + xi * c) as f32;
            let p = self.phase + self.step;
            self.phase = p - p.floor();
        }
    }
}
