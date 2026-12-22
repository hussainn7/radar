//! Measurements, not checks. Run with
//! `cargo test -p radar-verify --release --test timing -- --ignored --nocapture`

use radar_verify::Rig;
use radar_verify::load::crowd;
use std::time::Instant;

#[test]
#[ignore = "prints timings of this machine"]
fn ingest_and_snapshot_with_ten_thousand_connections() {
    let sockets = crowd(100, 100, 500);
    let mut rig = Rig::live();
    rig.check_mirror = false;
    rig.tick(&sockets);
    let mut ingest = Vec::new();
    let mut snapshot = Vec::new();
    for round in 0..200usize {
        // One in a hundred is replaced each time.
        let from = round % 100 * 100;
        let some: Vec<_> = sockets
            .iter()
            .enumerate()
            .filter(|(i, _)| !(from..from + 100).contains(i))
            .map(|(_, s)| s.clone())
            .collect();
        let started = Instant::now();
        rig.tick(&some);
        ingest.push(started.elapsed());
        let started = Instant::now();
        let state = rig.engine.snapshot();
        snapshot.push(started.elapsed());
        assert_eq!(state.status.active_connections, 9_900);
    }
    for (name, mut times) in [("ingest", ingest), ("snapshot", snapshot)] {
        times.sort();
        println!(
            "{name}: p50 {:?}, p95 {:?}, max {:?}",
            times[100], times[190], times[199]
        );
    }
}
