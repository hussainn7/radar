//! The `nettop` child process and the terminal it writes to.
//!
//! Nettop runs on a pseudo-terminal of its own because, as measured on macOS
//! 15.7 (see docs/COLLECTOR.md):
//!
//! * into a pipe it writes 16 KiB blocks, so the end of a sample stays in its
//!   buffer until later samples push it out; on a terminal it writes lines;
//! * with `/dev/null` or a closed pipe as input it spins at 100 % CPU; an idle
//!   terminal keeps it asleep;
//! * as the *controlling* terminal of its session, closing our end hangs it
//!   up. The kernel does that even if this process is killed, and without it
//!   an orphaned nettop would spin forever.

use radar_protocol::CollectorError;
use std::ffi::{CStr, OsStr, c_char, c_int, c_void};
use std::fs::{File, OpenOptions};
use std::io::{self, ErrorKind, Read};
use std::os::fd::{AsFd, AsRawFd, BorrowedFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::time::Duration;

pub const PROGRAM: &str = "/usr/bin/nettop";

/// Nettop only counts whole seconds; it stops working below one.
pub fn whole_seconds(interval: Duration) -> u64 {
    interval.as_millis().div_ceil(1000).max(1) as u64
}

pub enum Wake {
    Output,
    Stop,
    Timeout,
}

pub struct Nettop {
    child: Child,
    /// `None` once stopped.
    terminal: Option<File>,
}

impl Nettop {
    pub fn spawn(program: &Path, interval: Duration) -> Result<Self, CollectorError> {
        let (terminal, input) = open_terminal().map_err(io_error)?;
        let output = input.try_clone().map_err(io_error)?;
        let mut command = Command::new(program);
        command
            // All samples as CSV, plain numbers, no name resolution.
            .args(["-L", "0", "-x", "-n"])
            .args(["-J", "interface,state,bytes_in,bytes_out"])
            .args(["-s", &whole_seconds(interval).to_string()])
            .env_clear()
            .env("LC_ALL", "C")
            .current_dir("/")
            .stdin(Stdio::from(input))
            .stdout(Stdio::from(output))
            .stderr(Stdio::null());
        // SAFETY: only async-signal-safe calls between fork and exec.
        unsafe { command.pre_exec(adopt_terminal) };
        let child = command.spawn().map_err(|error| match error.kind() {
            ErrorKind::NotFound => CollectorError::Unavailable(program.display().to_string()),
            ErrorKind::PermissionDenied => CollectorError::PermissionDenied(error.to_string()),
            _ => io_error(error),
        })?;
        Ok(Self {
            child,
            terminal: Some(terminal),
        })
    }

    /// Sleeps until there is output, `stop` is ready or the time is up.
    pub fn wait(&self, stop: Option<BorrowedFd>, timeout: Duration) -> io::Result<Wake> {
        let terminal = self.terminal.as_ref().map(AsFd::as_fd);
        Ok(match poll([stop, terminal], timeout)? {
            [true, _] => Wake::Stop,
            [_, true] => Wake::Output,
            _ => Wake::Timeout,
        })
    }

    /// Reads what is available. Zero means nettop closed its side.
    pub fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let Some(terminal) = &mut self.terminal else {
            return Ok(0);
        };
        loop {
            match terminal.read(buffer) {
                Err(e) if e.kind() == ErrorKind::Interrupted => {}
                Err(e) if e.raw_os_error() == Some(libc::EIO) => return Ok(0),
                result => return result,
            }
        }
    }

    /// Whether every thread of nettop is asleep. While it is still writing a
    /// sample at least one is running or waiting for a processor, however
    /// busy the Mac is.
    pub fn is_asleep(&self) -> bool {
        const SIZE: c_int = size_of::<libc::proc_taskinfo>() as c_int;
        let mut info = std::mem::MaybeUninit::<libc::proc_taskinfo>::zeroed();
        // SAFETY: the pointer is valid for `SIZE` bytes, and all-zero bytes
        // are a valid `proc_taskinfo`.
        let (written, info) = unsafe {
            let written = libc::proc_pidinfo(
                self.child.id() as c_int,
                libc::PROC_PIDTASKINFO,
                0,
                info.as_mut_ptr().cast::<c_void>(),
                SIZE,
            );
            (written, info.assume_init())
        };
        written == SIZE && info.pti_numrunning == 0
    }

    /// Ends nettop if it still runs, and reaps it.
    pub fn stop(&mut self) -> Option<ExitStatus> {
        // Fails only if it has already been reaped.
        let _ = self.child.kill();
        // Close the terminal first: a dying process waits for its unread
        // output to drain, so reaping it before that could block.
        self.terminal = None;
        self.child.wait().ok()
    }
}

impl Drop for Nettop {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Waits until one of the descriptors is readable or closed. May return early.
pub fn poll<const N: usize>(
    fds: [Option<BorrowedFd>; N],
    timeout: Duration,
) -> io::Result<[bool; N]> {
    let mut fds = fds.map(|fd| libc::pollfd {
        // Negative descriptors are ignored.
        fd: fd.map_or(-1, |fd| fd.as_raw_fd()),
        events: libc::POLLIN,
        revents: 0,
    });
    // Rounded up, or the last fraction of a millisecond would be a busy loop.
    let timeout = timeout.as_micros().div_ceil(1000);
    // SAFETY: the pointer and count describe `fds`.
    let ready = unsafe {
        libc::poll(
            fds.as_mut_ptr(),
            N as libc::nfds_t,
            timeout.try_into().unwrap_or(c_int::MAX),
        )
    };
    let error = io::Error::last_os_error();
    if ready < 0 && error.kind() != ErrorKind::Interrupted {
        return Err(error);
    }
    Ok(fds.map(|fd| ready > 0 && fd.revents != 0))
}

fn io_error(error: io::Error) -> CollectorError {
    CollectorError::Io(error.to_string())
}

/// Runs in the child between fork and exec, with the terminal as input.
fn adopt_terminal() -> io::Result<()> {
    // SAFETY: async-signal-safe calls without memory arguments.
    unsafe {
        // An ignored hangup (`nohup`) would be inherited and defeat the purpose.
        libc::signal(libc::SIGHUP, libc::SIG_DFL);
        if libc::setsid() < 0 || libc::ioctl(libc::STDIN_FILENO, libc::TIOCSCTTY.into(), 0) < 0 {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

/// Opens a raw pseudo-terminal: our side and nettop's side. Both are
/// close-on-exec from the start, unlike with `openpty`; another child holding
/// a copy of our side would prevent the hangup.
fn open_terminal() -> io::Result<(File, File)> {
    // In the system library since macOS 10.13.4 but missing from `libc`.
    unsafe extern "C" {
        fn ptsname_r(fd: c_int, buffer: *mut c_char, length: usize) -> c_int;
    }
    let open = |path: &OsStr| {
        OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NOCTTY)
            .open(path)
    };
    let check = |status: c_int| match status {
        0 => Ok(()),
        _ => Err(io::Error::last_os_error()),
    };

    let ours = open(OsStr::new("/dev/ptmx"))?;
    let fd = ours.as_raw_fd();
    let mut name = [0u8; 128];
    // SAFETY: `fd` is open, and the pointer and length describe `name`.
    unsafe {
        check(libc::grantpt(fd))?;
        check(libc::unlockpt(fd))?;
        check(ptsname_r(fd, name.as_mut_ptr().cast(), name.len()))?;
    }
    let name = CStr::from_bytes_until_nul(&name).map_err(io::Error::other)?;
    let theirs = open(OsStr::from_bytes(name.to_bytes()))?;

    let mut settings = std::mem::MaybeUninit::<libc::termios>::uninit();
    // SAFETY: `settings` is written by `tcgetattr` before it is used.
    unsafe {
        check(libc::tcgetattr(theirs.as_raw_fd(), settings.as_mut_ptr()))?;
        let mut settings = settings.assume_init();
        libc::cfmakeraw(&mut settings);
        check(libc::tcsetattr(
            theirs.as_raw_fd(),
            libc::TCSANOW,
            &settings,
        ))?;
    }
    Ok((ours, theirs))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn intervals_round_up_to_whole_seconds() {
        for (millis, seconds) in [(0, 1), (250, 1), (1000, 1), (1001, 2), (5000, 5)] {
            assert_eq!(whole_seconds(Duration::from_millis(millis)), seconds);
        }
    }
}
