//! Typed arrays whose backing store belongs to V8.
//!
//! `Float32Array::new(vec)` and `Buffer::from(vec)` hand the Vec's memory to JS as an external ArrayBuffer with a finalizer.
//! A process that exits while such arrays are still alive (the normal case for a streaming pipeline: one array per spectrum
//! frame) runs those finalizers during environment teardown, after libuv has started closing its handles, and libuv aborts with
//! `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c`. Copying into an engine-owned ArrayBuffer costs
//! one memcpy per result and leaves nothing to finalize.
use napi::bindgen_prelude::*;
use napi::sys;
use std::ffi::c_void;

pub trait Element: Copy {
    const KIND: i32;
}
impl Element for u8 {
    const KIND: i32 = sys::TypedarrayType::uint8_array;
}
impl Element for f32 {
    const KIND: i32 = sys::TypedarrayType::float32_array;
}
impl Element for f64 {
    const KIND: i32 = sys::TypedarrayType::float64_array;
}

/// Result array copied into an engine-owned ArrayBuffer when it is converted to JS.
pub struct Owned<T: Element>(pub Vec<T>);

impl<T: Element> TypeName for Owned<T> {
    fn type_name() -> &'static str {
        match T::KIND {
            sys::TypedarrayType::uint8_array => "Uint8Array",
            sys::TypedarrayType::float32_array => "Float32Array",
            _ => "Float64Array",
        }
    }
    fn value_type() -> ValueType {
        ValueType::Object
    }
}

impl<T: Element> ToNapiValue for Owned<T> {
    unsafe fn to_napi_value(env: sys::napi_env, val: Self) -> Result<sys::napi_value> {
        let len = val.0.len();
        let bytes = len * std::mem::size_of::<T>();
        let mut data: *mut c_void = std::ptr::null_mut();
        let mut ab = std::ptr::null_mut();
        let status = sys::napi_create_arraybuffer(env, bytes, &mut data, &mut ab);
        if status != sys::Status::napi_ok {
            return Err(Error::from_reason(
                "InternalError: arraybuffer allocation failed",
            ));
        }
        if bytes > 0 {
            std::ptr::copy_nonoverlapping(val.0.as_ptr().cast::<u8>(), data.cast::<u8>(), bytes);
        }
        let mut out = std::ptr::null_mut();
        let status = sys::napi_create_typedarray(env, T::KIND, len, ab, 0, &mut out);
        if status != sys::Status::napi_ok {
            return Err(Error::from_reason(
                "InternalError: typed array creation failed",
            ));
        }
        Ok(out)
    }
}

impl<T: Element> FromNapiValue for Owned<T> {
    unsafe fn from_napi_value(_: sys::napi_env, _: sys::napi_value) -> Result<Self> {
        Err(Error::from_reason("Owned arrays are output only"))
    }
}
