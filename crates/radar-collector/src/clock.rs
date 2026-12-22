//! Clock readings for a sample.
//!
//! From `clock_gettime(3)` and `mach_time.h`, checked by the tests below:
//! `CLOCK_MONOTONIC_RAW` equals `mach_continuous_time` and keeps counting
//! while the Mac sleeps; `CLOCK_UPTIME_RAW` equals `mach_absolute_time` and
//! does not.

use radar_protocol::{Millis, SampleTime};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now() -> SampleTime {
    SampleTime {
        wall_ms: wall_ms(),
        continuous_ms: read_ms(libc::CLOCK_MONOTONIC_RAW),
        awake_ms: read_ms(libc::CLOCK_UPTIME_RAW),
    }
}

pub fn wall_ms() -> Millis {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as Millis)
}

fn read_ms(clock: libc::clockid_t) -> u64 {
    let mut time = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: `time` is a valid timespec. The call cannot fail for a clock the
    // system defines; if it did, the zeros above would remain.
    unsafe { libc::clock_gettime(clock, &mut time) };
    time.tv_sec as u64 * 1000 + time.tv_nsec as u64 / 1_000_000
}

#[cfg(test)]
mod tests {
    use super::*;

    #[repr(C)]
    #[derive(Default)]
    struct Timebase {
        numer: u32,
        denom: u32,
    }

    unsafe extern "C" {
        fn mach_absolute_time() -> u64;
        fn mach_continuous_time() -> u64;
        fn mach_timebase_info(info: *mut Timebase) -> i32;
    }

    #[test]
    fn clocks_are_the_ones_the_protocol_asks_for() {
        let mut base = Timebase::default();
        // SAFETY: plain system calls; `base` is a valid out-pointer.
        let (absolute, continuous) = unsafe {
            mach_timebase_info(&mut base);
            (mach_absolute_time(), mach_continuous_time())
        };
        let to_ms = |ticks: u64| {
            (u128::from(ticks) * u128::from(base.numer) / u128::from(base.denom) / 1_000_000) as u64
        };
        let sample = now();
        assert!(sample.continuous_ms.abs_diff(to_ms(continuous)) < 100);
        assert!(sample.awake_ms.abs_diff(to_ms(absolute)) < 100);
        assert!(sample.continuous_ms + 1 >= sample.awake_ms);
    }
}
