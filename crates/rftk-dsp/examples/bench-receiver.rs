//! `cargo run --release --example bench-receiver -- [frames]`: time per frame of the narrow channel of a receiver: cf32 in,
//! offset mixer, 161-tap low-pass, 500 kHz out with decimated capture and a 4096-point spectrum. One JSON line per input rate.
use rftk_dsp::format::Format;
use rftk_dsp::pipeline::Pipeline;
use rftk_dsp::plan::Config;
use rftk_dsp::window::Window;
use std::time::Instant;

fn main() {
    let frames: usize = std::env::args()
        .nth(1)
        .map_or(100, |s| s.parse().expect("frames must be a whole number"));
    assert!(frames > 0, "frames must be above zero");
    let n = 131_072usize;
    let mut x: u32 = 12345;
    let bytes: Vec<u8> = (0..2 * n)
        .flat_map(|_| {
            x = x.wrapping_mul(1664525).wrapping_add(1013904223);
            ((x >> 16) as f32 / 32768.0 - 1.0).to_le_bytes()
        })
        .collect();
    for (rate, decimation) in [(2.0e6, 4), (1.0e6, 2)] {
        let mut cfg = Config::new(Format::Cf32, rate, vec![1.0 / 161.0; 161], decimation, 4096, Window::Hann, 4);
        cfg.mix_hz = -350_000.0;
        cfg.capture_decimated = true;
        let mut p = Pipeline::new(&cfg).expect("plan");
        let mut taken = Vec::new();
        let (mut start, mut floats) = (0u64, 0usize);
        let mut times = Vec::with_capacity(frames);
        for i in 0..frames + 10 {
            let t = Instant::now();
            p.process(&bytes, start).unwrap();
            floats += p.take_captured(&mut taken);
            p.take_outputs();
            if i >= 10 {
                times.push(t.elapsed().as_secs_f64() * 1e3);
            }
            start += n as u64;
        }
        assert_eq!(floats, 2 * (start as usize).div_ceil(decimation), "decimated output count");
        times.sort_by(f64::total_cmp);
        println!(
            "{{\"rateHz\":{rate},\"frameSamples\":{n},\"frames\":{frames},\"medianMs\":{:.3},\"p90Ms\":{:.3}}}",
            times[frames / 2],
            times[frames * 9 / 10]
        );
    }
}
