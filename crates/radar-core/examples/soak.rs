//! 30 simulated minutes, or as many as given, with 10,000 open sockets, of
//! which 200 are replaced every second. Prints ingest times and memory.
//!
//! cargo run --release -p radar-core --example soak -- [MINUTES]

use radar_core::{Engine, EngineConfig};
use radar_fixture::{DemoGeo, bulk_snapshot};
use radar_protocol::{Mode, SampleTime};
use std::net::IpAddr;
use std::process::Command;
use std::sync::Arc;
use std::time::Instant;

const SOCKETS: usize = 10_000;
const REPLACED: usize = 200;

fn main() {
    let minutes = std::env::args().nth(1).and_then(|n| n.parse().ok());
    let seconds: u64 = minutes.unwrap_or(30).max(10) * 60;
    let mut engine = Engine::new(EngineConfig::new(Mode::Demo), Arc::new(DemoGeo));
    let mut times = Vec::new();
    let mut largest = (0, 0, 0);
    let mut warm = 0;
    let begin = memory_kib();
    for second in 0..seconds {
        let time = SampleTime {
            wall_ms: 1_767_225_600_000 + second * 1_000,
            continuous_ms: second * 1_000,
            awake_ms: second * 1_000,
        };
        let mut sample = bulk_snapshot(SOCKETS, second, time);
        churn(&mut sample.observations, second as usize);
        if second == seconds / 2 {
            engine.start_hands_off(60_000);
        }
        let start = Instant::now();
        let delta = engine.ingest(&sample);
        times.push(start.elapsed());
        if second > 0 {
            largest = (
                largest.0.max(delta.connections.len()),
                largest.1.max(delta.counters.len()),
                largest.2.max(delta.evicted.len()),
            );
        }
        // By now the history is full, so memory must stay where it is.
        if second == 5 * 60 {
            warm = memory_kib();
        }
    }
    let end = memory_kib();
    let first = times.remove(0);
    times.sort();
    let at = |percent: usize| times[(times.len() - 1) * percent / 100];
    println!("samples: {seconds} with {SOCKETS} sockets, {REPLACED} replaced each time");
    println!(
        "ingest: first {first:.2?}, p50 {:.2?}, p95 {:.2?}, p99 {:.2?}, max {:.2?}",
        at(50),
        at(95),
        at(99),
        at(100)
    );
    let start = Instant::now();
    let snapshot = engine.snapshot();
    let took = start.elapsed();
    println!(
        "snapshot: {took:.2?} for {} records, {} not tracked",
        snapshot.connections.len(),
        engine.untracked_connections()
    );
    println!(
        "largest delta after the first: {} records, {} counters, {} evicted",
        largest.0, largest.1, largest.2
    );
    let mib = |kib: u64| kib as f64 / 1024.0;
    println!(
        "memory: {:.1} MiB at start, {:.1} MiB after 5 minutes, {:.1} MiB at the end",
        mib(begin),
        mib(warm),
        mib(end)
    );
}

/// Gives a moving part of the sockets a new remote address every second.
fn churn(sockets: &mut [radar_protocol::Observation], second: usize) {
    for (index, socket) in sockets.iter_mut().enumerate() {
        let round = (second * REPLACED + index) / SOCKETS;
        if let Some(IpAddr::V6(ip)) = &mut socket.remote.ip {
            let mut parts = ip.segments();
            parts[4] = round as u16;
            *ip = parts.into();
        }
    }
}

fn memory_kib() -> u64 {
    let output = Command::new("/bin/ps")
        .args(["-o", "rss=", "-p", &std::process::id().to_string()])
        .output();
    output
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok()?.trim().parse().ok())
        .unwrap_or(0)
}
