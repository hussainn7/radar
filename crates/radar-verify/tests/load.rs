//! Many connections: exact counts, quiet repeats and hard limits.

use radar_core::EngineConfig;
use radar_protocol::{Mode, NoGeo};
use radar_verify::load::{address, crowd};
use radar_verify::{Proc, Rig};
use std::sync::Arc;

#[test]
fn ten_thousand_connections_are_counted_exactly() {
    let mut rig = Rig::live();
    let sockets = crowd(100, 100, 500);
    assert_eq!(sockets.len(), 10_000);
    rig.tick(&sockets);
    let status = rig.status();
    assert_eq!(status.active_connections, 10_000);
    assert_eq!(status.attributed_connections, 10_000);
    assert_eq!(status.active_endpoints, 500);
    assert_eq!(status.observed_apps, 100);

    // Half of them close.
    let delta = rig.tick(&sockets[..5_000]);
    assert_eq!(delta.connections.len(), 5_000);
    assert_eq!(rig.status().active_connections, 5_000);
    assert_eq!(rig.status().observed_apps, 50);
    // Apps 0 to 49 reach 0 to 7 * 49 + 99 = 442.
    assert_eq!(rig.status().active_endpoints, 443);
}

#[test]
fn an_unchanged_sample_sends_and_stores_nothing_new() {
    let mut rig = Rig::live();
    let sockets = crowd(100, 100, 500);
    rig.tick(&sockets);
    for _ in 0..20 {
        let delta = rig.tick(&sockets);
        assert!(delta.connections.is_empty());
        assert!(delta.counters.is_empty());
        assert!(delta.apps.is_empty());
        assert!(delta.evicted.is_empty());
    }
    assert_eq!(rig.records().len(), 10_000);
}

#[test]
fn a_large_recap_counts_distinct_endpoints() {
    let sockets = crowd(100, 100, 500);
    let mut rig = Rig::live();
    rig.check_mirror = false;
    rig.tick(&[]);
    rig.start_hands_off();
    for _ in 0..60 {
        rig.tick(&sockets);
    }
    let recap = rig.recap().expect("finished");
    assert_eq!(recap.endpoints, 500);
    assert_eq!(recap.new_endpoints, 500);
    assert_eq!(recap.apps.len(), 100);
    assert!(
        recap
            .apps
            .iter()
            .all(|a| a.endpoints == 100 && a.new_connections == 100)
    );
}

#[test]
fn ended_records_never_exceed_the_limit() {
    let app = Proc::app("Alpha", 1);
    let mut config = EngineConfig::new(Mode::Live);
    config.max_records = 100;
    let mut rig = Rig::with(config, Arc::new(NoGeo));
    for n in 0..500u16 {
        rig.tick(&[app.tcp(&address(n.into()), 443, 10_000 + n).get()]);
        assert!(rig.records().len() <= 100);
    }
    // The newest history is what is kept.
    assert_eq!(rig.status().active_connections, 1);
    let oldest = rig.records()[0].local_port;
    assert!(oldest >= Some(10_000 + 398), "{oldest:?}");
}

/// `max_records` is documented as a hard limit, so also for open connections.
#[test]
fn open_records_do_not_exceed_the_limit_either() {
    let mut config = EngineConfig::new(Mode::Live);
    config.max_records = 100;
    let mut rig = Rig::with(config, Arc::new(NoGeo));
    rig.tick(&crowd(2, 100, 500));
    assert!(rig.records().len() <= 100, "{}", rig.records().len());
    rig.tick(&[]);
    assert!(rig.records().len() <= 100, "{}", rig.records().len());
}

#[test]
fn history_older_than_the_window_is_dropped() {
    let app = Proc::app("Alpha", 1);
    let mut config = EngineConfig::new(Mode::Live);
    config.history_ms = 60_000;
    let mut rig = Rig::with(config, Arc::new(NoGeo));
    rig.tick(&[app.tcp("198.51.100.1", 443, 50_000).get()]);
    rig.after_sleep(30_000, &[]);
    for _ in 0..61 {
        rig.tick(&[]);
    }
    assert!(rig.records().is_empty());
    let snapshot = rig.engine.snapshot();
    assert!(snapshot.gaps.is_empty(), "{:?}", snapshot.gaps);
    assert_eq!(snapshot.history_start, snapshot.now - 60_000);
}

/// Build tools run thousands of short-lived executables. Snapshots are said to
/// be bounded, so an app that is no longer in the history must go too.
#[test]
fn apps_leave_with_their_last_connection() {
    let mut config = EngineConfig::new(Mode::Live);
    config.history_ms = 10_000;
    let mut rig = Rig::with(config, Arc::new(NoGeo));
    for n in 0..300u16 {
        let app = Proc::app(&format!("Short {n}"), 1_000 + u32::from(n));
        rig.tick(&[app.tcp("198.51.100.1", 443, 10_000 + n).get()]);
    }
    let snapshot = rig.engine.snapshot();
    assert!(snapshot.connections.len() <= 12);
    assert!(snapshot.apps.len() <= 12, "{} apps", snapshot.apps.len());
}
