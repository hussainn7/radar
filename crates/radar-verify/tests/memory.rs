//! One test only: the allocator counts for the whole process.

use radar_verify::load::address;
use radar_verify::{Proc, Rig};
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

struct Counting;

static LIVE: AtomicUsize = AtomicUsize::new(0);

// SAFETY: every call is passed to the system allocator unchanged.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        LIVE.fetch_add(layout.size(), Ordering::Relaxed);
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// 100 new connections a second to addresses never used before. The record
/// limit of 20,000 is reached after 200 seconds. From then on nothing may grow.
#[test]
fn memory_stops_growing_once_the_limit_is_reached() {
    const NEW: u32 = 100;
    let mut rig = Rig::live();
    rig.check_mirror = false;
    let mut bytes = Vec::new();
    for second in 0..900 {
        let app = Proc::app("Alpha", 1);
        let first = second * NEW;
        let sockets: Vec<_> = (first..first + NEW)
            .map(|n| app.tcp(&address(n), 443, (n % 60_000) as u16).get())
            .collect();
        rig.tick(&sockets);
        drop(sockets);
        if second % 300 == 299 {
            assert_eq!(rig.engine.snapshot().connections.len(), 20_000);
            bytes.push(LIVE.load(Ordering::Relaxed));
        }
    }
    println!("live bytes after 300, 600 and 900 s: {bytes:?}");
    assert!(bytes[2] < bytes[0] + bytes[0] / 20, "{bytes:?}");
    assert!(bytes[2] < 64 * 1024 * 1024, "{bytes:?}");
}
