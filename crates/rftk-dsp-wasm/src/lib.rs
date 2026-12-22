//! WASM facade over `rftk-dsp`. The JavaScript side never sees a pointer into Rust state:
//! - pipelines are slab handles (index + generation), never addresses;
//! - byte buffers are allocated here (`rfw_alloc`), registered, 16-byte aligned and capped; every (offset, length) a call
//!   receives is validated against the registry before a slice is made, so an out-of-range or foreign offset is an error code
//!   and never undefined behaviour;
//! - every export returns a status code (>= 0 ok, < 0 error) and the last error text is readable with `rfw_last_error`.
//!
//! Offsets are byte offsets into this module's linear memory; the TypeScript loader (`@rftk/dsp-wasm`) keeps them private.
use rftk_dsp::convert::convert;
use rftk_dsp::format::Format;
use rftk_dsp::pipeline::Pipeline;
use rftk_dsp::plan::Config;
use rftk_dsp::window::Window;
use rftk_dsp::wire;
use std::cell::RefCell;
use std::collections::VecDeque;

/// Total bytes the registry may hold, and the largest single buffer.
const MAX_TOTAL: usize = 256 << 20;
const MAX_ONE: usize = 128 << 20;
const MAX_HANDLES: usize = 64;

const E_PARAM: i32 = -1;
const E_RANGE: i32 = -2;
const E_ALLOC: i32 = -3;
const E_HANDLE: i32 = -4;
const E_FORMAT: i32 = -5;
const E_RESOURCE: i32 = -6;
const E_MALFORMED: i32 = -7;
const E_ABI: i32 = -8;
const E_RECONFIG: i32 = -9;
const E_SOURCE: i32 = -10;

struct Buf {
    data: Vec<u128>,
    bytes: usize,
}
impl Buf {
    fn base(&self) -> usize {
        self.data.as_ptr() as usize
    }
}

struct Slot {
    gen: u32,
    pipe: Option<Pipeline>,
    out: VecDeque<rftk_dsp::spectrum::SpectrumFrame>,
}

#[derive(Default)]
struct State {
    bufs: Vec<Buf>,
    total: usize,
    slots: Vec<Slot>,
    err: String,
}

thread_local! { static ST: RefCell<State> = RefCell::new(State::default()); }

fn fail(st: &mut State, code: i32, msg: impl Into<String>) -> i32 {
    st.err = msg.into();
    code
}

/// Finds the registered buffer containing [off, off+len) with `align` alignment and returns a raw (ptr, len).
fn region(st: &State, off: u32, len: usize, align: usize) -> Option<*mut u8> {
    let off = off as usize;
    if !off.is_multiple_of(align) {
        return None;
    }
    let end = off.checked_add(len)?;
    st.bufs
        .iter()
        .find(|b| off >= b.base() && end <= b.base() + b.bytes)
        .map(|_| off as *mut u8)
}

fn code_of(e: &rftk_dsp::error::DspError) -> i32 {
    use rftk_dsp::error::DspError::*;
    match e {
        InvalidParameter(_) => E_PARAM,
        UnsupportedFormat(_) => E_FORMAT,
        ResourceLimitExceeded(_) => E_RESOURCE,
        MalformedFrame(_) => E_MALFORMED,
        AbiMismatch { .. } => E_ABI,
        ReconfigurationRequired(_) => E_RECONFIG,
        SourceFailed(_) => E_SOURCE,
    }
}

fn fmt_of(n: u32) -> Option<Format> {
    Some(match n {
        0 => Format::Cf32,
        1 => Format::Cs16,
        2 => Format::Cs8,
        3 => Format::Cu8,
        _ => return None,
    })
}
fn win_of(n: u32) -> Option<Window> {
    Some(match n {
        0 => Window::Rect,
        1 => Window::Hann,
        2 => Window::BlackmanHarris4,
        _ => return None,
    })
}

/// Handles are `(gen << 8) | index`, with gen >= 1, so 0 and stale handles are rejected.
fn slot(st: &mut State, h: u32) -> Option<&mut Slot> {
    let (idx, gen) = ((h & 0xff) as usize, h >> 8);
    st.slots
        .get_mut(idx)
        .filter(|s| s.gen == gen && s.pipe.is_some())
}

#[no_mangle]
pub extern "C" fn rfw_abi() -> u32 {
    rftk_dsp::ABI_VERSION
}

/// Bit 0: compiled with simd128. Bit 1: panic=abort build (a trap poisons the instance). Bit 8..: reserved.
#[no_mangle]
pub extern "C" fn rfw_capabilities() -> u32 {
    (cfg!(target_feature = "simd128") as u32) | 2
}

/// Hard limits the loader reads before use: [max_total, max_one, max_handles].
#[no_mangle]
pub extern "C" fn rfw_limit(which: u32) -> u32 {
    match which {
        0 => MAX_TOTAL as u32,
        1 => MAX_ONE as u32,
        2 => MAX_HANDLES as u32,
        _ => 0,
    }
}

#[no_mangle]
pub extern "C" fn rfw_check_abi(host_abi: u32) -> i32 {
    match rftk_dsp::check_abi(host_abi) {
        Ok(()) => 0,
        Err(e) => ST.with(|s| fail(&mut s.borrow_mut(), E_ABI, e.to_string())),
    }
}

/// Allocates a zeroed, 16-byte aligned buffer and registers it. Returns the offset, or 0 with `rfw_last_error` set.
#[no_mangle]
pub extern "C" fn rfw_alloc(bytes: u32) -> u32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let n = bytes as usize;
        if n == 0 || n > MAX_ONE || st.total + n > MAX_TOTAL {
            let used = st.total;
            fail(&mut st, E_ALLOC, format!("allocation of {n} bytes refused (one <= {MAX_ONE}, total <= {MAX_TOTAL}, in use {used})"));
            return 0;
        }
        let mut data: Vec<u128> = Vec::new();
        if data.try_reserve_exact(n.div_ceil(16)).is_err() {
            fail(&mut st, E_ALLOC, "out of memory");
            return 0;
        }
        data.resize(n.div_ceil(16), 0);
        let p = data.as_ptr() as usize;
        st.total += n;
        st.bufs.push(Buf { data, bytes: n });
        p as u32
    })
}

#[no_mangle]
pub extern "C" fn rfw_free(off: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        match st.bufs.iter().position(|b| b.base() == off as usize) {
            Some(i) => {
                let b = st.bufs.swap_remove(i);
                st.total -= b.bytes;
                0
            }
            None => fail(&mut st, E_RANGE, "free of an unregistered offset"),
        }
    })
}

/// Copies the last error text (UTF-8, truncated) into `dst`; returns the byte count written.
#[no_mangle]
pub extern "C" fn rfw_last_error(dst: u32, cap: u32) -> i32 {
    ST.with(|s| {
        let st = s.borrow();
        let n = st.err.len().min(cap as usize);
        match region(&st, dst, cap as usize, 1) {
            Some(p) => {
                unsafe { std::ptr::copy_nonoverlapping(st.err.as_ptr(), p, n) };
                n as i32
            }
            None => E_RANGE,
        }
    })
}

/// Build information text: "rftk-dsp-wasm <ver> simd=<0|1> fft=rustfft 6.4.1 abi=<n>".
#[no_mangle]
pub extern "C" fn rfw_build_info(dst: u32, cap: u32) -> i32 {
    let text = format!(
        "rftk-dsp-wasm {} simd={} fft=rustfft 6.4.1 abi={}",
        env!("CARGO_PKG_VERSION"),
        cfg!(target_feature = "simd128") as u8,
        rftk_dsp::ABI_VERSION
    );
    ST.with(|s| {
        let st = s.borrow();
        let n = text.len().min(cap as usize);
        match region(&st, dst, cap as usize, 1) {
            Some(p) => {
                unsafe { std::ptr::copy_nonoverlapping(text.as_ptr(), p, n) };
                n as i32
            }
            None => E_RANGE,
        }
    })
}

/// cfg (f64 x 11): format(0 cf32,1 cs16,2 cs8,3 cu8), sampleRateHz, mixHz, mixPhaseCycles, decimation, highPrecisionFir,
/// fftSize, window(0 rect,1 hann,2 bh4), averages, blockSamples, captureDecimated. taps: f64 x ntaps.
/// Returns a handle (> 0) or a negative error code.
#[no_mangle]
pub extern "C" fn rfw_pipeline_new(cfg_off: u32, taps_off: u32, ntaps: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let (Some(cp), Some(tp)) = (
            region(&st, cfg_off, 11 * 8, 8),
            region(&st, taps_off, ntaps as usize * 8, 8),
        ) else {
            return fail(
                &mut st,
                E_RANGE,
                "config or taps outside registered buffers",
            );
        };
        let c: Vec<f64> = unsafe { std::slice::from_raw_parts(cp as *const f64, 11) }.to_vec();
        let taps: Vec<f64> =
            unsafe { std::slice::from_raw_parts(tp as *const f64, ntaps as usize) }.to_vec();
        let whole = |v: f64, max: f64| v.is_finite() && v >= 0.0 && v.fract() == 0.0 && v <= max;
        if !(whole(c[0], 3.0)
            && whole(c[4], 65536.0)
            && whole(c[5], 1.0)
            && whole(c[6], 1048576.0)
            && whole(c[7], 2.0)
            && whole(c[8], 4294967295.0)
            && whole(c[9], 1048576.0)
            && whole(c[10], 1.0))
        {
            return fail(
                &mut st,
                E_PARAM,
                "configuration field is not a small non-negative integer",
            );
        }
        let (Some(format), Some(window)) = (fmt_of(c[0] as u32), win_of(c[7] as u32)) else {
            return fail(&mut st, E_FORMAT, "unknown format or window code");
        };
        let mut cfg = Config::new(
            format,
            c[1],
            taps,
            c[4] as usize,
            c[6] as usize,
            window,
            c[8] as u32,
        );
        cfg.mix_hz = c[2];
        cfg.mix_phase_cycles = c[3];
        cfg.high_precision_fir = c[5] != 0.0;
        cfg.block_samples = c[9] as usize;
        cfg.capture_decimated = c[10] != 0.0;
        // The registry already caps buffers; also cap what a pipeline may plan so it cannot exhaust the 4 GiB address space.
        cfg.limits.max_memory_bytes = 128 << 20;
        let pipe = match Pipeline::new(&cfg) {
            Ok(p) => p,
            Err(e) => return fail(&mut st, code_of(&e), e.to_string()),
        };
        let live = st.slots.iter().filter(|s| s.pipe.is_some()).count();
        if live >= MAX_HANDLES {
            return fail(&mut st, E_RESOURCE, "too many live pipelines");
        }
        let idx = match st.slots.iter().position(|s| s.pipe.is_none()) {
            Some(i) => i,
            None => {
                st.slots.push(Slot {
                    gen: 0,
                    pipe: None,
                    out: VecDeque::new(),
                });
                st.slots.len() - 1
            }
        };
        let sl = &mut st.slots[idx];
        sl.gen = sl.gen.wrapping_add(1).max(1) & 0x00ff_ffff;
        sl.pipe = Some(pipe);
        sl.out.clear();
        ((sl.gen << 8) | idx as u32) as i32
    })
}

#[no_mangle]
pub extern "C" fn rfw_pipeline_free(h: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        match slot(&mut st, h) {
            Some(sl) => {
                sl.pipe = None;
                sl.out.clear();
                0
            }
            None => fail(&mut st, E_HANDLE, "stale or invalid pipeline handle"),
        }
    })
}

/// Processes one wire frame. `start` is the stream index of its first sample. Returns the number of spectrum frames now queued.
#[no_mangle]
pub extern "C" fn rfw_process(h: u32, src_off: u32, src_len: u32, start: u64) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let Some(p) = region(&st, src_off, src_len as usize, 1) else {
            return fail(&mut st, E_RANGE, "input outside registered buffers");
        };
        let Some(sl) = slot(&mut st, h) else {
            return fail(&mut st, E_HANDLE, "stale or invalid pipeline handle");
        };
        let bytes = unsafe { std::slice::from_raw_parts(p as *const u8, src_len as usize) };
        let pipe = sl.pipe.as_mut().unwrap();
        match pipe.process(bytes, start) {
            Ok(_) => {
                sl.out.extend(pipe.take_outputs());
                sl.out.len() as i32
            }
            Err(e) => fail(&mut st, code_of(&e), e.to_string()),
        }
    })
}

/// Like `rfw_process`, with the stream events that happened immediately before the frame: `ev_len` bytes of 32-byte event
/// records (see `rftk_dsp::wire`). A frame of `src_len` 0 with one End event closes the stream. Returns queued spectrum frames.
#[no_mangle]
pub extern "C" fn rfw_push(
    h: u32,
    src_off: u32,
    src_len: u32,
    start: u64,
    ev_off: u32,
    ev_len: u32,
) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let (Some(p), Some(ep)) = (
            region(&st, src_off, src_len as usize, 1),
            region(&st, ev_off, ev_len as usize, 8),
        ) else {
            return fail(
                &mut st,
                E_RANGE,
                "input or events outside registered buffers",
            );
        };
        let events = match wire::decode_events(unsafe {
            std::slice::from_raw_parts(ep as *const u8, ev_len as usize)
        }) {
            Ok(e) => e,
            Err(e) => return fail(&mut st, code_of(&e), e.to_string()),
        };
        let Some(sl) = slot(&mut st, h) else {
            return fail(&mut st, E_HANDLE, "stale or invalid pipeline handle");
        };
        let bytes = unsafe { std::slice::from_raw_parts(p as *const u8, src_len as usize) };
        let pipe = sl.pipe.as_mut().unwrap();
        match pipe.push(bytes, start, &events) {
            Ok(_) => {
                sl.out.extend(pipe.take_outputs());
                sl.out.len() as i32
            }
            Err(e) => fail(&mut st, code_of(&e), e.to_string()),
        }
    })
}

fn write_words(
    st: &mut State,
    h: u32,
    dst: u32,
    words: impl FnOnce(&rftk_dsp::pipeline::Pipeline) -> Option<Vec<u64>>,
    n: usize,
) -> i32 {
    let Some(p) = region(st, dst, n * 8, 8) else {
        return fail(st, E_RANGE, "output outside registered buffers");
    };
    let Some(sl) = slot(st, h) else {
        return fail(st, E_HANDLE, "stale or invalid pipeline handle");
    };
    match words(sl.pipe.as_ref().unwrap()) {
        Some(w) => {
            debug_assert_eq!(w.len(), n);
            unsafe { std::ptr::copy_nonoverlapping(w.as_ptr(), p as *mut u64, n) };
            1
        }
        None => 0,
    }
}

/// Sets the RF centre of the stream before the first frame (`has` 0 = unknown). Segment 0 and later spectra carry it.
#[no_mangle]
pub extern "C" fn rfw_set_center(h: u32, has: u32, hz: f64) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        match slot(&mut st, h) {
            Some(sl) => {
                sl.pipe
                    .as_mut()
                    .unwrap()
                    .set_center_frequency_hz(if has == 1 { Some(hz) } else { None });
                0
            }
            None => fail(&mut st, E_HANDLE, "stale or invalid pipeline handle"),
        }
    })
}

/// Sets the wire format (0 cf32, 1 cs16, 2 cs8, 3 cu8) of the frames that follow; pipeline state is kept. Call between frames.
#[no_mangle]
pub extern "C" fn rfw_set_format(h: u32, format: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let Some(f) = fmt_of(format) else {
            return fail(&mut st, E_FORMAT, "unknown format code");
        };
        match slot(&mut st, h) {
            Some(sl) => {
                sl.pipe.as_mut().unwrap().set_format(f);
                0
            }
            None => fail(&mut st, E_HANDLE, "stale or invalid pipeline handle"),
        }
    })
}

/// Number of segment records so far.
#[no_mangle]
pub extern "C" fn rfw_segment_count(h: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        match slot(&mut st, h) {
            Some(sl) => sl.pipe.as_ref().unwrap().segments().len() as i32,
            None => fail(&mut st, E_HANDLE, "stale or invalid pipeline handle"),
        }
    })
}

/// Writes segment record `idx` (`wire::SEGMENT_WORDS` u64 words) to `dst`; returns 1, or 0 when `idx` is out of range.
#[no_mangle]
pub extern "C" fn rfw_segment_get(h: u32, idx: u32, dst: u32) -> i32 {
    ST.with(|s| {
        write_words(
            &mut s.borrow_mut(),
            h,
            dst,
            |p| {
                p.segments()
                    .get(idx as usize)
                    .map(|r| wire::encode_segment(r).to_vec())
            },
            wire::SEGMENT_WORDS,
        )
    })
}

/// Writes the counters (`wire::COUNTER_WORDS` u64 words) to `dst`.
#[no_mangle]
pub extern "C" fn rfw_counters(h: u32, dst: u32) -> i32 {
    ST.with(|s| {
        write_words(
            &mut s.borrow_mut(),
            h,
            dst,
            |p| Some(wire::encode_counters(&p.counters()).to_vec()),
            wire::COUNTER_WORDS,
        )
    })
}

/// Writes the end report (`wire::END_WORDS` u64 words, first word 0 when no end event was seen) to `dst`.
#[no_mangle]
pub extern "C" fn rfw_end_report(h: u32, dst: u32) -> i32 {
    ST.with(|s| {
        write_words(
            &mut s.borrow_mut(),
            h,
            dst,
            |p| Some(wire::encode_end(p.end_report()).to_vec()),
            wire::END_WORDS,
        )
    })
}

/// Queued spectrum frames.
#[no_mangle]
pub extern "C" fn rfw_out_count(h: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        match slot(&mut st, h) {
            Some(sl) => sl.out.len() as i32,
            None => fail(&mut st, E_HANDLE, "stale or invalid pipeline handle"),
        }
    })
}

/// Pops the oldest spectrum frame: dBFS floats into `dst` (capacity `cap` floats), and meta (u64 x 8: segment, firstSample,
/// lastSample, framesAveraged, bins, warmup, hasCentre, centreBits). Returns the bin count. A too-small `dst` is an error and the frame stays queued.
#[no_mangle]
pub extern "C" fn rfw_out_pop(h: u32, dst_off: u32, cap: u32, meta_off: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let (Some(dp), Some(mp)) = (
            region(&st, dst_off, cap as usize * 4, 4),
            region(&st, meta_off, wire::SPECTRUM_META_WORDS * 8, 8),
        ) else {
            return fail(&mut st, E_RANGE, "output outside registered buffers");
        };
        let Some(sl) = slot(&mut st, h) else {
            return fail(&mut st, E_HANDLE, "stale or invalid pipeline handle");
        };
        let Some(f) = sl.out.front() else {
            return 0;
        };
        if f.dbfs.len() > cap as usize {
            return fail(&mut st, E_RANGE, "spectrum output buffer too small");
        }
        let f = sl.out.pop_front().unwrap();
        unsafe {
            std::ptr::copy_nonoverlapping(f.dbfs.as_ptr(), dp as *mut f32, f.dbfs.len());
            let m = mp as *mut u64;
            m.write(f.segment);
            m.add(1).write(f.first_sample);
            m.add(2).write(f.last_sample);
            m.add(3).write(f.frames_averaged as u64);
            m.add(4).write(f.dbfs.len() as u64);
            m.add(5).write(f.warmup as u64);
            m.add(6).write(f.center_frequency_hz.is_some() as u64);
            m.add(7)
                .write(f.center_frequency_hz.unwrap_or(0.0).to_bits());
        }
        f.dbfs.len() as i32
    })
}

/// Number of captured decimated floats (2 per complex sample).
#[no_mangle]
pub extern "C" fn rfw_captured_len(h: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        match slot(&mut st, h) {
            Some(sl) => sl
                .pipe
                .as_ref()
                .unwrap()
                .captured()
                .len()
                .min(i32::MAX as usize) as i32,
            None => fail(&mut st, E_HANDLE, "stale or invalid pipeline handle"),
        }
    })
}

/// Copies the captured decimated floats into `dst` (capacity `cap` floats); returns the count copied.
#[no_mangle]
pub extern "C" fn rfw_captured_copy(h: u32, dst_off: u32, cap: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let Some(dp) = region(&st, dst_off, cap as usize * 4, 4) else {
            return fail(
                &mut st,
                E_RANGE,
                "capture destination outside registered buffers",
            );
        };
        let Some(sl) = slot(&mut st, h) else {
            return fail(&mut st, E_HANDLE, "stale or invalid pipeline handle");
        };
        let c = sl.pipe.as_ref().unwrap().captured();
        if c.len() > cap as usize {
            return fail(&mut st, E_RANGE, "capture destination too small");
        }
        unsafe { std::ptr::copy_nonoverlapping(c.as_ptr(), dp as *mut f32, c.len()) };
        c.len() as i32
    })
}

/// Copies the captured decimated floats into `dst` (capacity `cap` floats) and empties the capture; returns the count
/// copied. For streaming use: each call returns only what arrived since the previous one. On error nothing is removed.
#[no_mangle]
pub extern "C" fn rfw_captured_take(h: u32, dst_off: u32, cap: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let Some(dp) = region(&st, dst_off, cap as usize * 4, 4) else {
            return fail(
                &mut st,
                E_RANGE,
                "capture destination outside registered buffers",
            );
        };
        let Some(sl) = slot(&mut st, h) else {
            return fail(&mut st, E_HANDLE, "stale or invalid pipeline handle");
        };
        let pipe = sl.pipe.as_mut().unwrap();
        if pipe.captured().len() > cap as usize {
            return fail(&mut st, E_RANGE, "capture destination too small");
        }
        let mut v = Vec::new();
        let n = pipe.take_captured(&mut v);
        unsafe { std::ptr::copy_nonoverlapping(v.as_ptr(), dp as *mut f32, n) };
        n as i32
    })
}

#[no_mangle]
pub extern "C" fn rfw_nco_phase(h: u32) -> f64 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        match slot(&mut st, h) {
            Some(sl) => sl.pipe.as_ref().unwrap().nco_phase(),
            None => f64::NAN,
        }
    })
}

/// Standalone conversion for the format-table checks. `n` = byte length of src; dst holds `n / component_bytes` floats.
#[no_mangle]
pub extern "C" fn rfw_convert(format: u32, src_off: u32, n: u32, dst_off: u32, cap: u32) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let Some(f) = fmt_of(format) else {
            return fail(&mut st, E_FORMAT, "unknown format code");
        };
        let floats = n as usize / f.component_bytes();
        if !(n as usize).is_multiple_of(f.component_bytes()) || floats > cap as usize {
            return fail(
                &mut st,
                E_RANGE,
                "conversion length is not whole components or output is too small",
            );
        }
        let (Some(sp), Some(dp)) = (
            region(&st, src_off, n as usize, 1),
            region(&st, dst_off, floats * 4, 4),
        ) else {
            return fail(
                &mut st,
                E_RANGE,
                "conversion buffers outside registered memory",
            );
        };
        let (s0, d0) = (sp as usize, dp as usize);
        if s0 < d0 + floats * 4 && d0 < s0 + n as usize {
            return fail(&mut st, E_RANGE, "conversion buffers overlap");
        }
        let src = unsafe { std::slice::from_raw_parts(sp as *const u8, n as usize) };
        let dst = unsafe { std::slice::from_raw_parts_mut(dp as *mut f32, floats) };
        convert(f, src, dst);
        floats as i32
    })
}

/// Tone frequency estimate (joint-ml). `src` holds `n` complex f32 samples (2n floats); `dst` receives `3 * count + 2` f64 values
/// (see `ToneEstimate::pack`). Returns the number of f64 values written, or a negative status code.
#[no_mangle]
pub extern "C" fn rfw_estimate_tones(
    src_off: u32,
    n: u32,
    count: u32,
    dst_off: u32,
    cap: u32,
) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let need = 3 * count as usize + 2;
        if need > cap as usize {
            return fail(&mut st, E_RANGE, "estimator output buffer is too small");
        }
        let (Some(sp), Some(dp)) = (
            region(&st, src_off, n as usize * 8, 4),
            region(&st, dst_off, need * 8, 8),
        ) else {
            return fail(
                &mut st,
                E_RANGE,
                "estimator buffers outside registered memory",
            );
        };
        let (s0, d0) = (sp as usize, dp as usize);
        if s0 < d0 + need * 8 && d0 < s0 + n as usize * 8 {
            return fail(&mut st, E_RANGE, "estimator buffers overlap");
        }
        let src = unsafe { std::slice::from_raw_parts(sp as *const f32, n as usize * 2) };
        match rftk_dsp::estimator::estimate_tones(src, count as usize) {
            Ok(est) => {
                let packed = est.pack();
                let dst = unsafe { std::slice::from_raw_parts_mut(dp as *mut f64, need) };
                dst.copy_from_slice(&packed);
                need as i32
            }
            Err(e) => {
                let c = code_of(&e);
                fail(&mut st, c, e.to_string())
            }
        }
    })
}

/// Signal measurement (see `rftk_dsp::measure::measure`). `src` holds `n` complex f32 samples, `par` holds `npar` f64 parameters
/// and `dst` has room for `cap` f64 results. Returns the number of f64 values written, or a negative status code.
#[no_mangle]
pub extern "C" fn rfw_measure(
    kind: u32,
    src_off: u32,
    n: u32,
    par_off: u32,
    npar: u32,
    dst_off: u32,
    cap: u32,
) -> i32 {
    ST.with(|s| {
        let mut st = s.borrow_mut();
        let (Some(sp), Some(pp), Some(dp)) = (
            region(&st, src_off, n as usize * 8, 4),
            region(&st, par_off, npar as usize * 8, 8),
            region(&st, dst_off, cap as usize * 8, 8),
        ) else {
            return fail(
                &mut st,
                E_RANGE,
                "measure buffers outside registered memory",
            );
        };
        let (s0, p0, d0) = (sp as usize, pp as usize, dp as usize);
        let (sl, pl, dl) = (n as usize * 8, npar as usize * 8, cap as usize * 8);
        let overlap = |a: usize, al: usize, b: usize, bl: usize| a < b + bl && b < a + al;
        if overlap(s0, sl, d0, dl) || overlap(p0, pl, d0, dl) || overlap(s0, sl, p0, pl) {
            return fail(&mut st, E_RANGE, "measure buffers overlap");
        }
        let src = unsafe { std::slice::from_raw_parts(sp as *const f32, n as usize * 2) };
        let par = unsafe { std::slice::from_raw_parts(pp as *const f64, npar as usize) };
        match rftk_dsp::measure::measure(kind, src, par) {
            Ok(v) => {
                if v.len() > cap as usize {
                    return fail(&mut st, E_RANGE, "measure output buffer is too small");
                }
                let dst = unsafe { std::slice::from_raw_parts_mut(dp as *mut f64, v.len()) };
                dst.copy_from_slice(&v);
                v.len() as i32
            }
            Err(e) => {
                let c = code_of(&e);
                fail(&mut st, c, e.to_string())
            }
        }
    })
}
