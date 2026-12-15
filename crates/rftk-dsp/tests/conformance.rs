//! Runs the shared fixture (same file and expectations as the TypeScript test).
use rftk_dsp::conformance::run;

#[test]
fn phase1_fixture() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../conformance/dsp/phase1-cases.json");
    let checks = run(&std::fs::read_to_string(path).unwrap());
    assert!(checks.len() > 150, "fixture produced only {} checks", checks.len());
    let failures: Vec<String> = checks
        .iter()
        .filter(|c| !c.pass)
        .map(|c| format!("{} [{}] {}: {}", c.case, c.plan, c.name, c.detail))
        .collect();
    assert!(failures.is_empty(), "{failures:#?}");
}
