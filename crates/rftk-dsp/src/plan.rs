//! Compile-time validation: everything is checked and sized here, before any buffer is allocated or sample processed.
use crate::error::DspError;
use crate::format::Format;
use crate::window::Window;

#[derive(Debug, Clone)]
pub struct Limits {
    pub max_memory_bytes: usize,
    pub max_fft_size: usize,
    pub max_block_samples: usize,
    pub max_taps: usize,
    pub max_decimation: usize,
    pub max_sample_rate_hz: f64,
}
impl Default for Limits {
    fn default() -> Self {
        Limits {
            max_memory_bytes: 512 << 20,
            max_fft_size: 1 << 20,
            max_block_samples: 1 << 20,
            max_taps: 1 << 16,
            max_decimation: 1 << 16,
            max_sample_rate_hz: 1.0e9,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Config {
    pub format: Format,
    pub sample_rate_hz: f64,
    /// NCO frequency, Hz, signed, |f| <= fs/2.
    pub mix_hz: f64,
    pub mix_phase_cycles: f64,
    pub taps: Vec<f64>,
    pub decimation: usize,
    pub high_precision_fir: bool,
    pub fft_size: usize,
    pub window: Window,
    pub averages: u32,
    pub block_samples: usize,
    /// Keep every decimated sample (tests and debugging; memory grows with the run).
    pub capture_decimated: bool,
    pub limits: Limits,
}

impl Config {
    pub fn new(
        format: Format,
        sample_rate_hz: f64,
        taps: Vec<f64>,
        decimation: usize,
        fft_size: usize,
        window: Window,
        averages: u32,
    ) -> Config {
        Config {
            format,
            sample_rate_hz,
            mix_hz: 0.0,
            mix_phase_cycles: 0.0,
            taps,
            decimation,
            high_precision_fir: false,
            fft_size,
            window,
            averages,
            block_samples: 4096,
            capture_decimated: false,
            limits: Limits::default(),
        }
    }
}

fn bad(m: impl Into<String>) -> DspError {
    DspError::InvalidParameter(m.into())
}
fn big(m: impl Into<String>) -> DspError {
    DspError::ResourceLimitExceeded(m.into())
}

/// Returns the planned memory use in bytes, or the first error found.
pub fn validate(c: &Config) -> Result<usize, DspError> {
    let l = &c.limits;
    if !c.sample_rate_hz.is_finite() || c.sample_rate_hz <= 0.0 {
        return Err(bad("sample rate must be finite and positive"));
    }
    if c.sample_rate_hz > l.max_sample_rate_hz {
        return Err(big(format!(
            "sample rate {} Hz exceeds limit {}",
            c.sample_rate_hz, l.max_sample_rate_hz
        )));
    }
    if !c.mix_hz.is_finite() || c.mix_hz.abs() > c.sample_rate_hz / 2.0 {
        return Err(bad("mix frequency must be finite with |f| <= fs/2"));
    }
    if !c.mix_phase_cycles.is_finite() {
        return Err(bad("mix phase must be finite"));
    }
    if c.taps.is_empty() || c.taps.iter().any(|t| !t.is_finite()) {
        return Err(bad("FIR taps must be non-empty and finite"));
    }
    if c.taps.len() > l.max_taps {
        return Err(big(format!("{} taps exceeds limit {}", c.taps.len(), l.max_taps)));
    }
    if c.decimation == 0 {
        return Err(bad("decimation must be at least 1"));
    }
    if c.decimation > l.max_decimation {
        return Err(big(format!("decimation {} exceeds limit {}", c.decimation, l.max_decimation)));
    }
    if c.fft_size < 2 {
        return Err(bad("FFT size must be at least 2"));
    }
    if c.fft_size > l.max_fft_size {
        return Err(big(format!("FFT size {} exceeds limit {}", c.fft_size, l.max_fft_size)));
    }
    if c.averages == 0 {
        return Err(bad("averages must be at least 1"));
    }
    if c.block_samples == 0 || c.block_samples > l.max_block_samples {
        return Err(big(format!("block size {} outside 1..={}", c.block_samples, l.max_block_samples)));
    }
    let mem = crate::pipeline::Pipeline::memory_estimate(c);
    if mem > l.max_memory_bytes {
        return Err(big(format!("plan needs {mem} bytes, limit {}", l.max_memory_bytes)));
    }
    Ok(mem)
}
