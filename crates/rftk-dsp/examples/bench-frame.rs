//! `cargo run --release --example bench-frame -- <frame_samples> <frames>`: pure-Rust time per frame for the phase 1 chain,
//! the baseline the Node addon overhead is measured against. Prints one JSON line.
use rftk_dsp::format::Format;
use rftk_dsp::pipeline::Pipeline;
use rftk_dsp::plan::Config;
use rftk_dsp::window::Window;
use std::time::Instant;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let n: usize = a.get(1).and_then(|s| s.parse().ok()).unwrap_or(16384);
    let frames: usize = a.get(2).and_then(|s| s.parse().ok()).unwrap_or(200);
    let taps = vec![1.0 / 63.0; 63];
    let mut cfg = Config::new(Format::Cu8, 2.4e6, taps, 8, 4096, Window::Hann, 4);
    cfg.mix_hz = 100_000.0;
    let mut p = Pipeline::new(&cfg).expect("plan");
    let mut bytes = vec![0u8; n * 2];
    let mut x: u32 = 12345;
    for b in bytes.iter_mut() {
        x = x.wrapping_mul(1664525).wrapping_add(1013904223);
        *b = (x >> 24) as u8;
    }
    let warm = frames.min(20);
    let mut s = 0u64;
    for _ in 0..warm {
        p.process(&bytes, s).unwrap();
        s += n as u64;
        p.take_outputs();
    }
    let mut times = Vec::with_capacity(frames);
    for _ in 0..frames {
        let t = Instant::now();
        p.process(&bytes, s).unwrap();
        times.push(t.elapsed().as_secs_f64() * 1e6);
        s += n as u64;
        p.take_outputs();
    }
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let med = times[times.len() / 2];
    println!(
        "{{\"frameSamples\":{n},\"frames\":{frames},\"medianUs\":{med:.2},\"p90Us\":{:.2},\"msps\":{:.2}}}",
        times[times.len() * 9 / 10],
        n as f64 / med
    );
}
