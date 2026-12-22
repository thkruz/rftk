//! `rftk-fixtures <fixtures-dir> --out <result.json>`: runs the reference fixtures (manifest.json + data/) on the native kernels
//! and writes the `rftk-dsp-ref-result/1` document that `check.py` reads. Exits non-zero if any fixture could not be measured.
use rftk_dsp::fixtures::emit_results;
use std::path::Path;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let dir = args.get(1).expect("usage: rftk-fixtures <fixtures-dir> --out <result.json>");
    let out = args
        .iter()
        .position(|a| a == "--out")
        .and_then(|i| args.get(i + 1))
        .expect("--out <result.json> required");
    let dir = Path::new(dir);
    let manifest: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(dir.join("manifest.json")).expect("read manifest")).expect("parse manifest");
    let (doc, errors) = emit_results(&manifest, &dir.join("data"));
    for e in &errors {
        eprintln!("emit error {e}");
    }
    std::fs::write(out, serde_json::to_string(&doc).expect("serialise")).expect("write result");
    println!(
        "rftk-fixtures: wrote {out} ({} fixtures, {} errors)",
        doc["results"].as_object().map_or(0, |o| o.len()),
        errors.len()
    );
    if !errors.is_empty() {
        std::process::exit(1);
    }
}
