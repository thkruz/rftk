//! Raw C-ABI exports (no wasm-bindgen glue). Pointers are offsets into the module's linear memory on wasm32.
//! # Safety
//! Every function trusts its pointer and length arguments, as the TypeScript caller owns the memory layout.
#![allow(clippy::missing_safety_doc)]
use crate::conv::{iq_i8_to_f32, iq_u8_to_f32};
use crate::fft::{FftF32, FftF64, HandFftF32, HandFftF64};
use crate::fir::FirStream;
use crate::nco::Nco;
use crate::pipeline::Pipeline;
use crate::spectrum::{PowerSpectrum, Window};
use std::slice::{from_raw_parts as rd, from_raw_parts_mut as wr};

fn boxed<T>(v: T) -> usize {
    Box::into_raw(Box::new(v)) as usize
}
unsafe fn get<'a, T>(h: usize) -> &'a mut T {
    &mut *(h as *mut T)
}

/// 16-byte aligned allocation that is never freed unless `rf_free` is called with the same size.
#[no_mangle]
pub extern "C" fn rf_alloc(bytes: usize) -> *mut u8 {
    let mut v: Vec<u128> = vec![0; bytes.div_ceil(16).max(1)];
    let p = v.as_mut_ptr() as *mut u8;
    std::mem::forget(v);
    p
}
#[no_mangle]
pub unsafe extern "C" fn rf_free(p: *mut u8, bytes: usize) {
    drop(Vec::from_raw_parts(
        p as *mut u128,
        bytes.div_ceil(16).max(1),
        bytes.div_ceil(16).max(1),
    ));
}
#[no_mangle]
pub extern "C" fn rf_noop() {}
#[no_mangle]
pub extern "C" fn rf_args4(a: u32, b: u32, c: f64, d: f64) -> u32 {
    a.wrapping_add(b).wrapping_add((c + d) as u32)
}

#[no_mangle]
pub unsafe extern "C" fn rf_iq_u8(src: *const u8, dst: *mut f32, n: usize) {
    iq_u8_to_f32(rd(src, n), wr(dst, n));
}
#[no_mangle]
pub unsafe extern "C" fn rf_iq_i8(src: *const i8, dst: *mut f32, n: usize) {
    iq_i8_to_f32(rd(src, n), wr(dst, n));
}
#[no_mangle]
pub extern "C" fn rf_nco_new(f: f64) -> usize {
    boxed(Nco::new(f))
}
#[no_mangle]
pub unsafe extern "C" fn rf_nco_mix(h: usize, src: *const f32, n: usize, dst: *mut f32) {
    get::<Nco>(h).mix_recurrence(rd(src, 2 * n), n, wr(dst, 2 * n));
}
#[no_mangle]
pub unsafe extern "C" fn rf_nco_mix_exact(h: usize, src: *const f32, n: usize, dst: *mut f32) {
    get::<Nco>(h).mix_exact(rd(src, 2 * n), n, wr(dst, 2 * n));
}
#[no_mangle]
pub unsafe extern "C" fn rf_nco_reset(h: usize) {
    get::<Nco>(h).reset();
}
#[no_mangle]
pub unsafe extern "C" fn rf_fir_new(
    taps: *const f64,
    ntaps: usize,
    decim: usize,
    acc64: u32,
) -> usize {
    boxed(FirStream::new(rd(taps, ntaps), decim, acc64 != 0))
}
#[no_mangle]
pub unsafe extern "C" fn rf_fir_process(
    h: usize,
    src: *const f32,
    n: usize,
    dst: *mut f32,
    dst_cap_complex: usize,
) -> usize {
    get::<FirStream>(h).process(rd(src, 2 * n), n, wr(dst, 2 * dst_cap_complex))
}
#[no_mangle]
pub unsafe extern "C" fn rf_fir_reset(h: usize) {
    get::<FirStream>(h).reset();
}
#[no_mangle]
pub extern "C" fn rf_fft32_new(n: usize) -> usize {
    boxed(FftF32::new(n))
}
#[no_mangle]
pub unsafe extern "C" fn rf_fft32(h: usize, data: *mut f32, n: usize) {
    get::<FftF32>(h).forward(wr(data, 2 * n));
}
#[no_mangle]
pub extern "C" fn rf_fft64_new(n: usize) -> usize {
    boxed(FftF64::new(n))
}
#[no_mangle]
pub unsafe extern "C" fn rf_fft64(h: usize, data: *mut f64, n: usize) {
    get::<FftF64>(h).forward(wr(data, 2 * n));
}
#[no_mangle]
pub extern "C" fn rf_spec_new(n: usize, window: u32, f64path: u32) -> usize {
    boxed(PowerSpectrum::new(
        n,
        Window::from_code(window),
        f64path != 0,
    ))
}
#[no_mangle]
pub unsafe extern "C" fn rf_spec_acc(h: usize, src: *const f32, n_in: usize) -> usize {
    get::<PowerSpectrum>(h).accumulate(rd(src, 2 * n_in), n_in)
}
#[no_mangle]
pub unsafe extern "C" fn rf_spec_db(h: usize, dst: *mut f64, n: usize) {
    get::<PowerSpectrum>(h).finish_db(wr(dst, n));
}
#[no_mangle]
pub unsafe extern "C" fn rf_spec_lin(h: usize, dst: *mut f64, n: usize) {
    get::<PowerSpectrum>(h).finish_linear(wr(dst, n));
}
#[no_mangle]
pub extern "C" fn rf_pipe_new(
    signed: u32,
    block: usize,
    n_chan: usize,
    decim: usize,
    full: u32,
    acc64: u32,
) -> usize {
    boxed(Pipeline::new(
        signed != 0,
        block,
        n_chan,
        decim,
        full != 0,
        acc64 != 0,
    ))
}
#[no_mangle]
pub unsafe extern "C" fn rf_pipe_process(h: usize, src: *const u8, n_bytes: usize) -> usize {
    get::<Pipeline>(h).process(rd(src, n_bytes))
}
/// Pointer to the last dB spectrum: which = 0 full-bandwidth, 1 + c channel c. Null when absent.
#[no_mangle]
pub unsafe extern "C" fn rf_pipe_db(h: usize, which: usize) -> *const f64 {
    let p = get::<Pipeline>(h);
    if which == 0 {
        p.full_db().map_or(std::ptr::null(), |s| s.as_ptr())
    } else {
        p.chans
            .get(which - 1)
            .map_or(std::ptr::null(), |c| c.db.as_ptr())
    }
}

// Benchmark-only exports: hand-written FFT regardless of backend feature, and counting-allocator readings.
#[no_mangle]
pub extern "C" fn rf_hfft32_new(n: usize) -> usize {
    boxed(HandFftF32::new(n))
}
#[no_mangle]
pub unsafe extern "C" fn rf_hfft32(h: usize, data: *mut f32, n: usize) {
    get::<HandFftF32>(h).forward(wr(data, 2 * n));
}
#[no_mangle]
pub extern "C" fn rf_hfft64_new(n: usize) -> usize {
    boxed(HandFftF64::new(n))
}
#[no_mangle]
pub unsafe extern "C" fn rf_hfft64(h: usize, data: *mut f64, n: usize) {
    get::<HandFftF64>(h).forward(wr(data, 2 * n));
}
#[no_mangle]
pub unsafe extern "C" fn rf_fft_free(h: usize, which: u32) {
    match which {
        0 => drop(Box::from_raw(h as *mut FftF32)),
        1 => drop(Box::from_raw(h as *mut FftF64)),
        2 => drop(Box::from_raw(h as *mut HandFftF32)),
        _ => drop(Box::from_raw(h as *mut HandFftF64)),
    }
}
#[no_mangle]
pub extern "C" fn rf_heap_current() -> usize {
    crate::allocstats::current()
}
#[no_mangle]
pub extern "C" fn rf_heap_peak() -> usize {
    crate::allocstats::peak()
}
#[no_mangle]
pub extern "C" fn rf_heap_reset_peak() {
    crate::allocstats::reset_peak()
}
