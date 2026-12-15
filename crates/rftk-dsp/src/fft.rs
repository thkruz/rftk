//! Internal FFT abstraction. The implementation is RustFFT 6.4.1, pinned with `=` in Cargo.toml and PROVISIONAL until an
//! idle-machine benchmark confirms the speed margins. Swapping it changes this file only.
use rustfft::num_complex::Complex;
use rustfft::{Fft, FftPlanner};
use std::sync::Arc;

pub type C32 = Complex<f32>;

pub trait FftBackend: Send {
    fn size(&self) -> usize;
    /// In-place forward transform, natural order, unnormalised. `buf.len() == size()`.
    fn forward(&mut self, buf: &mut [C32]);
    fn name(&self) -> &'static str;
    fn version(&self) -> &'static str;
}

pub struct RustFft {
    plan: Arc<dyn Fft<f32>>,
    scratch: Vec<C32>,
}

impl RustFft {
    pub fn new(size: usize) -> RustFft {
        let plan = FftPlanner::<f32>::new().plan_fft_forward(size);
        let scratch = vec![C32::new(0.0, 0.0); plan.get_inplace_scratch_len()];
        RustFft { plan, scratch }
    }
}

impl FftBackend for RustFft {
    fn size(&self) -> usize {
        self.plan.len()
    }
    fn forward(&mut self, buf: &mut [C32]) {
        self.plan.process_with_scratch(buf, &mut self.scratch);
    }
    fn name(&self) -> &'static str {
        "rustfft"
    }
    fn version(&self) -> &'static str {
        "6.4.1"
    }
}
