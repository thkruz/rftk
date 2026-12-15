//! In-place radix-2 decimation-in-time complex FFT on interleaved data, X[k] = sum x[n] exp(-j 2 pi k n / N).
//! Twiddles are computed in f64. The f32 path has an explicit simd128 butterfly (two complex values per v128) on wasm32;
//! elsewhere it is plain scalar code that LLVM may auto-vectorise (native: build with -C target-cpu=native).

fn bit_reverse_table(n: usize) -> Vec<u32> {
    let bits = n.trailing_zeros();
    (0..n as u32)
        .map(|i| {
            if bits == 0 {
                0
            } else {
                i.reverse_bits() >> (32 - bits)
            }
        })
        .collect()
}

pub struct HandFftF64 {
    n: usize,
    rev: Vec<u32>,
    tw: Vec<f64>,
    off: Vec<usize>,
}
impl HandFftF64 {
    pub fn new(n: usize) -> Self {
        assert!(n >= 4 && n.is_power_of_two());
        let (mut tw, mut off) = (Vec::new(), Vec::new());
        let mut size = 2;
        while size <= n {
            off.push(tw.len());
            for j in 0..size / 2 {
                let a = -2.0 * std::f64::consts::PI * j as f64 / size as f64;
                tw.push(a.cos());
                tw.push(a.sin());
            }
            size <<= 1;
        }
        HandFftF64 {
            n,
            rev: bit_reverse_table(n),
            tw,
            off,
        }
    }
    pub fn forward(&self, d: &mut [f64]) {
        let n = self.n;
        let d = &mut d[..2 * n];
        for i in 0..n {
            let j = self.rev[i] as usize;
            if j > i {
                d.swap(2 * i, 2 * j);
                d.swap(2 * i + 1, 2 * j + 1);
            }
        }
        for i in (0..n).step_by(2) {
            let (ar, ai, br, bi) = (d[2 * i], d[2 * i + 1], d[2 * i + 2], d[2 * i + 3]);
            d[2 * i] = ar + br;
            d[2 * i + 1] = ai + bi;
            d[2 * i + 2] = ar - br;
            d[2 * i + 3] = ai - bi;
        }
        let mut size = 4;
        let mut s = 1;
        while size <= n {
            let half = size / 2;
            let tw = &self.tw[self.off[s]..self.off[s] + 2 * half];
            for blk in d.chunks_exact_mut(2 * size) {
                let (lo, hi) = blk.split_at_mut(size);
                for j in 0..half {
                    let (wr, wi) = (tw[2 * j], tw[2 * j + 1]);
                    let (xr, xi) = (hi[2 * j], hi[2 * j + 1]);
                    let tr = xr * wr - xi * wi;
                    let ti = xr * wi + xi * wr;
                    let (ar, ai) = (lo[2 * j], lo[2 * j + 1]);
                    lo[2 * j] = ar + tr;
                    lo[2 * j + 1] = ai + ti;
                    hi[2 * j] = ar - tr;
                    hi[2 * j + 1] = ai - ti;
                }
            }
            size <<= 1;
            s += 1;
        }
    }
}

pub struct HandFftF32 {
    n: usize,
    rev: Vec<u32>,
    #[cfg_attr(
        all(target_arch = "wasm32", target_feature = "simd128"),
        allow(dead_code)
    )]
    tw: Vec<f32>, // per stage [wr, wi] pairs
    #[cfg_attr(
        not(all(target_arch = "wasm32", target_feature = "simd128")),
        allow(dead_code)
    )]
    tw2: Vec<f32>, // per stage, two complex per 8 floats: [wr0,wr0,wr1,wr1, -wi0,wi0,-wi1,wi1] for the simd butterfly
    #[cfg_attr(
        all(target_arch = "wasm32", target_feature = "simd128"),
        allow(dead_code)
    )]
    off: Vec<usize>,
    #[cfg_attr(
        not(all(target_arch = "wasm32", target_feature = "simd128")),
        allow(dead_code)
    )]
    off2: Vec<usize>,
}
impl HandFftF32 {
    pub fn new(n: usize) -> Self {
        assert!(n >= 4 && n.is_power_of_two());
        let (mut tw, mut tw2, mut off, mut off2) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
        let mut size = 2;
        while size <= n {
            off.push(tw.len());
            off2.push(tw2.len());
            let half = size / 2;
            let w: Vec<(f64, f64)> = (0..half)
                .map(|j| {
                    let a = -2.0 * std::f64::consts::PI * j as f64 / size as f64;
                    (a.cos(), a.sin())
                })
                .collect();
            for &(c, s) in &w {
                tw.push(c as f32);
                tw.push(s as f32);
            }
            if half >= 2 {
                for pair in w.chunks_exact(2) {
                    tw2.extend_from_slice(&[
                        pair[0].0 as f32,
                        pair[0].0 as f32,
                        pair[1].0 as f32,
                        pair[1].0 as f32,
                    ]);
                    tw2.extend_from_slice(&[
                        -pair[0].1 as f32,
                        pair[0].1 as f32,
                        -pair[1].1 as f32,
                        pair[1].1 as f32,
                    ]);
                }
            }
            size <<= 1;
        }
        HandFftF32 {
            n,
            rev: bit_reverse_table(n),
            tw,
            tw2,
            off,
            off2,
        }
    }
    pub fn forward(&self, d: &mut [f32]) {
        let n = self.n;
        let d = &mut d[..2 * n];
        for i in 0..n {
            let j = self.rev[i] as usize;
            if j > i {
                d.swap(2 * i, 2 * j);
                d.swap(2 * i + 1, 2 * j + 1);
            }
        }
        for i in (0..n).step_by(2) {
            let (ar, ai, br, bi) = (d[2 * i], d[2 * i + 1], d[2 * i + 2], d[2 * i + 3]);
            d[2 * i] = ar + br;
            d[2 * i + 1] = ai + bi;
            d[2 * i + 2] = ar - br;
            d[2 * i + 3] = ai - bi;
        }
        let mut size = 4;
        let mut s = 1;
        while size <= n {
            self.stage(d, size, s);
            size <<= 1;
            s += 1;
        }
    }
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    fn stage(&self, d: &mut [f32], size: usize, s: usize) {
        use core::arch::wasm32::*;
        let half = size / 2;
        let tw = &self.tw2[self.off2[s]..self.off2[s] + 4 * half];
        for blk in d.chunks_exact_mut(2 * size) {
            let (lo, hi) = blk.split_at_mut(size);
            for (j, w) in tw.chunks_exact(8).enumerate() {
                // SAFETY: lo and hi have `size` floats, j < half/2, so 4*j+4 <= size; w has 8 floats. simd128 is enabled by cfg.
                unsafe {
                    let wr = v128_load(w.as_ptr() as *const v128);
                    let wi = v128_load(w.as_ptr().add(4) as *const v128);
                    let x = v128_load(hi.as_ptr().add(4 * j) as *const v128);
                    let a = v128_load(lo.as_ptr().add(4 * j) as *const v128);
                    let xs = i32x4_shuffle::<1, 0, 3, 2>(x, x);
                    let t = f32x4_add(f32x4_mul(x, wr), f32x4_mul(xs, wi));
                    v128_store(lo.as_mut_ptr().add(4 * j) as *mut v128, f32x4_add(a, t));
                    v128_store(hi.as_mut_ptr().add(4 * j) as *mut v128, f32x4_sub(a, t));
                }
            }
        }
    }
    #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
    fn stage(&self, d: &mut [f32], size: usize, s: usize) {
        let half = size / 2;
        let tw = &self.tw[self.off[s]..self.off[s] + 2 * half];
        for blk in d.chunks_exact_mut(2 * size) {
            let (lo, hi) = blk.split_at_mut(size);
            for j in 0..half {
                let (wr, wi) = (tw[2 * j], tw[2 * j + 1]);
                let (xr, xi) = (hi[2 * j], hi[2 * j + 1]);
                let tr = xr * wr - xi * wi;
                let ti = xr * wi + xi * wr;
                let (ar, ai) = (lo[2 * j], lo[2 * j + 1]);
                lo[2 * j] = ar + tr;
                lo[2 * j + 1] = ai + ti;
                hi[2 * j] = ar - tr;
                hi[2 * j + 1] = ai - ti;
            }
        }
    }
}

// Backend selection: the hand-written FFT is the default; `--features rustfft` swaps in rustfft 6 (AVX/SSE on x86 chosen at
// run time, wasm simd128 when built with `-C target-feature=+simd128` and the `rustfft-wasm-simd` feature).
#[cfg(not(feature = "rustfft"))]
pub type FftF32 = HandFftF32;
#[cfg(not(feature = "rustfft"))]
pub type FftF64 = HandFftF64;

#[cfg(feature = "rustfft")]
mod rf {
    use rustfft::num_complex::Complex;
    use rustfft::{Fft, FftPlanner};
    use std::sync::{Arc, Mutex};

    macro_rules! wrap {
        ($name:ident, $t:ty) => {
            pub struct $name {
                n: usize,
                plan: Arc<dyn Fft<$t>>,
                scratch: Mutex<Vec<Complex<$t>>>,
            }
            impl $name {
                pub fn new(n: usize) -> Self {
                    assert!(n >= 2);
                    let plan = FftPlanner::<$t>::new().plan_fft_forward(n);
                    let scratch =
                        Mutex::new(vec![Complex::new(0.0, 0.0); plan.get_inplace_scratch_len()]);
                    $name { n, plan, scratch }
                }
                /// In-place forward FFT on interleaved [re, im, ...] data (same contract as the hand-written FFT).
                pub fn forward(&self, d: &mut [$t]) {
                    let d = &mut d[..2 * self.n];
                    // SAFETY: Complex<T> is repr(C) { re, im }, so 2n floats are n complex values with the same alignment as T.
                    let c = unsafe {
                        std::slice::from_raw_parts_mut(d.as_mut_ptr() as *mut Complex<$t>, self.n)
                    };
                    let mut s = self.scratch.lock().unwrap();
                    self.plan.process_with_scratch(c, &mut s);
                }
            }
        };
    }
    wrap!(FftF32, f32);
    wrap!(FftF64, f64);
}
#[cfg(feature = "rustfft")]
pub use rf::{FftF32, FftF64};
