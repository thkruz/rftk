//! `rftk-conformance <fixture.json> [--out result.json]`: runs the shared fixture, prints failures, writes a result JSON
//! describing what actually ran, exits non-zero on any failure.
use rftk_dsp::conformance::run;
use std::fmt::Write;

fn esc(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let path = args.get(1).expect("usage: rftk-conformance <fixture.json> [--out result.json]");
    let out = args.iter().position(|a| a == "--out").and_then(|i| args.get(i + 1));
    let json = std::fs::read_to_string(path).expect("read fixture");
    if json.contains("\"schema\": \"rftk-dsp-discontinuity/1\"") || json.contains("\"schema\":\"rftk-dsp-discontinuity/1\"") {
        let r = rftk_dsp::discontinuity::run(&json);
        for c in r.checks.iter().filter(|c| !c.pass) {
            eprintln!("FAIL {} :: {}: {}", c.case, c.name, c.detail);
        }
        println!(
            "rftk-dsp native discontinuity: passed {}, failed {}, missing {}, total {}",
            r.passed(),
            r.failed(),
            r.missing(),
            r.expected.len()
        );
        if r.failed() > 0 || r.missing() > 0 {
            std::process::exit(1);
        }
        return;
    }
    let checks = run(&json);
    let failed = checks.iter().filter(|c| !c.pass).count();
    for c in checks.iter().filter(|c| !c.pass) {
        eprintln!("FAIL {} [{}] {}: {}", c.case, c.plan, c.name, c.detail);
    }
    println!(
        "rftk-dsp native: {} checks, {} passed, {} failed",
        checks.len(),
        checks.len() - failed,
        failed
    );
    if let Some(o) = out {
        let mut s = String::new();
        write!(s, "{{\"backend\":\"rust-native\",\"abi\":{},\"fft\":\"rustfft 6.4.1 (provisional)\",\"target\":\"{}\",\"total\":{},\"passed\":{},\"failed\":{},\"checks\":[", rftk_dsp::ABI_VERSION, std::env::consts::ARCH, checks.len(), checks.len() - failed, failed).unwrap();
        for (i, c) in checks.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            write!(
                s,
                "{{\"case\":\"{}\",\"plan\":\"{}\",\"name\":\"{}\",\"pass\":{},\"detail\":\"{}\"}}",
                esc(&c.case),
                esc(&c.plan),
                esc(&c.name),
                c.pass,
                esc(&c.detail)
            )
            .unwrap();
        }
        s.push_str("]}\n");
        std::fs::write(o, s).expect("write result");
    }
    if failed > 0 {
        std::process::exit(1);
    }
}
