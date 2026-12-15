//! Native benchmark binary. Subcommands (all print one JSON object to stdout):
//!   kernels  <stream.rfxf> [--rates 2.4,8,20]            per-kernel throughput and latency
//!   stream   <stream.rfxf> --scenario S --rate R --queue Q --seconds T [--block B] [--acc64]   paced producer/consumer run
//!   accuracy <acc-inputs.rfxf> <out.rfxf>                spectra for every frame of every case, f32 and f64 paths
//!   drift    <outdir>                                    NCO and FIR long-run drift checkpoints (RFXF outputs)
use rftk_dsp::conv::{iq_i8_to_f32, iq_u8_to_f32};
use rftk_dsp::design_lowpass;
use rftk_dsp::fft::{FftF32, FftF64, HandFftF32, HandFftF64};
use rftk_dsp::fir::FirStream;
use rftk_dsp::fixture::{self, Dtype};
use rftk_dsp::nco::{Nco, NcoF32Phase};
use rftk_dsp::pipeline::Pipeline;
use rftk_dsp::spectrum::{PowerSpectrum, Window};
use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

fn arg(a: &[String], k: &str, d: &str) -> String {
    a.iter()
        .position(|x| x == &format!("--{k}"))
        .map_or(d.to_string(), |i| a[i + 1].clone())
}
fn pct(s: &[f64], p: f64) -> f64 {
    s[((p * s.len() as f64) as usize).min(s.len() - 1)]
}
fn lat_json(v: &mut [f64]) -> String {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let mean = v.iter().sum::<f64>() / v.len() as f64;
    format!(
        "{{\"p50\":{:.4},\"p90\":{:.4},\"p99\":{:.4},\"p999\":{:.4},\"max\":{:.4},\"mean\":{:.4}}}",
        pct(v, 0.5),
        pct(v, 0.9),
        pct(v, 0.99),
        pct(v, 0.999),
        v[v.len() - 1],
        mean
    )
}
pub fn block_for(rate: f64) -> usize {
    if rate <= 2.4 {
        131072
    } else if rate <= 8.0 {
        524288
    } else {
        1048576
    }
}
pub fn decim_for(rate: f64) -> usize {
    if rate <= 2.4 {
        8
    } else if rate <= 8.0 {
        32
    } else {
        64
    }
}
/// (signed, full, channels)
fn scenario(name: &str) -> (bool, bool, usize) {
    match name {
        "chain_u8" => (false, false, 1),
        "chain_i8" => (true, false, 1),
        "full" => (false, true, 0),
        "wf_chan" => (false, true, 1),
        "ch4" => (false, false, 4),
        "ch8" => (false, false, 8),
        _ => panic!("unknown scenario {name}"),
    }
}
fn load_stream(path: &str, signed: bool, block: usize) -> Vec<u8> {
    let fx = fixture::read(path).unwrap();
    let e = &fx[if signed { "stream_i8" } else { "stream_u8" }];
    e.bytes[..2 * block].to_vec()
}

fn time_loop(mut f: impl FnMut(), per_call: usize) -> String {
    for _ in 0..3 {
        f();
    }
    let mut lat = Vec::new();
    let t0 = Instant::now();
    while (t0.elapsed().as_secs_f64() < 1.5 || lat.len() < 20) && lat.len() < 100000 {
        let a = Instant::now();
        f();
        lat.push(a.elapsed().as_secs_f64() * 1000.0);
    }
    let total: f64 = lat.iter().sum();
    let thr = lat.len() as f64 * per_call as f64 / (total / 1000.0) / 1e6;
    format!(
        "{{\"calls\":{},\"throughputMsps\":{:.3},\"latencyMs\":{}}}",
        lat.len(),
        thr,
        lat_json(&mut lat)
    )
}

fn kernels(a: &[String]) {
    let rates: Vec<f64> = arg(a, "rates", "2.4,8,20")
        .split(',')
        .map(|s| s.parse().unwrap())
        .collect();
    let fx = fixture::read(&a[0]).unwrap();
    let u8s = &fx["stream_u8"].bytes;
    let i8s = &fx["stream_i8"].bytes;
    let sig = fx["stream_f32"].f32();
    let mut out = Vec::new();
    for &r in &rates {
        let n = block_for(r);
        let mut f32out = vec![0.0f32; 2 * n];
        let mut fl = |name: &str, js: String| out.push(format!("\"{name}\":{{\"{r}\":{js}}}"));
        fl(
            "iq_u8",
            time_loop(|| iq_u8_to_f32(&u8s[..2 * n], &mut f32out), n),
        );
        {
            let s = unsafe { std::slice::from_raw_parts(i8s.as_ptr() as *const i8, 2 * n) };
            fl("iq_i8", time_loop(|| iq_i8_to_f32(s, &mut f32out), n));
        }
        let mut nco = Nco::new(0.0731);
        fl(
            "nco_recurrence",
            time_loop(|| nco.mix_recurrence(&sig, n, &mut f32out), n),
        );
        let mut nco = Nco::new(0.0731);
        fl(
            "nco_exact",
            time_loop(|| nco.mix_exact(&sig, n, &mut f32out), n),
        );
        for acc64 in [true, false] {
            let sfx = if acc64 { "" } else { "_f32acc" };
            let mut f = FirStream::new(&design_lowpass(63, 0.2), 1, acc64);
            fl(
                &format!("fir63{sfx}"),
                time_loop(
                    || {
                        f.process(&sig, n, &mut f32out);
                    },
                    n,
                ),
            );
            let mut f = FirStream::new(&design_lowpass(128, 0.5 / 8.0), 8, acc64);
            fl(
                &format!("decim_m8{sfx}"),
                time_loop(
                    || {
                        f.process(&sig, n, &mut f32out);
                    },
                    n,
                ),
            );
        }
        let fft = FftF32::new(4096);
        let mut w = vec![0.0f32; 8192];
        fl(
            "fft4096_f32",
            time_loop(
                || {
                    for b in (0..n).step_by(4096).take_while(|b| b + 4096 <= n) {
                        w.copy_from_slice(&sig[2 * b..2 * b + 8192]);
                        fft.forward(&mut w);
                    }
                },
                n,
            ),
        );
        let fft = FftF64::new(4096);
        let mut w = vec![0.0f64; 8192];
        fl(
            "fft4096_f64",
            time_loop(
                || {
                    for b in (0..n).step_by(4096).take_while(|b| b + 4096 <= n) {
                        for i in 0..8192 {
                            w[i] = sig[2 * b + i] as f64;
                        }
                        fft.forward(&mut w);
                    }
                },
                n,
            ),
        );
        for f64p in [false, true] {
            let mut ps = PowerSpectrum::new(4096, Window::Hann, f64p);
            let mut db = vec![0.0f64; 4096];
            fl(
                if f64p {
                    "spectrum4096_f64"
                } else {
                    "spectrum4096"
                },
                time_loop(
                    || {
                        ps.accumulate(&sig, n);
                        ps.finish_db(&mut db);
                    },
                    n,
                ),
            );
        }
    }
    // merge per-kernel rate maps
    let mut merged: std::collections::BTreeMap<String, Vec<String>> = Default::default();
    for s in out {
        let (k, v) = s.split_once(":{").unwrap();
        merged
            .entry(k.to_string())
            .or_default()
            .push(v.trim_end_matches('}').to_string());
    }
    let body: Vec<String> = merged
        .iter()
        .map(|(k, v)| format!("{k}:{{{}}}", v.join(",")))
        .collect();
    println!("{{\"impl\":\"native\",\"kernels\":{{{}}}}}", body.join(","));
}

/// free slots, ready slots with their arrival time, producer finished
type RingState = (Vec<usize>, VecDeque<(usize, Instant)>, bool);

struct Ring {
    slots: Vec<Mutex<Vec<u8>>>,
    st: Mutex<RingState>,
    cv: Condvar,
}
fn stream(a: &[String]) {
    let (signed, full, nch) = scenario(&arg(a, "scenario", "chain_u8"));
    let rate: f64 = arg(a, "rate", "20").parse().unwrap();
    let q: usize = arg(a, "queue", "4").parse().unwrap();
    let secs: f64 = arg(a, "seconds", "10").parse().unwrap();
    let block: usize = arg(a, "block", &block_for(rate).to_string())
        .parse()
        .unwrap();
    let acc64 = a.iter().any(|x| x == "--acc64");
    let data = load_stream(&a[0], signed, block);
    let period = block as f64 / (rate * 1e6); // seconds
    let ring = Arc::new(Ring {
        slots: (0..q).map(|_| Mutex::new(vec![0u8; 2 * block])).collect(),
        st: Mutex::new(((0..q).collect(), VecDeque::new(), false)),
        cv: Condvar::new(),
    });
    let epoch = Instant::now();
    let pr = ring.clone();
    let producer = std::thread::spawn(move || {
        let (mut arrived, mut dropped) = (0u64, 0u64);
        let mut k = 0u64;
        loop {
            let deadline = Duration::from_secs_f64((k + 1) as f64 * period);
            if deadline.as_secs_f64() > secs + period {
                break;
            }
            loop {
                let rem = deadline.saturating_sub(epoch.elapsed());
                if rem.is_zero() {
                    break;
                }
                if rem > Duration::from_millis(20) {
                    std::thread::sleep(rem - Duration::from_millis(18));
                } else {
                    std::hint::spin_loop();
                }
            }
            let now = Instant::now();
            arrived += 1;
            let slot = pr.st.lock().unwrap().0.pop();
            match slot {
                Some(i) => {
                    pr.slots[i].lock().unwrap().copy_from_slice(&data);
                    pr.st.lock().unwrap().1.push_back((i, now));
                    pr.cv.notify_one();
                }
                None => dropped += 1,
            }
            k += 1;
        }
        pr.st.lock().unwrap().2 = true;
        pr.cv.notify_one();
        (arrived, dropped)
    });
    let mut pipe = Pipeline::new(signed, block, nch, decim_for(rate), full, acc64);
    let (mut proc, mut e2e) = (Vec::new(), Vec::new());
    let mut maxq = 0;
    let mut windows: Vec<String> = Vec::new();
    let (mut wsum, mut wn, mut wmax, mut wstart) = (0.0f64, 0u32, 0.0f64, 0.0f64);
    let t_start = Instant::now();
    loop {
        let (idx, arr) = {
            let mut g = ring.st.lock().unwrap();
            loop {
                maxq = maxq.max(g.1.len() + usize::from(!g.1.is_empty()));
                if let Some(x) = g.1.pop_front() {
                    break x;
                }
                if g.2 {
                    drop(g);
                    return finish(
                        producer, proc, e2e, maxq, windows, signed, full, nch, rate, block, q,
                        period, t_start,
                    );
                }
                g = ring.cv.wait(g).unwrap();
            }
        };
        let s = Instant::now();
        pipe.process(&ring.slots[idx].lock().unwrap());
        let e = Instant::now();
        ring.st.lock().unwrap().0.push(idx);
        let pm = (e - s).as_secs_f64() * 1000.0;
        proc.push(pm);
        e2e.push((e - arr).as_secs_f64() * 1000.0);
        wsum += pm;
        wn += 1;
        wmax = wmax.max(pm);
        let t = (e - t_start).as_secs_f64();
        if t - wstart >= 30.0 {
            windows.push(format!(
                "{{\"t\":{:.0},\"blocks\":{},\"meanProcMs\":{:.4},\"maxProcMs\":{:.4}}}",
                t,
                wn,
                wsum / wn as f64,
                wmax
            ));
            wstart = t;
            wsum = 0.0;
            wn = 0;
            wmax = 0.0;
        }
    }
}
#[allow(clippy::too_many_arguments)]
fn finish(
    p: std::thread::JoinHandle<(u64, u64)>,
    mut proc: Vec<f64>,
    mut e2e: Vec<f64>,
    maxq: usize,
    windows: Vec<String>,
    signed: bool,
    full: bool,
    nch: usize,
    rate: f64,
    block: usize,
    q: usize,
    period: f64,
    t0: Instant,
) {
    let (arrived, dropped) = p.join().unwrap();
    let wall = t0.elapsed().as_secs_f64();
    let n = proc.len();
    let mean = proc.iter().sum::<f64>() / n as f64;
    println!(
        "{{\"impl\":\"native\",\"signed\":{signed},\"fullSpectrum\":{full},\"channels\":{nch},\"rateMsps\":{rate},\"block\":{block},\"queue\":{q},\"seconds\":{wall:.2},\"blocksArrived\":{arrived},\"blocksProcessed\":{n},\"blocksDropped\":{dropped},\"samplesLost\":{},\"blockPeriodMs\":{:.4},\"rtf\":{:.5},\"procMs\":{},\"endToEndMs\":{},\"maxQueueDepth\":{maxq},\"windows\":[{}]}}",
        dropped * block as u64,
        period * 1000.0,
        mean / (period * 1000.0),
        lat_json(&mut proc),
        lat_json(&mut e2e),
        windows.join(",")
    );
}

fn accuracy(a: &[String]) {
    let fx = fixture::read(&a[0]).unwrap();
    let mut outs: Vec<(String, Vec<f64>)> = Vec::new();
    for (name, e) in &fx {
        if let Some(case) = name.strip_prefix("in_") {
            let meta = fx[&format!("meta_{case}")].f64();
            let (n, win) = (meta[0] as usize, Window::from_code(meta[1] as u32));
            let x = e.f32();
            for f64p in [false, true] {
                let mut ps = PowerSpectrum::new(n, win, f64p);
                let mut all = Vec::new();
                let mut dst = vec![0.0f64; n];
                for fr in x.chunks_exact(2 * n) {
                    ps.accumulate(fr, n);
                    ps.finish_linear(&mut dst);
                    all.extend_from_slice(&dst);
                }
                outs.push((format!("{case}__{}", if f64p { "f64" } else { "f32" }), all));
            }
        }
    }
    let bytes: Vec<Vec<u8>> = outs
        .iter()
        .map(|(_, v)| v.iter().flat_map(|x| x.to_le_bytes()).collect())
        .collect();
    let entries: Vec<(&str, Dtype, &[u8], usize)> = outs
        .iter()
        .zip(&bytes)
        .map(|((n, v), b)| (n.as_str(), Dtype::F64, b.as_slice(), v.len()))
        .collect();
    fixture::write(&a[1], &entries).unwrap();
    println!("{{\"impl\":\"native\",\"cases\":{}}}", outs.len());
}

fn drift(a: &[String]) {
    let dir = &a[0];
    let t = Instant::now();
    // NCO: constant input, 1e6-sample blocks, checkpoints at 1, 10, 60, 600 s of a 20 MS/s stream
    let blk = 1_000_000usize;
    let src: Vec<f32> = (0..2 * blk)
        .map(|i| if i % 2 == 0 { 1.0 } else { 0.0 })
        .collect();
    let mut dst = vec![0.0f32; 2 * blk];
    let mut res: Vec<(String, Vec<u8>, usize, Dtype)> = Vec::new();
    for (mode, name) in [(false, "recurrence"), (true, "exact")] {
        let mut nco = Nco::new(0.0731);
        let mut done = 0u64;
        for secs in [1u64, 10, 60, 600] {
            if mode && secs > 60 {
                continue; // exact sin/cos per sample is too slow for the 10-minute point
            }
            let target = secs * 20_000_000 / blk as u64;
            while done < target {
                if mode {
                    nco.mix_exact(&src, blk, &mut dst)
                } else {
                    nco.mix_recurrence(&src, blk, &mut dst)
                }
                done += 1;
            }
            let tail = &dst[2 * (blk - 256)..];
            res.push((
                format!("nco_{name}_{secs}s"),
                tail.iter().flat_map(|x| x.to_le_bytes()).collect(),
                512,
                Dtype::F32,
            ));
        }
    }
    // NCO with an f32 phase accumulator (what not to do): final phase after each checkpoint
    let mut bad = NcoF32Phase::new(0.0731f32);
    let mut done = 0u64;
    let mut ph: Vec<f64> = Vec::new();
    for secs in [1u64, 10, 60, 600] {
        let target = secs * 20_000_000;
        bad.run((target - done) as usize);
        done = target;
        ph.push(bad.phase as f64);
    }
    res.push((
        "nco_f32phase_final_phase".into(),
        ph.iter().flat_map(|x| x.to_le_bytes()).collect(),
        4,
        Dtype::F64,
    ));
    // FIR: periodic input of 262144 complex samples, decimate by 8 with 128 taps; checkpoints at 1, 10, 60, 600 s of 2.4 and 20 MS/s
    let inp = fixture::read(&a[1]).unwrap();
    let sig = inp["dec_in"].f32();
    let taps = inp["dec_taps"].f64();
    let p = 262144usize;
    for (rate, tag) in [(2.4e6, "2.4"), (20e6, "20")] {
        for acc64 in [true, false] {
            let mut fir = FirStream::new(&taps, 8, acc64);
            let mut out = vec![0.0f32; 2 * p / 8 + 8];
            let mut done = 0u64;
            for secs in [1u64, 10, 60, 600] {
                let target = (rate * secs as f64 / p as f64).round() as u64;
                let mut no = 0;
                while done < target {
                    no = fir.process(&sig, p, &mut out);
                    done += 1;
                }
                let o = &out[2 * (no - 64)..2 * no];
                res.push((
                    format!(
                        "fir_{tag}_{}_{secs}s",
                        if acc64 { "acc64" } else { "acc32" }
                    ),
                    o.iter().flat_map(|x| x.to_le_bytes()).collect(),
                    128,
                    Dtype::F32,
                ));
                res.push((
                    format!(
                        "fir_{tag}_{}_{secs}s_blocks",
                        if acc64 { "acc64" } else { "acc32" }
                    ),
                    (done as f64).to_le_bytes().to_vec(),
                    1,
                    Dtype::F64,
                ));
            }
        }
    }
    let entries: Vec<(&str, Dtype, &[u8], usize)> = res
        .iter()
        .map(|(n, b, c, d)| (n.as_str(), *d, b.as_slice(), *c))
        .collect();
    fixture::write(&format!("{dir}/drift-native.rfxf"), &entries).unwrap();
    println!(
        "{{\"impl\":\"native\",\"driftSeconds\":{:.1}}}",
        t.elapsed().as_secs_f64()
    );
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let rest = &a[2..];
    match a.get(1).map(String::as_str) {
        Some("kernels") => kernels(rest),
        Some("stream") => stream(rest),
        Some("accuracy") => accuracy(rest),
        Some("drift") => drift(rest),
        Some("fft") => fft_bands(rest),
        _ => eprintln!("usage: bench-native kernels|stream|accuracy|drift ..."),
    }
}

// ---- FFT backend comparison: hand-written radix-2 versus the build's FftF32/FftF64 (rustfft when built with --features rustfft) ----
fn lcg(state: &mut u64) -> f64 {
    *state = state
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
    ((*state >> 11) as f64 / (1u64 << 53) as f64) * 2.0 - 1.0
}
/// Naive f64 DFT at the given bins; twiddle index (k*j mod n) so the angle error does not grow with n.
fn naive_bins(x: &[f64], n: usize, bins: &[usize]) -> Vec<(f64, f64)> {
    bins.iter()
        .map(|&k| {
            let (mut re, mut im) = (0.0f64, 0.0f64);
            for j in 0..n {
                let a = -2.0 * std::f64::consts::PI * (((k * j) % n) as f64) / n as f64;
                let (s, c) = a.sin_cos();
                re += x[2 * j] * c - x[2 * j + 1] * s;
                im += x[2 * j] * s + x[2 * j + 1] * c;
            }
            (re, im)
        })
        .collect()
}
fn err_stats(y: &[f64], refv: &[(f64, f64)], bins: &[usize]) -> String {
    let (mut num, mut den, mut maxd, mut peak) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for (r, &k) in refv.iter().zip(bins) {
        let (dr, di) = (y[2 * k] - r.0, y[2 * k + 1] - r.1);
        num += dr * dr + di * di;
        den += r.0 * r.0 + r.1 * r.1;
        maxd = maxd.max((dr * dr + di * di).sqrt());
        peak = peak.max((r.0 * r.0 + r.1 * r.1).sqrt());
    }
    format!(
        "{{\"rel2\":{:e},\"maxAbsOverPeak\":{:e},\"dbcMax\":{:.2}}}",
        (num / den).sqrt(),
        maxd / peak,
        20.0 * (maxd / peak).log10()
    )
}
/// Peak working set of this process in bytes (Windows only; 0 elsewhere).
#[cfg(windows)]
fn peak_rss() -> u64 {
    #[repr(C)]
    struct Pmc {
        cb: u32,
        page_fault_count: u32,
        peak_working_set: usize,
        working_set: usize,
        rest: [usize; 6],
    }
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn K32GetProcessMemoryInfo(h: isize, p: *mut Pmc, cb: u32) -> i32;
    }
    unsafe {
        let mut m: Pmc = std::mem::zeroed();
        m.cb = std::mem::size_of::<Pmc>() as u32;
        if K32GetProcessMemoryInfo(GetCurrentProcess(), &mut m, m.cb) != 0 {
            m.peak_working_set as u64
        } else {
            0
        }
    }
}
#[cfg(not(windows))]
fn peak_rss() -> u64 {
    0
}
fn fmt_t(v: &mut Vec<f64>) -> String {
    lat_json(v)
}
/// One backend, one size, one precision. `mk` builds the plan, `run` executes it in place.
fn band_case<T: Copy, P>(
    n: usize,
    secs: f64,
    input: &[T],
    mk: impl Fn(usize) -> P,
    run: impl Fn(&P, &mut [T]),
) -> (String, P) {
    use rftk_dsp::allocstats as al;
    // planning: seven cold builds (a fresh planner each time for rustfft); heap peak and retained bytes from the first
    let mut plan_us = Vec::new();
    let (mut plan_peak, mut plan_kept) = (0usize, 0usize);
    for r in 0..7 {
        al::reset_peak();
        let base = al::current();
        let t = Instant::now();
        let p = mk(n);
        plan_us.push(t.elapsed().as_secs_f64() * 1e6);
        if r == 0 {
            plan_peak = al::peak() - base;
            plan_kept = al::current() - base;
        }
        drop(p);
    }
    let plan = mk(n);
    let mut w = input.to_vec();
    for _ in 0..3 {
        w.copy_from_slice(input);
        run(&plan, &mut w);
    }
    let min_calls = if n >= 131072 { 5 } else { 50 };
    let mut lat = Vec::new();
    let t0 = Instant::now();
    while t0.elapsed().as_secs_f64() < secs || lat.len() < min_calls {
        w.copy_from_slice(input);
        let t = Instant::now();
        run(&plan, &mut w);
        lat.push(t.elapsed().as_secs_f64() * 1e6);
    }
    let calls = lat.len();
    let mean = lat.iter().sum::<f64>() / calls as f64;
    let json = format!(
        "{{\"planUs\":{},\"planPeakHeapBytes\":{plan_peak},\"planRetainedBytes\":{plan_kept},\"calls\":{calls},\"execUs\":{},\"msps\":{:.2}}}",
        fmt_t(&mut plan_us),
        fmt_t(&mut lat),
        n as f64 / mean
    );
    (json, plan)
}
fn fft_bands(a: &[String]) {
    let secs: f64 = arg(a, "seconds", "1.0").parse().unwrap();
    let sizes: Vec<usize> = arg(a, "sizes", "1024")
        .split(',')
        .map(|v| v.parse().unwrap())
        .collect();
    let backend = arg(a, "backend", "hand");
    let mut out = Vec::new();
    for &n in &sizes {
        let pow2 = n.is_power_of_two();
        let mut st = 12345u64 + n as u64;
        let x: Vec<f64> = (0..n)
            .flat_map(|j| {
                let t = j as f64;
                let ph = 2.0 * std::f64::consts::PI * 0.1234 * t;
                [
                    0.5 * ph.cos()
                        + 5e-6 * (2.0 * std::f64::consts::PI * 0.3217 * t).cos()
                        + 0.01 * lcg(&mut st),
                    0.5 * ph.sin() + 0.01 * lcg(&mut st),
                ]
            })
            .collect();
        let x32: Vec<f32> = x.iter().map(|&v| v as f32).collect();
        let nb = if n <= 4096 {
            n
        } else if n <= 65536 {
            512
        } else {
            64
        };
        let bins: Vec<usize> = if n <= 4096 {
            (0..n).collect()
        } else {
            (0..nb).map(|i| (i * 7919 + 13) % n).collect()
        };
        let ref64 = naive_bins(&x, n, &bins);
        let x32d: Vec<f64> = x32.iter().map(|&v| v as f64).collect();
        let ref32 = naive_bins(&x32d, n, &bins);
        let res = if backend == "hand" {
            if !pow2 {
                format!("{{\"n\":{n},\"backend\":\"hand\",\"supported\":false}}")
            } else {
                let (j32, p32) = band_case(n, secs, &x32, HandFftF32::new, |p, d| p.forward(d));
                let (j64, p64) = band_case(n, secs, &x, HandFftF64::new, |p, d| p.forward(d));
                let mut y32 = x32.clone();
                p32.forward(&mut y32);
                let y32: Vec<f64> = y32.iter().map(|&v| v as f64).collect();
                let mut y64 = x.clone();
                p64.forward(&mut y64);
                format!("{{\"n\":{n},\"backend\":\"hand\",\"supported\":true,\"f32\":{j32},\"f64\":{j64},\"accBins\":{nb},\"accF32\":{},\"accF64\":{}}}", err_stats(&y32, &ref32, &bins), err_stats(&y64, &ref64, &bins))
            }
        } else {
            #[cfg(feature = "rustfft")]
            {
                let (j32, p32) = band_case(n, secs, &x32, FftF32::new, |p, d| p.forward(d));
                let (j64, p64) = band_case(n, secs, &x, FftF64::new, |p, d| p.forward(d));
                let mut y32 = x32.clone();
                p32.forward(&mut y32);
                let y32: Vec<f64> = y32.iter().map(|&v| v as f64).collect();
                let mut y64 = x.clone();
                p64.forward(&mut y64);
                format!("{{\"n\":{n},\"backend\":\"rustfft\",\"supported\":true,\"f32\":{j32},\"f64\":{j64},\"accBins\":{nb},\"accF32\":{},\"accF64\":{}}}", err_stats(&y32, &ref32, &bins), err_stats(&y64, &ref64, &bins))
            }
            #[cfg(not(feature = "rustfft"))]
            {
                panic!("build with --features rustfft")
            }
        };
        out.push(res);
    }
    println!(
        "{{\"backend\":\"{backend}\",\"peakRssBytes\":{},\"sizes\":[{}]}}",
        peak_rss(),
        out.join(",")
    );
}
