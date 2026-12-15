//! Periodic windows (computed in f64) and their constants (API.md section 4.2).
use crate::error::DspError;
use std::f64::consts::PI;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Window {
    Rect,
    Hann,
    BlackmanHarris4,
}

impl Window {
    pub fn parse(s: &str) -> Result<Window, DspError> {
        match s {
            "rect" => Ok(Window::Rect),
            "hann" => Ok(Window::Hann),
            "blackman-harris-4" => Ok(Window::BlackmanHarris4),
            o => Err(DspError::InvalidParameter(format!("unknown window '{o}'"))),
        }
    }
    pub fn coefficients(self, n: usize) -> Vec<f64> {
        (0..n)
            .map(|k| {
                let t = 2.0 * PI * k as f64 / n as f64;
                match self {
                    Window::Rect => 1.0,
                    Window::Hann => 0.5 - 0.5 * t.cos(),
                    Window::BlackmanHarris4 => 0.35875 - 0.48829 * t.cos() + 0.14128 * (2.0 * t).cos() - 0.01168 * (3.0 * t).cos(),
                }
            })
            .collect()
    }
}
