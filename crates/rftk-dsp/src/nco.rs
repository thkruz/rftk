//! Phase-continuous NCO mixer: y[n] = x[n] * exp(+j 2 pi f n), f in cycles per sample (freqHz / fs), signed.
//! To bring a signal at +F Hz down to DC, mix with -F.
//! Samples are taken in groups of 256 counted from the last reset, not from the start of a block. Sine and cosine are
//! evaluated once per group, at its first sample; the other samples multiply that value by a fixed table of exp(j 2 pi f k).
//! Nothing is carried from sample to sample inside a group, so the error does not grow along it, and the operations for a
//! given sample are the same for every chunking, so output is bit-identical across chunk plans. The group phase is an f64
//! in cycles wrapped to [0,1), advanced by 256 f per group (an exact product): the accumulated error is bounded by
//! n / 256 * 2^-53 cycles.
use std::f64::consts::PI;

/// Samples per sine and cosine evaluation.
const GROUP: usize = 256;

pub struct Nco {
    step: f64,
    phase0: f64,
    /// Phase of the first sample of the current group.
    base: f64,
    /// exp(j 2 pi base) as [cos, sin].
    base_rot: [f64; 2],
    /// Samples of the current group already mixed, below `GROUP`.
    pos: usize,
    /// exp(j 2 pi step k) as [cos, sin] for k in 0..GROUP.
    table: Box<[[f64; 2]; GROUP]>,
}

fn wrap(p: f64) -> f64 {
    p - p.floor()
}

fn rotation(cycles: f64) -> [f64; 2] {
    let (s, c) = (2.0 * PI * cycles).sin_cos();
    [c, s]
}

impl Nco {
    pub fn new(cycles_per_sample: f64, phase0_cycles: f64) -> Nco {
        let p0 = wrap(phase0_cycles);
        let mut table = Box::new([[0.0; 2]; GROUP]);
        for (k, t) in table.iter_mut().enumerate() {
            *t = rotation(wrap(cycles_per_sample * k as f64));
        }
        Nco {
            step: cycles_per_sample,
            phase0: p0,
            base: p0,
            base_rot: rotation(p0),
            pos: 0,
            table,
        }
    }
    fn start_group(&mut self, phase: f64) {
        self.base = phase;
        self.base_rot = rotation(phase);
        self.pos = 0;
    }
    pub fn reset(&mut self) {
        self.start_group(self.phase0);
    }
    /// Index-anchored phase: sets the phase to frac(phase0 + step * offset) with no rounding until the final conversion to
    /// an f64 in [0,1) (see `exact_phase`). `offset` is the signed sample distance from the phase reference.
    pub fn set_offset(&mut self, offset: i128) {
        self.start_group(exact_phase(self.phase0, self.step, offset));
    }
    /// Current phase in cycles, [0,1): the phase of the next sample to be mixed.
    pub fn phase(&self) -> f64 {
        wrap(self.base + self.step * self.pos as f64)
    }
    /// Mixes `n` interleaved complex samples in place.
    pub fn mix(&mut self, buf: &mut [f32], n: usize) {
        // Bypass: step 0 at phase 0 multiplies every sample by exactly 1+0j and the phase never moves. The f64 product
        // gives the input back exactly, so skipping it changes nothing except a NaN/Inf in one component (which the
        // multiply turned into NaN in the other) and the sign of a -0.0 result.
        if self.step == 0.0 && self.base == 0.0 {
            return;
        }
        let mut rest = &mut buf[..2 * n];
        while !rest.is_empty() {
            let take = (rest.len() / 2).min(GROUP - self.pos);
            let (now, later) = rest.split_at_mut(2 * take);
            let [bc, bs] = self.base_rot;
            for (x, t) in now.as_chunks_mut::<2>().0.iter_mut().zip(&self.table[self.pos..self.pos + take]) {
                let c = bc * t[0] - bs * t[1];
                let s = bs * t[0] + bc * t[1];
                let (xr, xi) = (x[0] as f64, x[1] as f64);
                *x = [(xr * c - xi * s) as f32, (xr * s + xi * c) as f32];
            }
            self.pos += take;
            if self.pos == GROUP {
                self.start_group(wrap(self.base + self.step * GROUP as f64));
            }
            rest = later;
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
