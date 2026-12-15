//! Experimental Node addon over `rftk-dsp`. Two ways to run the same pipeline:
//! - `process` runs on the calling (JS) thread: lowest call overhead, blocks the event loop for the duration of the frame;
//! - `processAsync` copies the frame, runs it on the libuv thread pool and resolves a Promise, so heavy DSP stays off the loop.
//! Both lock the same pipeline, so frames are processed in the order the locks are taken; callers that need strict order await
//! each promise (or use the sync call). The handle is freed by the JS garbage collector or `dispose()`.
use napi::bindgen_prelude::*;
use napi::{Env, Task};
use napi_derive::napi;
use rftk_dsp::convert::convert as convert_wire;
use rftk_dsp::format::Format;
use rftk_dsp::pipeline::Pipeline;
use rftk_dsp::plan::Config;
use rftk_dsp::spectrum::SpectrumFrame;
use rftk_dsp::window::Window;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

struct Inner {
    pipe: Option<Pipeline>,
    out: VecDeque<SpectrumFrame>,
}

#[napi(object)]
pub struct PipelineConfig {
    pub format: String,
    pub sample_rate_hz: f64,
    pub mix_hz: f64,
    pub mix_phase_cycles: Option<f64>,
    pub taps: Vec<f64>,
    pub decimation: u32,
    pub high_precision_fir: Option<bool>,
    pub fft_size: u32,
    pub window: String,
    pub averages: u32,
    pub block_samples: Option<u32>,
    pub capture_decimated: Option<bool>,
}

#[napi(object)]
pub struct SpectrumOut {
    pub segment: BigInt,
    pub first_sample: BigInt,
    pub last_sample: BigInt,
    pub frames_averaged: u32,
    pub dbfs: Float32Array,
}

fn err(e: rftk_dsp::error::DspError) -> Error {
    Error::from_reason(e.to_string())
}
fn u64_of(b: &BigInt) -> Result<u64> {
    let (signed, v, lossless) = b.get_u64();
    if signed || !lossless {
        return Err(Error::from_reason("MalformedFrame: start sample outside u64"));
    }
    Ok(v)
}

fn run(inner: &Mutex<Inner>, bytes: &[u8], start: u64) -> Result<u32> {
    let mut g = inner.lock().map_err(|_| Error::from_reason("InternalError: pipeline lock poisoned"))?;
    let g = &mut *g;
    let pipe = g.pipe.as_mut().ok_or_else(|| Error::from_reason("Disposed: pipeline is disposed"))?;
    pipe.process(bytes, start).map_err(err)?;
    g.out.extend(pipe.take_outputs());
    Ok(g.out.len() as u32)
}

pub struct ProcessTask {
    inner: Arc<Mutex<Inner>>,
    bytes: Vec<u8>,
    start: u64,
}
impl Task for ProcessTask {
    type Output = u32;
    type JsValue = u32;
    fn compute(&mut self) -> Result<u32> {
        run(&self.inner, &self.bytes, self.start)
    }
    fn resolve(&mut self, _env: Env, out: u32) -> Result<u32> {
        Ok(out)
    }
}

#[napi]
pub struct NativePipeline {
    inner: Arc<Mutex<Inner>>,
}

#[napi]
impl NativePipeline {
    #[napi(constructor)]
    pub fn new(c: PipelineConfig) -> Result<NativePipeline> {
        let mut cfg = Config::new(
            Format::parse(&c.format).map_err(err)?,
            c.sample_rate_hz,
            c.taps,
            c.decimation as usize,
            c.fft_size as usize,
            Window::parse(&c.window).map_err(err)?,
            c.averages,
        );
        cfg.mix_hz = c.mix_hz;
        cfg.mix_phase_cycles = c.mix_phase_cycles.unwrap_or(0.0);
        cfg.high_precision_fir = c.high_precision_fir.unwrap_or(false);
        cfg.block_samples = c.block_samples.unwrap_or(4096) as usize;
        cfg.capture_decimated = c.capture_decimated.unwrap_or(false);
        let pipe = Pipeline::new(&cfg).map_err(err)?;
        Ok(NativePipeline { inner: Arc::new(Mutex::new(Inner { pipe: Some(pipe), out: VecDeque::new() })) })
    }

    /// Processes on the calling thread; returns the number of queued spectrum frames.
    #[napi]
    pub fn process(&self, data: Buffer, start: BigInt) -> Result<u32> {
        run(&self.inner, &data, u64_of(&start)?)
    }

    /// Copies the frame and processes it on the thread pool.
    #[napi(ts_return_type = "Promise<number>")]
    pub fn process_async(&self, data: Buffer, start: BigInt) -> Result<AsyncTask<ProcessTask>> {
        Ok(AsyncTask::new(ProcessTask { inner: self.inner.clone(), bytes: data.to_vec(), start: u64_of(&start)? }))
    }

    #[napi]
    pub fn drain(&self) -> Result<Vec<SpectrumOut>> {
        let mut g = self.inner.lock().map_err(|_| Error::from_reason("InternalError: pipeline lock poisoned"))?;
        Ok(g.out
            .drain(..)
            .map(|f| SpectrumOut {
                segment: BigInt::from(f.segment),
                first_sample: BigInt::from(f.first_sample),
                last_sample: BigInt::from(f.last_sample),
                frames_averaged: f.frames_averaged,
                dbfs: Float32Array::new(f.dbfs),
            })
            .collect())
    }

    #[napi]
    pub fn decimated(&self) -> Result<Float32Array> {
        let g = self.inner.lock().map_err(|_| Error::from_reason("InternalError: pipeline lock poisoned"))?;
        Ok(Float32Array::new(g.pipe.as_ref().map(|p| p.captured().to_vec()).unwrap_or_default()))
    }

    #[napi(getter)]
    pub fn nco_phase_cycles(&self) -> Result<f64> {
        let g = self.inner.lock().map_err(|_| Error::from_reason("InternalError: pipeline lock poisoned"))?;
        Ok(g.pipe.as_ref().map(|p| p.nco_phase()).unwrap_or(f64::NAN))
    }

    #[napi]
    pub fn dispose(&self) {
        if let Ok(mut g) = self.inner.lock() {
            g.pipe = None;
            g.out.clear();
        }
    }
}

#[napi]
pub fn abi() -> u32 {
    rftk_dsp::ABI_VERSION
}

#[napi]
pub fn build_info() -> String {
    format!("rftk-dsp-node {} fft=rustfft 6.4.1 abi={} {}", env!("CARGO_PKG_VERSION"), rftk_dsp::ABI_VERSION, std::env::consts::ARCH)
}

/// Wire bytes to full-scale f32 (format tables).
#[napi]
pub fn convert(format: String, data: Buffer) -> Result<Float32Array> {
    let f = Format::parse(&format).map_err(err)?;
    if data.is_empty() || data.len() % f.component_bytes() != 0 {
        return Err(Error::from_reason("MalformedFrame: length is not whole components"));
    }
    let mut dst = vec![0f32; data.len() / f.component_bytes()];
    convert_wire(f, &data, &mut dst);
    Ok(Float32Array::new(dst))
}
