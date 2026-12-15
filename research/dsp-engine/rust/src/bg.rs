//! wasm-bindgen layer, compiled only with the `bindgen` feature. Exists to measure glue cost against `exports`.
use crate::{conv, fft, pipeline};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn bg_noop() {}
#[wasm_bindgen]
pub fn bg_args4(a: u32, b: u32, c: f64, d: f64) -> u32 {
    a.wrapping_add(b).wrapping_add((c + d) as u32)
}
/// Typed-slice signature: wasm-bindgen copies `src` in and `dst` in and out on every call.
#[wasm_bindgen]
pub fn bg_iq_u8_slices(src: &[u8], dst: &mut [f32]) {
    conv::iq_u8_to_f32(src, dst);
}
/// Pointer signature: no copies, only the glue call.
#[wasm_bindgen]
pub fn bg_iq_u8_ptr(src: usize, dst: usize, n: usize) {
    // SAFETY: caller passes offsets into this module's memory.
    unsafe {
        conv::iq_u8_to_f32(
            std::slice::from_raw_parts(src as *const u8, n),
            std::slice::from_raw_parts_mut(dst as *mut f32, n),
        )
    }
}
#[wasm_bindgen]
pub struct BgFft(fft::FftF32, usize);
#[wasm_bindgen]
impl BgFft {
    #[wasm_bindgen(constructor)]
    pub fn new(n: usize) -> BgFft {
        BgFft(fft::FftF32::new(n), n)
    }
    pub fn forward_slice(&self, d: &mut [f32]) {
        self.0.forward(d);
    }
    pub fn forward_ptr(&self, p: usize) {
        // SAFETY: caller passes an offset into this module's memory with 2n floats.
        self.0
            .forward(unsafe { std::slice::from_raw_parts_mut(p as *mut f32, 2 * self.1) });
    }
}
#[wasm_bindgen]
pub struct BgPipeline(pipeline::Pipeline);
#[wasm_bindgen]
impl BgPipeline {
    #[wasm_bindgen(constructor)]
    pub fn new(signed: bool, block: usize, n_chan: usize, decim: usize, full: bool) -> BgPipeline {
        BgPipeline(pipeline::Pipeline::new(
            signed, block, n_chan, decim, full, false,
        ))
    }
    pub fn process_ptr(&mut self, p: usize, n_bytes: usize) -> usize {
        // SAFETY: caller passes an offset into this module's memory.
        self.0
            .process(unsafe { std::slice::from_raw_parts(p as *const u8, n_bytes) })
    }
}
