//! Contract rejections: bad plans, frames, formats and ABI are refused before any sample is processed.
use rftk_dsp::error::DspError;
use rftk_dsp::format::Format;
use rftk_dsp::pipeline::Pipeline;
use rftk_dsp::plan::Config;
use rftk_dsp::window::Window;
use rftk_dsp::{check_abi, ABI_VERSION};

fn cfg() -> Config {
    Config::new(Format::Cs8, 48000.0, vec![0.25, 0.5, 0.25], 2, 16, Window::Hann, 2)
}
fn code(r: Result<Pipeline, DspError>) -> &'static str {
    r.err().expect("expected error").code()
}

#[test]
fn rejects_invalid_plans() {
    let mut c = cfg();
    c.sample_rate_hz = 0.0;
    assert_eq!(code(Pipeline::new(&c)), "InvalidParameter");
    c.sample_rate_hz = f64::NAN;
    assert_eq!(code(Pipeline::new(&c)), "InvalidParameter");
    c.sample_rate_hz = -1.0;
    assert_eq!(code(Pipeline::new(&c)), "InvalidParameter");
    let mut c = cfg();
    c.sample_rate_hz = 1e12;
    assert_eq!(code(Pipeline::new(&c)), "ResourceLimitExceeded");
    let mut c = cfg();
    c.mix_hz = 24001.0;
    assert_eq!(code(Pipeline::new(&c)), "InvalidParameter");
    let mut c = cfg();
    c.taps = vec![];
    assert_eq!(code(Pipeline::new(&c)), "InvalidParameter");
    c.taps = vec![f64::INFINITY];
    assert_eq!(code(Pipeline::new(&c)), "InvalidParameter");
    let mut c = cfg();
    c.decimation = 0;
    assert_eq!(code(Pipeline::new(&c)), "InvalidParameter");
    let mut c = cfg();
    c.fft_size = 1;
    assert_eq!(code(Pipeline::new(&c)), "InvalidParameter");
    let mut c = cfg();
    c.averages = 0;
    assert_eq!(code(Pipeline::new(&c)), "InvalidParameter");
}

#[test]
fn rejects_oversized_plans() {
    let mut c = cfg();
    c.fft_size = (1 << 20) + 1;
    assert_eq!(code(Pipeline::new(&c)), "ResourceLimitExceeded");
    let mut c = cfg();
    c.limits.max_memory_bytes = 1024;
    assert_eq!(code(Pipeline::new(&c)), "ResourceLimitExceeded");
    let mut c = cfg();
    c.block_samples = (1 << 20) + 1;
    assert_eq!(code(Pipeline::new(&c)), "ResourceLimitExceeded");
    let mut c = cfg();
    c.taps = vec![0.0; (1 << 16) + 1];
    assert_eq!(code(Pipeline::new(&c)), "ResourceLimitExceeded");
}

#[test]
fn rejects_unsupported_format_and_window() {
    assert_eq!(Format::parse("cf64").unwrap_err().code(), "UnsupportedFormat");
    assert_eq!(Format::parse("").unwrap_err().code(), "UnsupportedFormat");
    assert_eq!(Window::parse("kaiser").unwrap_err().code(), "InvalidParameter");
}

#[test]
fn rejects_abi_mismatch() {
    assert!(check_abi(ABI_VERSION).is_ok());
    assert_eq!(check_abi(ABI_VERSION + 1).unwrap_err().code(), "BackendIncompatible");
}

#[test]
fn rejects_malformed_frames_without_changing_state() {
    let mut p = Pipeline::new(&cfg()).unwrap();
    assert_eq!(p.process(&[], 0).unwrap_err().code(), "MalformedFrame");
    assert_eq!(p.process(&[1, 2, 3], 0).unwrap_err().code(), "MalformedFrame");
    assert_eq!(p.process(&[0, 0], u64::MAX).unwrap_err().code(), "MalformedFrame");
    // state untouched: a valid frame at 0 starts segment 0 with no discontinuity
    let info = p.process(&[1, 2, 3, 4], 0).unwrap();
    assert!(!info.discontinuity);
    assert_eq!(info.segment, 0);
}

#[test]
fn gap_resets_state_and_never_spans() {
    // 16-point FFT, 1 average, decimation 2: a frame needs 32 input samples.
    let mut c = cfg();
    c.averages = 1;
    let mut p = Pipeline::new(&c).unwrap();
    let a = vec![64u8; 2 * 20];
    assert!(!p.process(&a, 100).unwrap().discontinuity); // 20 samples: 10 decimated, frame incomplete
    let info = p.process(&a, 200).unwrap(); // gap: expected 120
    assert!(info.discontinuity);
    assert_eq!(info.segment, 1);
    assert!(
        p.take_outputs().is_empty(),
        "half-frames from both sides of the gap must not combine"
    );
    let info = p.process(&a, 220).unwrap(); // contiguous, completes 16 decimated samples of segment 1
    assert!(!info.discontinuity);
    let o = p.take_outputs();
    assert_eq!(o.len(), 1);
    assert_eq!(o[0].segment, 1);
    assert_eq!(o[0].first_sample, 200);
}
