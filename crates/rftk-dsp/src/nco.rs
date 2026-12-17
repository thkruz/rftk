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
    /// Index-anchored phase: sets the phase to frac(phase0 + step * offset) with no rounding until the final conversion to
    /// an f64 in [0,1) (see `exact_phase`). `offset` is the signed sample distance from the phase reference.
    pub fn set_offset(&mut self, offset: i128) {
        self.phase = exact_phase(self.phase0, self.step, offset);
    }
    /// Current phase in cycles, [0,1): the phase of the next sample to be mixed.
    pub fn phase(&self) -> f64 {
        self.phase
    }
    /// Mixes `n` interleaved complex samples in place.
    pub fn mix(&mut self, buf: &mut [f32], n: usize) {
        // Bypass: step 0 at phase 0 multiplies every sample by exactly 1+0j and the phase never moves. The f64 product
        // gives the input back exactly, so skipping it changes nothing except a NaN/Inf in one component (which the
        // multiply turned into NaN in the other) and the sign of a -0.0 result.
        if self.step == 0.0 && self.phase == 0.0 {
            return;
        }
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

/// A finite f64 as (mantissa, exponent) with value = mantissa * 2^exponent exactly.
fn decompose(x: f64) -> (i128, i32) {
    if x == 0.0 {
        return (0, 0);
    }
    let bits = x.to_bits();
    let sign: i128 = if bits >> 63 == 1 { -1 } else { 1 };
    let e = ((bits >> 52) & 0x7ff) as i32;
    let frac = (bits & ((1u64 << 52) - 1)) as i128;
    if e == 0 {
        (sign * frac, -1074)
    } else {
        (sign * (frac | (1i128 << 52)), e - 1075)
    }
}

/// frac(phase0 + step * offset) in exact integer-rational arithmetic (mod 2^s with s <= 127, two's complement), rounded once
/// to an f64 in [0,1). Same result as the TypeScript `exactPhase`. A step so small that s would exceed 127 (|step| < 2^-74)
/// falls back to f64 arithmetic; no radio stream uses one.
pub fn exact_phase(phase0: f64, step: f64, offset: i128) -> f64 {
    let (m0, e0) = decompose(phase0);
    let (m1, e1) = decompose(step);
    let s = 0.max(-e0).max(-e1);
    if s > 127 {
        let p = phase0 + step * offset as f64;
        return p - p.floor();
    }
    let a = m0.wrapping_shl((e0 + s) as u32);
    let sh = (e1 + s) as u32;
    let b = if sh >= 128 { 0 } else { m1.wrapping_mul(offset).wrapping_shl(sh) };
    let mask: u128 = (1u128 << s) - 1;
    let r = (a.wrapping_add(b) as u128) & mask;
    let v = r as f64 / 2f64.powi(s);
    if v >= 1.0 {
        0.0
    } else {
        v
    }
}
