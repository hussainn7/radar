//! Clocks, gaps and limits.

mod common;

use common::*;
use radar_core::MAX_GAPS;
use radar_protocol::*;

#[test]
fn a_silence_while_awake_is_a_stall() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1), to(1, 2)]));
    let delta = engine.ingest(&sample(2_500, &[to(1, 1), to(1, 2)]));
    assert_eq!(delta.gaps, [], "one late sample is no gap");
    let delta = engine.ingest(&sample(5_001, &[to(1, 1), to(1, 3)]));
    assert_eq!(delta.gaps, [gap(2_500, 5_001, GapReason::Stalled)]);
    let all = engine.snapshot().connections;
    assert_eq!(all[0].ended, None, "seen on both sides");
    assert_eq!(ending(&all[1]), Some((2_500, 5_001)));
    assert!(all[2].preexisting, "opened at some time in the gap");
    engine.ingest(&sample(6_000, &[to(1, 4)]));
    assert!(!engine.snapshot().connections[3].preexisting);
}

#[test]
fn sleep_is_told_apart_by_the_clocks() {
    for (awake, reason) in [
        (2_000, GapReason::Sleep),
        (29_000, GapReason::Sleep),
        (30_000, GapReason::Stalled),
        (60_000, GapReason::Stalled),
        // An awake clock that ran more than the other is no sleep either.
        (99_000, GapReason::Stalled),
    ] {
        let mut engine = engine();
        engine.ingest(&sample(0, &[]));
        let mut next = sample(60_000, &[to(1, 1)]);
        next.seq = 1;
        next.time.awake_ms = 3_000 + awake;
        let delta = engine.ingest(&next);
        assert_eq!(delta.gaps, [gap(0, 60_000, reason)], "awake {awake}");
        assert!(delta.connections[0].preexisting);
        assert_eq!(delta.status.dropped_samples, 0);
    }
}

#[test]
fn not_collecting_opens_a_gap_however_short() {
    let mut engine = engine();
    engine.note_not_collecting();
    assert_eq!(engine.ingest(&sample(0, &[])).gaps, [], "nothing before it");
    engine.note_not_collecting();
    let delta = engine.ingest(&sample(900, &[to(1, 1)]));
    assert_eq!(delta.gaps, [gap(0, 900, GapReason::NotCollecting)]);
    assert!(delta.connections[0].preexisting);
    assert_eq!(engine.ingest(&sample(1_900, &[])).gaps, []);
}

#[test]
fn a_collector_that_starts_over_is_followed_after_a_pause() {
    let mut engine = engine();
    engine.ingest(&sample(50_000, &[]));
    engine.note_not_collecting();
    let mut restarted = sample(60_000, &[]);
    restarted.seq = 0;
    restarted.time.continuous_ms = 7;
    let delta = engine.ingest(&restarted);
    assert_eq!(delta.gaps, [gap(50_000, 60_000, GapReason::NotCollecting)]);
    assert_eq!(delta.status.dropped_samples, 0);
    restarted.time.continuous_ms = 1_007;
    restarted.time.wall_ms = 5;
    assert_eq!(since(engine.ingest(&restarted).now), 61_000);
}

#[test]
fn dropped_samples_are_counted() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[]));
    engine.ingest(&sample(2_000, &[]));
    let delta = engine.ingest(&sample(9_000, &[]));
    assert_eq!(delta.status.dropped_samples, 1 + 6);
}

#[test]
fn engine_time_ignores_changes_of_the_wall_clock() {
    let mut engine = engine();
    for (at, wall) in [
        (0, WALL),
        (1_000, WALL - 3_600_000),
        (2_000, 0),
        (3_000, u64::MAX),
    ] {
        let mut next = sample(at, &[to(1, 1)]);
        next.time.wall_ms = wall;
        let delta = engine.ingest(&next);
        assert_eq!(since(delta.now), at as i64);
        assert_eq!(delta.gaps, []);
    }
    assert_eq!(only(&engine).ended, None);
}

#[test]
fn late_and_repeated_samples_are_ignored() {
    let mut engine = engine();
    engine.ingest(&sample(5_000, &[to(1, 1)]));
    let before = engine.snapshot();
    for at in [5_000, 4_000, 0] {
        let delta = engine.ingest(&sample(at, &[]));
        assert_eq!(delta.connections, []);
        assert_eq!(delta.now, before.now);
    }
    let mut early = sample(0, &[]);
    early.time = SampleTime {
        wall_ms: 0,
        continuous_ms: 0,
        awake_ms: 0,
    };
    engine.ingest(&early);
    let after = engine.snapshot();
    assert_eq!(after.connections, before.connections);
    assert_eq!(after.seq, before.seq + 4);
}

#[test]
fn extreme_clocks_do_not_overflow() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1)]));
    let mut last = sample(1_000, &[]);
    last.seq = u64::MAX;
    last.time = SampleTime {
        wall_ms: u64::MAX,
        continuous_ms: u64::MAX,
        awake_ms: u64::MAX,
    };
    engine.ingest(&last);
    engine.start_hands_off(u64::MAX);
    engine.ingest(&last);
    assert!(engine.now() > WALL);
}

#[test]
fn history_is_a_rolling_window() {
    let mut engine = engine_with(|c| c.history_ms = 10_000);
    engine.ingest(&sample(0, &[to(1, 1), to(1, 2)]));
    for second in 1..=11 {
        engine.ingest(&sample(second * 1_000, &[to(1, 2)]));
    }
    let snapshot = engine.snapshot();
    assert_eq!(since(snapshot.history_start), 1_000);
    assert_eq!(snapshot.connections.len(), 2, "ended at the window's edge");
    let delta = engine.ingest(&sample(12_000, &[to(1, 2)]));
    assert_eq!(delta.evicted, [1]);
    assert_eq!(only(&engine).id, 2, "open connections stay");
}

#[test]
fn the_record_limit_holds_and_the_history_start_admits_it() {
    let mut engine = engine_with(|c| c.max_records = 4);
    for second in 0..10_u8 {
        let delta = engine.ingest(&sample(
            u64::from(second) * 1_000,
            &[to(1, 200), to(1, second)],
        ));
        assert!(engine.snapshot().connections.len() <= 4);
        if second == 3 {
            assert_eq!(delta.evicted, [2], "the oldest ended goes first");
            assert_eq!(since(delta.history_start), 1_000);
        }
    }
    let snapshot = engine.snapshot();
    assert_eq!(snapshot.connections[0].id, 1, "the open one stays");
    assert_eq!(snapshot.apps.len(), 1);
    assert!(snapshot.places.len() <= 4);
}

#[test]
fn open_connections_beyond_the_limit_are_counted_but_not_kept() {
    let mut engine = engine_with(|c| c.max_records = 3);
    let five: Vec<_> = (1..=5).map(|host| to(1, host)).collect();
    engine.ingest(&sample(0, &[]));
    for second in 1..4 {
        let delta = engine.ingest(&sample(second * 1_000, &five));
        assert_eq!(engine.snapshot().connections.len(), 3);
        assert_eq!(engine.untracked_connections(), 2);
        assert_eq!(delta.status.active_connections, 5);
    }
    // When room appears they join, and it is known that they are not new.
    engine.ingest(&sample(4_000, &five[2..]));
    let snapshot = engine.snapshot();
    assert_eq!(engine.untracked_connections(), 0);
    let joined: Vec<_> = snapshot
        .connections
        .iter()
        .filter(|r| r.ended.is_none())
        .map(|r| (r.remote_ip.as_deref(), r.preexisting))
        .collect();
    assert_eq!(
        joined,
        [
            (Some("192.0.2.3"), false),
            (Some("192.0.2.4"), true),
            (Some("192.0.2.5"), true)
        ]
    );
}

#[test]
fn a_full_replacement_fits_because_endings_come_first() {
    let mut engine = engine_with(|c| c.max_records = 3);
    let hosts = |range: std::ops::Range<u8>| range.map(|h| to(1, h)).collect::<Vec<_>>();
    engine.ingest(&sample(0, &hosts(0..3)));
    let delta = engine.ingest(&sample(1_000, &hosts(10..13)));
    assert_eq!(engine.untracked_connections(), 0);
    assert_eq!(delta.evicted, [1, 2, 3]);
    assert_eq!(delta.status.active_connections, 3);
}

#[test]
fn gaps_are_limited() {
    let mut engine = engine_with(|c| c.history_ms = u64::MAX);
    for n in 0..=MAX_GAPS as u64 + 5 {
        engine.ingest(&sample(n * 10_000, &[]));
    }
    let snapshot = engine.snapshot();
    assert_eq!(snapshot.gaps.len(), MAX_GAPS);
    assert_eq!(snapshot.history_start, snapshot.gaps[0].start);
}

#[test]
fn clearing_keeps_only_what_is_open() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1), to(2, 2)]));
    engine.ingest(&sample(9_000, &[to(2, 2)]));
    engine.start_hands_off(60_000);
    engine.clear_history();
    let snapshot = engine.snapshot();
    assert_eq!(snapshot.connections.len(), 1);
    assert_eq!(snapshot.apps.len(), 1);
    assert_eq!(snapshot.gaps, []);
    assert_eq!(snapshot.hands_off, HandsOff::Idle);
    assert_eq!(since(snapshot.history_start), 9_000);
    let delta = engine.ingest(&sample(10_000, &[to(2, 2)]));
    assert_eq!(delta.gaps, []);
    assert_eq!(delta.connections, []);
}

#[test]
fn a_new_database_places_the_history_again() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1), to(1, 2)]));
    engine.ingest(&sample(1_000, &[to(1, 2)]));
    let before = engine.snapshot();
    engine.set_geo(std::sync::Arc::new(NoGeo));
    let without = engine.snapshot();
    assert_eq!(without.places, []);
    assert!(without.connections.iter().all(|r| r.place_id.is_none()));
    assert_eq!(without.status.geo, GeoStatus::Missing);
    engine.set_geo(std::sync::Arc::new(radar_fixture::DemoGeo));
    assert_eq!(engine.snapshot(), before);
}
