//! The discontinuity matrix (conformance/dsp/discontinuity-cases.json, 14 scenarios at base 0 and 2^60+5) plus the
//! hand-derived rows, same check names as `packages/iq-sources/test/discontinuity.test.ts`.
use rftk_dsp::discontinuity::{run, Report};

#[test]
fn discontinuity_matrix() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../conformance/dsp/discontinuity-cases.json");
    let r = run(&std::fs::read_to_string(path).unwrap());
    let failures: Vec<String> = r
        .checks
        .iter()
        .filter(|c| !c.pass)
        .map(|c| format!("{}: {}", Report::id(c), c.detail))
        .collect();
    assert!(failures.is_empty(), "{failures:#?}");
    assert_eq!(r.missing(), 0);
    assert_eq!(r.expected.len(), 123);
    assert_eq!(r.passed(), 123);
}

#[test]
fn exact_phase_matches_the_typescript_vectors() {
    use rftk_dsp::nco::exact_phase;
    assert_eq!(exact_phase(0.0, 0.25, (1i128 << 60) + 1), 0.25);
    assert_eq!(exact_phase(0.125, 0.0625, 3), 0.3125);
    assert_eq!(exact_phase(0.125, 0.0625, -2), 0.0);
    assert_eq!(exact_phase(0.25, 0.0625, -(1i128 << 70) - 4), 0.0);
}

#[test]
fn process_keeps_working_and_end_is_final() {
    use rftk_dsp::{events::StreamEvent, format::Format, pipeline::Pipeline, plan::Config, window::Window};
    let mut p = Pipeline::new(&Config::new(Format::Cf32, 48000.0, vec![1.0], 1, 8, Window::Rect, 1)).unwrap();
    assert!(!p.process(&[0u8; 8 * 8], 0).unwrap().discontinuity);
    assert!(p.process(&[0u8; 8 * 8], 100).unwrap().discontinuity);
    p.push(&[], 164, &[StreamEvent::End]).unwrap();
    assert_eq!(p.process(&[0u8; 8], 164).unwrap_err().code(), "SourceFailed");
}
