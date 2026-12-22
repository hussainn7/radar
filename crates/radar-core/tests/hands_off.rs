//! The minute that is recorded and what is said about it.

mod common;

use common::*;
use radar_core::Engine;
use radar_fixture::DemoGeo;
use radar_protocol::*;
use std::collections::HashSet;

const MINUTE: u64 = 60_000;

/// An engine that watched for `before` seconds, with `sockets` open.
fn watched(before: u64, sockets: &[Socket]) -> Engine {
    let mut engine = engine();
    run(&mut engine, 0..=before, sockets);
    engine
}

fn run(engine: &mut Engine, seconds: std::ops::RangeInclusive<u64>, sockets: &[Socket]) {
    for second in seconds {
        engine.ingest(&sample(second * 1_000, sockets));
    }
}

fn recap(engine: &Engine) -> Recap {
    match engine.snapshot().hands_off {
        HandsOff::Complete { recap } => recap,
        other => panic!("not complete: {other:?}"),
    }
}

fn countries(hosts: &[u8]) -> u32 {
    let place = |host: &u8| DemoGeo.lookup([192, 0, 2, *host].into());
    let codes = hosts.iter().filter_map(place).map(|p| p.country_code);
    codes.collect::<HashSet<_>>().len() as u32
}

fn is_running(engine: &Engine) -> bool {
    matches!(engine.snapshot().hands_off, HandsOff::Running { .. })
}

#[test]
fn it_lasts_exactly_as_long_as_asked() {
    let mut engine = watched(100, &[]);
    let delta = engine.start_hands_off(MINUTE);
    let running = HandsOff::Running {
        started_at: WALL + 100_000,
        ends_at: WALL + 160_000,
    };
    assert_eq!(delta.hands_off, Some(running));
    run(&mut engine, 101..=159, &[]);
    assert!(is_running(&engine));
    let delta = engine.ingest(&sample(160_000, &[to(1, 1)]));
    assert!(matches!(delta.hands_off, Some(HandsOff::Complete { .. })));
    let recap = recap(&engine);
    assert_eq!(recap.ended_at - recap.started_at, MINUTE);
    assert_eq!(recap.observed_ms, MINUTE);
    assert_eq!(recap.endpoints, 1, "both ends belong to it");
    let delta = engine.ingest(&sample(161_000, &[]));
    assert_eq!(delta.hands_off, None);
}

#[test]
fn a_sample_beyond_the_end_only_ends_it() {
    let mut engine = watched(100, &[to(1, 1)]);
    engine.start_hands_off(MINUTE);
    run(&mut engine, 101..=159, &[to(1, 1)]);
    engine.ingest(&sample(160_400, &[to(1, 1), to(1, 2)]));
    let recap = recap(&engine);
    assert_eq!(since(recap.ended_at), 160_000);
    assert_eq!((recap.endpoints, recap.new_endpoints), (1, 0));
}

#[test]
fn it_counts_what_was_open_at_the_start_and_what_came() {
    let mut engine = watched(98, &[to(1, 1), to(1, 9), to(1, 7)]);
    // 192.0.2.7 ends just before the run, 192.0.2.9 was only seen at its start.
    engine.ingest(&sample(99_000, &[to(1, 1), to(1, 9)]));
    engine.ingest(&sample(100_000, &[to(1, 1), to(1, 9)]));
    engine.start_hands_off(MINUTE);
    let other_port = tcp(1, "192.168.1.7:51111", "192.0.2.2:80");
    let two = [to(1, 1), to(1, 2), other_port, to(2, 1)];
    run(&mut engine, 101..=130, &two);
    // An endpoint known from before the run is not new when it comes back.
    run(&mut engine, 131..=160, &[to(1, 1), to(1, 7)]);
    let recap = recap(&engine);
    assert_eq!(
        recap.apps,
        [
            RecapApp {
                app_id: "app:/Applications/App 1.app".into(),
                name: "App 1".into(),
                endpoints: 4,
                new_endpoints: 1,
                preexisting_endpoints: 2,
                new_connections: 3,
                bytes_in: 0,
                bytes_out: 0,
                countries: countries(&[1, 2, 7, 9]),
            },
            RecapApp {
                app_id: "app:/Applications/App 2.app".into(),
                name: "App 2".into(),
                endpoints: 1,
                new_endpoints: 1,
                preexisting_endpoints: 0,
                new_connections: 1,
                bytes_in: 0,
                bytes_out: 0,
                countries: 1,
            },
        ]
    );
    // 192.0.2.1 is new for App 2 but one endpoint for both apps.
    assert_eq!((recap.endpoints, recap.new_endpoints), (4, 2));
    assert_eq!(recap.preexisting_endpoints, 2);
    assert_eq!(recap.countries, countries(&[1, 2, 7, 9]));
    assert_eq!(
        recap.highlight,
        "Two apps contacted 2 new addresses during this minute."
    );
}

#[test]
fn bytes_are_those_between_the_samples_of_the_run() {
    let mut engine = engine();
    for second in 0..=165 {
        let mut sockets = vec![to(1, 1).bytes(second * 10, second)];
        if (120..=125).contains(&second) {
            sockets.push(to(2, 2).bytes(1_000, 100));
        }
        engine.ingest(&sample(second * 1_000, &sockets));
        if second == 100 {
            engine.start_hands_off(MINUTE);
        }
    }
    let recap = recap(&engine);
    let rows: Vec<_> = recap
        .apps
        .iter()
        .map(|a| (a.bytes_in, a.bytes_out))
        .collect();
    assert_eq!(rows, [(600, 60), (1_000, 100)]);
    assert_eq!((recap.bytes_in, recap.bytes_out), (1_600, 160));
}

#[test]
fn an_owner_found_during_the_run_makes_nothing_new() {
    let mut engine = watched(100, &[to(1, 1).ownerless()]);
    engine.start_hands_off(MINUTE);
    run(&mut engine, 101..=160, &[to(1, 1)]);
    let recap = recap(&engine);
    assert_eq!(recap.apps.len(), 1);
    assert_eq!(recap.apps[0].name, "App 1");
    assert_eq!((recap.preexisting_endpoints, recap.new_endpoints), (1, 0));
}

#[test]
fn equal_apps_are_ranked_by_name() {
    let mut engine = watched(100, &[]);
    engine.start_hands_off(MINUTE);
    let named = |pid, host, app: &str| {
        to(pid, host).path(Some(&format!("/Applications/{app}.app/Contents/MacOS/x")))
    };
    let sockets = [
        named(1, 1, "Quill"),
        named(2, 2, "Cadence"),
        named(3, 3, "Harbor"),
        named(3, 4, "Harbor"),
        tcp(4, "127.0.0.1:50000", "127.0.0.1:80"),
    ];
    run(&mut engine, 101..=160, &sockets);
    let names: Vec<_> = recap(&engine).apps.into_iter().map(|a| a.name).collect();
    assert_eq!(names, ["Harbor", "Cadence", "Quill"]);
}

#[test]
fn a_gap_reduces_what_was_observed() {
    let mut engine = watched(100, &[]);
    engine.start_hands_off(MINUTE);
    run(&mut engine, 101..=110, &[]);
    engine.ingest(&sample(130_000, &[to(1, 1)]));
    run(&mut engine, 131..=160, &[to(1, 1)]);
    let recap = recap(&engine);
    assert_eq!(recap.gaps, [gap(110_000, 130_000, GapReason::Stalled)]);
    assert_eq!(recap.observed_ms, 40_000);
    assert_eq!(
        recap.highlight,
        "App 1 contacted 1 new address in the 40 of 60 seconds that could be observed."
    );
}

#[test]
fn a_gap_over_the_end_counts_only_up_to_it() {
    let mut engine = watched(100, &[]);
    engine.start_hands_off(MINUTE);
    run(&mut engine, 101..=150, &[]);
    engine.ingest(&sample(500_000, &[to(1, 1)]));
    let recap = recap(&engine);
    assert_eq!(recap.observed_ms, 50_000);
    assert_eq!(recap.gaps.len(), 1);
    assert_eq!(recap.endpoints, 0);
}

#[test]
fn nothing_is_called_new_without_history() {
    let mut engine = watched(59, &[to(1, 1)]);
    engine.start_hands_off(MINUTE);
    run(&mut engine, 60..=119, &[to(1, 1), to(1, 2)]);
    assert!(
        recap(&engine)
            .highlight
            .contains("not everything marked new")
    );
    // Time in a gap is not history either.
    let mut engine = watched(20, &[to(1, 1)]);
    run(&mut engine, 100..=130, &[to(1, 1)]);
    engine.start_hands_off(MINUTE);
    run(&mut engine, 131..=190, &[to(1, 1), to(1, 2)]);
    assert!(
        recap(&engine)
            .highlight
            .contains("not everything marked new")
    );
}

#[test]
fn it_waits_for_samples_to_start() {
    let mut engine = engine();
    let delta = engine.start_hands_off(MINUTE);
    assert_eq!(delta.hands_off, Some(HandsOff::Idle));
    let delta = engine.ingest(&sample(0, &[to(1, 1)]));
    let running = |start: u64| {
        Some(HandsOff::Running {
            started_at: WALL + start,
            ends_at: WALL + start + MINUTE,
        })
    };
    assert_eq!(delta.hands_off, running(0));
    engine.reset_hands_off();
    engine.set_phase(Phase::Stalled);
    engine.start_hands_off(MINUTE);
    assert!(!is_running(&engine));
    let delta = engine.ingest(&sample(30_000, &[to(1, 1)]));
    assert_eq!(delta.hands_off, running(30_000));
}

#[test]
fn it_can_be_cancelled_dismissed_and_repeated() {
    let mut engine = watched(100, &[]);
    engine.start_hands_off(MINUTE);
    assert_eq!(engine.reset_hands_off().hands_off, Some(HandsOff::Idle));
    run(&mut engine, 101..=170, &[]);
    assert_eq!(engine.snapshot().hands_off, HandsOff::Idle);
    engine.start_hands_off(MINUTE);
    engine.ingest(&sample(171_000, &[]));
    engine.start_hands_off(MINUTE);
    run(&mut engine, 172..=231, &[to(1, 1)]);
    assert_eq!(since(recap(&engine).started_at), 171_000);
    engine.reset_hands_off();
    assert_eq!(engine.snapshot().hands_off, HandsOff::Idle);
}

#[test]
fn a_displayed_run_outlives_the_window() {
    let mut engine = engine_with(|c| c.history_ms = 100_000);
    run(&mut engine, 0..=100, &[]);
    engine.start_hands_off(MINUTE);
    run(&mut engine, 101..=110, &[to(1, 1)]);
    run(&mut engine, 120..=155, &[to(1, 2)]);
    run(&mut engine, 156..=170, &[to(1, 3)]);
    // Only seen after the run, so it goes with the window.
    run(&mut engine, 171..=180, &[to(1, 3), to(1, 4)]);
    run(&mut engine, 181..=400, &[]);
    let hosts = |engine: &Engine| {
        let all = engine.snapshot().connections;
        let hosts = all.iter().filter_map(|r| r.remote_ip.clone());
        hosts.collect::<Vec<_>>()
    };
    assert_eq!(hosts(&engine), ["192.0.2.1", "192.0.2.2", "192.0.2.3"]);
    assert_eq!(engine.snapshot().gaps.len(), 1);
    engine.reset_hands_off();
    let delta = engine.ingest(&sample(401_000, &[]));
    assert_eq!(delta.evicted.len(), 3);
    assert_eq!(engine.snapshot().gaps, []);
}

#[test]
fn counts_are_a_minimum_if_there_was_no_room_for_a_socket() {
    let all = |hosts: std::ops::RangeInclusive<u8>| -> Vec<Socket> {
        hosts.map(|host| to(1, host)).collect()
    };
    // Whether there was room at the start of the run, and later.
    for (first, later, truncated) in [(10, 10, false), (10, 11, true), (11, 10, true)] {
        let mut engine = engine_with(|c| c.max_records = 10);
        run(&mut engine, 0..=100, &all(1..=first));
        engine.start_hands_off(MINUTE);
        run(&mut engine, 101..=160, &all(1..=later));
        let recap = recap(&engine);
        assert_eq!(recap.endpoints, 10, "{first} {later}");
        assert_eq!(recap.truncated, truncated, "{first} {later}");
        assert_eq!(recap.highlight.ends_with("is a minimum."), truncated);
    }
    // One that comes after the end changes nothing.
    let mut engine = engine_with(|c| c.max_records = 10);
    run(&mut engine, 0..=100, &all(1..=10));
    engine.start_hands_off(MINUTE);
    run(&mut engine, 101..=159, &all(1..=10));
    engine.ingest(&sample(160_500, &all(1..=11)));
    assert!(!recap(&engine).truncated);
}

#[test]
fn pinned_records_are_limited_too() {
    let mut engine = engine_with(|c| c.max_records = 10);
    run(&mut engine, 0..=100, &[]);
    engine.start_hands_off(MINUTE);
    for second in 101..=160_u8 {
        engine.ingest(&sample(u64::from(second) * 1_000, &[to(1, second)]));
        assert!(engine.snapshot().connections.len() <= 10);
    }
    assert!(recap(&engine).truncated);
    assert!(recap(&engine).highlight.ends_with("is a minimum."));
    // Later traffic may push out half of what is shown, not more.
    for second in 161..=200_u8 {
        engine.ingest(&sample(u64::from(second) * 1_000, &[to(1, second)]));
    }
    let kept = engine.snapshot().connections;
    let of_run = kept.iter().filter(|r| since(r.first_seen) <= 160_000);
    assert_eq!(of_run.count(), 5);
}
