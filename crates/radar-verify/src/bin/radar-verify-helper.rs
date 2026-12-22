//! Processes the end-to-end tests observe or kill.
//!
//! `pair ADDRESS`  Opens one TCP connection between two of its own sockets,
//!                 prints the server and client port, closes both when a line
//!                 arrives on stdin and exits at the end of stdin.
//! `collect`       Runs the real collector until killed. Prints a line after
//!                 the first sample.
//! `tree PID`      Lists an app with its helpers, separated by tabs: time of
//!                 the reading in ms, PID, processor time used in ms, resident
//!                 and footprint memory in KiB, and name.

use std::error::Error;
use std::io::{BufRead, Write, stdin, stdout};
use std::net::{IpAddr, TcpListener, TcpStream};

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = std::env::args().skip(1);
    match (args.next().as_deref(), args.next()) {
        (Some("pair"), Some(address)) => pair(address.parse()?),
        #[cfg(target_os = "macos")]
        (Some("collect"), None) => collect(),
        #[cfg(target_os = "macos")]
        (Some("tree"), Some(pid)) => tree(pid.parse()?),
        _ => Err("usage: radar-verify-helper pair ADDRESS | collect | tree PID".into()),
    }
}

fn say(line: &str) -> std::io::Result<()> {
    let mut out = stdout().lock();
    writeln!(out, "{line}")?;
    out.flush()
}

fn pair(address: IpAddr) -> Result<(), Box<dyn Error>> {
    let listener = TcpListener::bind((address, 0))?;
    let client = TcpStream::connect(listener.local_addr()?)?;
    let (server, _) = listener.accept()?;
    say(&format!(
        "{} {}",
        listener.local_addr()?.port(),
        client.local_addr()?.port()
    ))?;
    let mut lines = stdin().lock().lines();
    if lines.next().is_some() {
        drop((client, server));
        say("closed")?;
        // The process outlives its connection, so its exit is not what ends it.
        lines.next();
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn collect() -> Result<(), Box<dyn Error>> {
    let mut session = radar_verify::session::Session::start(std::time::Duration::from_secs(1))?;
    session.next_sample();
    say("sampling")?;
    loop {
        session.next_sample();
    }
}

#[cfg(target_os = "macos")]
fn tree(pid: u32) -> Result<(), Box<dyn Error>> {
    use radar_verify::usage::{app_processes, usage};
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_millis();
    for process in app_processes(pid)? {
        if let Some(now) = usage(process.pid) {
            let name = process.command.rsplit('/').next().unwrap_or_default();
            say(&format!(
                "{now_ms}\t{}\t{}\t{}\t{}\t{name}",
                process.pid, now.cpu_ms, now.resident_kib, now.footprint_kib
            ))?;
        }
    }
    Ok(())
}
