//! The native fixture runner against the manifest's Python-generated expectations (default tolerances). Metrics the kernels do not
//! cover are absent from the result on purpose; every metric that is present must be within its tolerance.
use rftk_dsp::fixtures::emit_results;
use serde_json::Value;
use std::path::Path;

fn flat(v: &Value, out: &mut Vec<f64>) {
    match v {
        Value::Array(a) => a.iter().for_each(|e| flat(e, out)),
        other => out.push(other.as_f64().expect("number")),
    }
}

#[test]
fn native_fixture_results_match_manifest_expectations() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../research/dsp-engine/reference/fixtures");
    let manifest: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("manifest.json")).unwrap()).unwrap();
    let (doc, errors) = emit_results(&manifest, &dir.join("data"));
    assert!(errors.is_empty(), "{errors:?}");
    let results = doc["results"].as_object().unwrap();
    let (mut checked, mut missing, mut bad) = (0, 0, Vec::new());
    for (name, fx) in manifest["fixtures"].as_object().unwrap() {
        for (fmt, ex) in fx["expect"].as_object().unwrap() {
            let id = format!("{name}.{fmt}");
            for (metric, e) in ex.as_object().unwrap() {
                if e["tol"].is_null() {
                    continue;
                }
                let Some(got) = results[&id].get(metric) else {
                    missing += 1;
                    continue;
                };
                let (mut ev, mut gv, mut tv) = (vec![], vec![], vec![]);
                flat(&e["value"], &mut ev);
                flat(got, &mut gv);
                flat(&e["tol"], &mut tv);
                if tv.len() == 1 {
                    tv = vec![tv[0]; ev.len()];
                }
                checked += 1;
                let ok = ev.len() == gv.len() && ev.iter().zip(&gv).zip(&tv).all(|((e, g), t)| g.is_finite() && (g - e).abs() <= *t);
                if !ok {
                    bad.push(format!("{id} {metric}"));
                }
            }
        }
    }
    assert!(bad.is_empty(), "outside default tolerance: {bad:?}");
    assert_eq!(
        (checked, missing),
        (105, 0),
        "all 105 toleranced metrics present and within tolerance"
    );
}
