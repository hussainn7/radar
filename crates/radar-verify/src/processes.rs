//! Looks at the process table through `ps`, independently of the collector.

use std::io;
use std::process::Command;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Process {
    pub pid: u32,
    pub parent: u32,
    pub started: String,
    pub command: String,
}

pub fn all() -> io::Result<Vec<Process>> {
    let output = Command::new("/bin/ps")
        .args(["-axo", "pid=,ppid=,lstart=,comm="])
        .env("LC_ALL", "C")
        .output()?;
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let mut words = line.split_whitespace();
            let pid = words.next()?.parse().ok()?;
            let parent = words.next()?.parse().ok()?;
            // lstart is always five words: Tue Dec 22 14:00:00 2026
            let started = words.by_ref().take(5).collect::<Vec<_>>().join(" ");
            let command = words.collect::<Vec<_>>().join(" ");
            Some(Process {
                pid,
                parent,
                started,
                command,
            })
        })
        .collect())
}

/// Everything started by `pid`, directly or not, except the `ps` used to look.
pub fn descendants(pid: u32) -> io::Result<Vec<Process>> {
    let mut found = with_descendants(&all()?, pid);
    found.retain(|p| p.pid != pid && p.command != "/bin/ps");
    Ok(found)
}

/// `pid` itself followed by everything it started, directly or not.
pub fn with_descendants(table: &[Process], pid: u32) -> Vec<Process> {
    let mut found: Vec<Process> = table.iter().filter(|p| p.pid == pid).cloned().collect();
    let mut next = 0;
    while next < found.len() {
        let parent = found[next].pid;
        found.extend(table.iter().filter(|p| p.parent == parent).cloned());
        next += 1;
    }
    found
}

/// Those of `processes` that still run. A reused PID has another start time.
pub fn survivors(processes: &[Process]) -> io::Result<Vec<Process>> {
    let table = all()?;
    Ok(processes
        .iter()
        .filter(|p| {
            table
                .iter()
                .any(|now| now.pid == p.pid && now.started == p.started)
        })
        .cloned()
        .collect())
}

/// Waits until none of `processes` runs. Returns those left after `limit`.
pub fn wait_gone(processes: &[Process], limit: Duration) -> io::Result<Vec<Process>> {
    let deadline = Instant::now() + limit;
    loop {
        let left = survivors(processes)?;
        if left.is_empty() || Instant::now() >= deadline {
            return Ok(left);
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}
