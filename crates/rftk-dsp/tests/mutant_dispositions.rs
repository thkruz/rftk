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

#[test]
fn memory_estimate_exact_values() {
    // Hand sum: 8*b (input scratch) + 8*(b/d + 1) (decimated) + FIR (12 per tap + 8 * (taps - 1 + b)) + spectrum (20 + 16 per bin).
    let mut c = Config::new(Format::Cs8, 48000.0, vec![0.1; 5], 3, 16, Window::Hann, 1);
    c.block_samples = 100;
    // 800 + 8*(33+1) + (60 + 8*104) + (16*20 + 256 - 16*16 + 16*16) -> 800 + 272 + 892 + 576
    assert_eq!(Pipeline::memory_estimate(&c), 800 + 272 + 892 + 576);
    let mut c = Config::new(Format::Cs8, 48000.0, vec![0.1; 3], 4, 8, Window::Hann, 1);
    c.block_samples = 64;
    // 512 + 8*(16+1) + (36 + 8*66) + (8*20 + 128)
    assert_eq!(Pipeline::memory_estimate(&c), 512 + 136 + 564 + 288);
}

#[test]
fn fft_backend_names_the_engine() {
    let p = Pipeline::new(&cfg()).unwrap();
    assert_eq!(p.fft_backend().0, "rustfft");
    assert!(!p.fft_backend().1.is_empty());
    assert_ne!(p.fft_backend().1, "xyzzy");
}

#[test]
fn exact_phase_at_the_127_bit_boundary_is_rounded_once() {
    // step = (2^52 + 1) * 2^-127 puts the lowest set bit exactly at 2^-127 (s = 127, the last width the exact path takes).
    // offset = 2^74 + 1 gives step * offset = 0.5 + 2^-53 + 2^-75 + 2^-127 exactly.
    // phase0 = 2^-54 - 2^-75. Exact sum = 0.5 + 2^-53 + 2^-54 + 2^-127, just above the midpoint between 0.5 + 2^-53 and
    // 0.5 + 2^-52 (spacing 2^-53 in [0.5,1)), so one rounding gives 0.5 + 2^-52. An f64 product rounded first gives 0.5 + 2^-53.
    let step = ((1u64 << 52) + 1) as f64 * 2f64.powi(-127);
    let phase0 = 2f64.powi(-54) - 2f64.powi(-75);
    let offset = (1i128 << 74) + 1;
    assert_eq!(exact_phase(phase0, step, offset), 0.5 + 2f64.powi(-52));
}

fn unit(averages: u32) -> Pipeline {
    Pipeline::new(&Config::new(Format::Cs8, 1000.0, vec![1.0], 1, 8, Window::Rect, averages)).unwrap()
}

#[test]
fn end_discards_an_open_average_with_no_partial_window() {
    use rftk_dsp::events::StreamEvent;
    // 8 samples make one FFT frame; averages = 2 keeps it pending with an empty window: open, 1 frame, 0 window samples.
    let mut p = unit(2);
    p.process(&[1u8; 16], 0).unwrap();
    p.push(&[], 8, &[StreamEvent::End]).unwrap();
    let r = p.end_report().unwrap();
    assert_eq!(
        (r.discarded_fft_frames, r.discarded_window_samples, r.discarded_input_samples),
        (1, 0, 8)
    );
}

#[test]
fn highest_ranked_cause_wins_in_either_order() {
    use rftk_dsp::events::{SegmentReason, StreamEvent};
    for events in [
        vec![StreamEvent::GainChange, StreamEvent::Retune { center_frequency_hz: None }],
        vec![StreamEvent::Retune { center_frequency_hz: None }, StreamEvent::GainChange],
    ] {
        let mut p = unit(1);
        p.process(&[1u8; 16], 0).unwrap();
        p.push(&[1u8; 16], 8, &events).unwrap();
        assert_eq!(p.segments()[1].reason, SegmentReason::Retune);
    }
}

#[test]
fn frame_longer_than_a_block_is_split_without_loss() {
    // 250 samples in blocks of 100: spectra of 8 decimated samples each, 31 whole spectra.
    let mut c = Config::new(Format::Cs8, 1000.0, vec![1.0], 1, 8, Window::Rect, 1);
    c.block_samples = 100;
    let mut p = Pipeline::new(&c).unwrap();
    p.process(&vec![1u8; 500], 0).unwrap();
    let out = p.take_outputs();
    assert_eq!(out.len(), 31);
    assert_eq!(out[30].first_sample, 240);
}

#[test]
fn spectrum_starting_at_first_valid_output_is_not_warmup_and_indexes_continue() {
    let mut p = unit(1);
    p.process(&[1u8; 16], 0).unwrap();
    p.process(&[1u8; 16], 8).unwrap();
    let out = p.take_outputs();
    assert_eq!(out.len(), 2);
    assert!(!out[0].warmup);
    assert_eq!((out[0].first_sample, out[1].first_sample), (0, 8));
    assert_eq!(p.segments()[0].first_valid_spectrum_sample, Some(0));
}

// Equivalent mutants (cargo-mutants, recorded not killed):
// - nco.rs decompose 59:15 `*` -> `+` or `/`, 59:23 delete `-`: the subnormal branch. A subnormal step gives a shift
//   above 127 in exact_phase, which takes the f64 fallback, so the decomposition result is never observed.
// - nco.rs decompose 61:23 `|` -> `^`: the fraction is below 2^52, so bit 52 is clear and `|` equals `^`.
// - pipeline.rs 212:46 `>` -> `>=` in the cause ranking: equal ranks name the same reason (Start is never requested),
//   so replacing the cause by an equal-ranked one changes nothing.
