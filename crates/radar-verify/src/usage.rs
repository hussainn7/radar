//! Resource use of an app including its WebKit helpers.
//!
//! The helpers are started by launchd, so they are not children of the app.
//! macOS knows which app each one works for. That call is undocumented; it is
//! used here for measuring only and never by Radar itself.

use std::io;
use std::mem::MaybeUninit;

use crate::processes::{Process, all, with_descendants};

unsafe extern "C" {
    fn responsibility_get_pid_responsible_for_pid(pid: libc::pid_t) -> libc::pid_t;
}

#[derive(Debug, Clone, Copy)]
pub struct Usage {
    /// Processor time since the process started.
    pub cpu_ms: u64,
    pub resident_kib: u64,
    /// What Activity Monitor shows as memory.
    pub footprint_kib: u64,
}

/// `pid`, everything it started, and everything that works for one of those.
///
/// Started from a terminal, an app is not responsible for itself and its
/// helpers cannot be told from those of other apps. Start it with `open`.
pub fn app_processes(pid: u32) -> io::Result<Vec<Process>> {
    let table = all()?;
    let own = with_descendants(&table, pid);
    let is_own = |pid: u32| own.iter().any(|p| p.pid == pid);
    let helpers = table
        .iter()
        .filter(|p| !is_own(p.pid) && responsible_for(p.pid).is_some_and(is_own));
    Ok(own.iter().chain(helpers).cloned().collect())
}

pub fn responsible_for(pid: u32) -> Option<u32> {
    let pid = libc::pid_t::try_from(pid).ok()?;
    // SAFETY: takes and returns a number; unknown PIDs give a negative one.
    let responsible = unsafe { responsibility_get_pid_responsible_for_pid(pid) };
    u32::try_from(responsible).ok()
}

/// `None` if the process is gone or belongs to another user.
pub fn usage(pid: u32) -> Option<Usage> {
    let pid = libc::c_int::try_from(pid).ok()?;
    let mut info = MaybeUninit::<libc::rusage_info_v4>::uninit();
    // SAFETY: the buffer has the size and type that flavour 4 writes, and is
    // read only if the call says it was filled.
    let info = unsafe {
        let result = libc::proc_pid_rusage(
            pid,
            libc::RUSAGE_INFO_V4,
            info.as_mut_ptr().cast::<libc::rusage_info_t>(),
        );
        if result != 0 {
            return None;
        }
        info.assume_init()
    };
    Some(Usage {
        cpu_ms: ticks_to_ms(info.ri_user_time + info.ri_system_time)?,
        resident_kib: info.ri_resident_size / 1024,
        footprint_kib: info.ri_phys_footprint / 1024,
    })
}

#[allow(deprecated)] // `mach2` would be a dependency for two numbers.
fn ticks_to_ms(ticks: u64) -> Option<u64> {
    let mut base = libc::mach_timebase_info { numer: 0, denom: 0 };
    // SAFETY: writes two numbers to the given struct.
    if unsafe { libc::mach_timebase_info(&mut base) } != 0 || base.denom == 0 {
        return None;
    }
    let ns = u128::from(ticks) * u128::from(base.numer) / u128::from(base.denom);
    u64::try_from(ns / 1_000_000).ok()
}
