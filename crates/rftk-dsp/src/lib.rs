//! rftk production DSP kernels (phase 1).
//!
//! Path: wire bytes -> `convert` (f32) -> `nco` mix (f64 phase) -> `fir` low-pass + decimation -> `spectrum`
//! (windowed FFT, f64 linear-power accumulation, dBFS). `pipeline::Pipeline` wires them with preallocated buffers.
//!
//! Ownership: a `Pipeline` owns every buffer it uses; they are allocated once in `Pipeline::new` and freed when it is
//! dropped, on success, on error and on cancellation alike (there is no manual release). `process` never allocates except
//! for the output frame vectors it hands back and the optional decimated-IQ capture used by tests.
pub mod convert;
pub mod error;
pub mod estimator;
pub mod events;
pub mod fft;
pub mod fir;
pub mod format;
pub mod measure;
pub mod nco;
pub mod pipeline;
pub mod plan;
pub mod spectrum;
pub mod window;
pub mod wire;

#[cfg(feature = "conformance")]
pub mod conformance;
#[cfg(feature = "conformance")]
pub mod discontinuity;
#[cfg(feature = "conformance")]
pub mod fixtures;

/// Binary interface version shared with `@rftk/dsp-types` (`ABI_VERSION`). A host that loaded a build with a different
/// value must refuse to run it (`DspError::AbiMismatch`).
pub const ABI_VERSION: u32 = 1;

/// Fails unless `host_abi` equals this build's `ABI_VERSION`.
pub fn check_abi(host_abi: u32) -> Result<(), error::DspError> {
    if host_abi == ABI_VERSION {
        Ok(())
    } else {
        Err(error::DspError::AbiMismatch {
            expected: ABI_VERSION,
            got: host_abi,
        })
    }
}
