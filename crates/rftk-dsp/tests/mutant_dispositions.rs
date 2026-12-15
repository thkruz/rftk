//! Regression tests for cargo-mutants survivors in nco.rs and pipeline.rs. Expected values are hand-derived rationals or
//! monotonic relations, not outputs of the code under test.
use rftk_dsp::format::Format;
use rftk_dsp::nco::exact_phase;
use rftk_dsp::pipeline::Pipeline;
use rftk_dsp::plan::Config;
use rftk_dsp::window::Window;

fn cfg() -> Config {
    Config::new(Format::Cs8, 48000.0, vec![0.25, 0.5, 0.25], 2, 16, Window::Hann, 2)
}

#[test]
fn exact_phase_rationals() {
    assert_eq!(exact_phase(0.25, 0.5, 3), 0.75); // 1.75
    assert_eq!(exact_phase(0.25, 0.5, -1), 0.75); // -0.25
    assert_eq!(exact_phase(0.25, -0.5, 1), 0.75); // -0.25
    assert_eq!(exact_phase(-0.25, 0.5, 0), 0.75); // negative phase0
    assert_eq!(exact_phase(0.0, 0.125, 8), 0.0); // exactly one cycle
    assert_eq!(exact_phase(0.5, 0.25, -2), 0.0);
    assert_eq!(exact_phase(0.375, 0.125, 1), 0.5);
    assert_eq!(exact_phase(0.0, -0.125, 3), 0.625); // -0.375
    assert_eq!(exact_phase(0.0, 0.1875, 5), 0.9375); // 0.9375
    assert_eq!(exact_phase(0.0, 0.1875, 6), 0.125); // 1.125
}

#[test]
fn exact_phase_tiny_step_fallback() {
    // |step| < 2^-74 takes the f64 path: 0.25 + 2^-100 * 2^99 = 0.75, and 0.75 + 0.5 = 1.25 wraps to 0.25
    let s = 2f64.powi(-100);
    assert_eq!(exact_phase(0.25, s, 1i128 << 99), 0.75);
    assert_eq!(exact_phase(0.75, s, 1i128 << 99), 0.25);
    assert_eq!(exact_phase(0.25, s, -(1i128 << 99)), 0.75); // -0.25
    assert_eq!(exact_phase(0.125, s, 1i128 << 98), 0.375); // sign of the step term matters off the half-cycle symmetry
}

#[test]
fn memory_estimate_grows_with_each_dimension() {
    let base = Pipeline::memory_estimate(&cfg());
    assert!(base > 0);
    let mut c = cfg();
    c.block_samples *= 2;
    assert!(Pipeline::memory_estimate(&c) > base);
    let mut c = cfg();
    c.fft_size *= 2;
    assert!(Pipeline::memory_estimate(&c) > base);
    let mut c = cfg();
    c.taps = vec![0.1; 33];
    assert!(Pipeline::memory_estimate(&c) > base);
    let mut c = cfg();
    c.decimation = 1;
    assert!(Pipeline::memory_estimate(&c) > base); // fewer decimated samples per block means more here, not fewer
    let p = Pipeline::new(&cfg()).unwrap();
    assert_eq!(p.memory_bytes(), base);
    // block term alone: 8 bytes per input sample at least
    let mut c = cfg();
    c.block_samples = 4096;
    assert!(Pipeline::memory_estimate(&c) >= 8 * 4096 + 8 * (4096 / 2));
}

#[test]
fn fft_backend_is_named_and_segment_counts_resets() {
    let mut p = Pipeline::new(&cfg()).unwrap();
    let (n, v) = p.fft_backend();
    assert!(!n.is_empty() && !v.is_empty());
    let bytes = vec![1u8; 64];
    let a = p.process(&bytes, 0).unwrap();
    assert!(!a.discontinuity);
    assert_eq!(a.segment, 0);
    assert_eq!(p.segment(), 0);
    let b = p.process(&bytes, 1000).unwrap(); // unreported jump
    assert!(b.discontinuity);
    assert_eq!(b.segment, 1);
    assert_eq!(p.segment(), 1);
    let c = p.process(&bytes, 1032).unwrap();
    assert!(!c.discontinuity);
    assert_eq!(p.segment(), 1);
}
