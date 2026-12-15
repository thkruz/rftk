//! Optional counting allocator (feature `alloc-stats`) used by the FFT backend memory measurements.
//! Without the feature the counters read zero and the system allocator is untouched.
#[cfg(feature = "alloc-stats")]
mod on {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
    pub static CUR: AtomicUsize = AtomicUsize::new(0);
    pub static PEAK: AtomicUsize = AtomicUsize::new(0);
    pub struct Counting;
    unsafe impl GlobalAlloc for Counting {
        unsafe fn alloc(&self, l: Layout) -> *mut u8 {
            let p = System.alloc(l);
            if !p.is_null() {
                let c = CUR.fetch_add(l.size(), Relaxed) + l.size();
                PEAK.fetch_max(c, Relaxed);
            }
            p
        }
        unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
            CUR.fetch_sub(l.size(), Relaxed);
            System.dealloc(p, l)
        }
        unsafe fn realloc(&self, p: *mut u8, l: Layout, new: usize) -> *mut u8 {
            let q = System.realloc(p, l, new);
            if !q.is_null() {
                CUR.fetch_sub(l.size(), Relaxed);
                let c = CUR.fetch_add(new, Relaxed) + new;
                PEAK.fetch_max(c, Relaxed);
            }
            q
        }
    }
    #[global_allocator]
    static A: Counting = Counting;
}
#[cfg(feature = "alloc-stats")]
pub fn current() -> usize {
    on::CUR.load(std::sync::atomic::Ordering::Relaxed)
}
#[cfg(feature = "alloc-stats")]
pub fn peak() -> usize {
    on::PEAK.load(std::sync::atomic::Ordering::Relaxed)
}
#[cfg(feature = "alloc-stats")]
pub fn reset_peak() {
    on::PEAK.store(current(), std::sync::atomic::Ordering::Relaxed)
}
#[cfg(not(feature = "alloc-stats"))]
pub fn current() -> usize {
    0
}
#[cfg(not(feature = "alloc-stats"))]
pub fn peak() -> usize {
    0
}
#[cfg(not(feature = "alloc-stats"))]
pub fn reset_peak() {}
