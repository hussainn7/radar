//! Counts and bytes per five seconds.

mod common;

use common::*;
use proptest::prelude::*;
use radar_core::{Engine, MAX_BUCKETS, MAX_GROUPS};
use radar_fixture::DemoGeo;
use radar_protocol::*;
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;

/// Start in seconds, observed milliseconds, bytes in, bytes out.
fn traffic(engine: &Engine) -> Vec<(i64, u64, u64, u64)> {
    let buckets = engine.snapshot().activity;
    let row = |b: &ActivityBucket| {
        assert_eq!(b.duration_ms, 5_000);
        (
            since(b.start) / 1_000,
            b.observed_ms,
            b.bytes_in,
            b.bytes_out,
        )
    };
    buckets.iter().map(row).collect()
}

fn newest(engine: &Engine) -> ActivityBucket {
    let buckets = engine.snapshot().activity;
    buckets.into_iter().next_back().expect("a bucket")
}

fn sums(buckets: &[ActivityBucket]) -> (u64, u64) {
    buckets.iter().fold((0, 0), |(bytes_in, bytes_out), b| {
        (bytes_in + b.bytes_in, bytes_out + b.bytes_out)
    })
}

fn company(host: u8) -> String {
    let name = DemoGeo.company([192, 0, 2, host].into());
    name.expect("a demo company")
}

fn country(host: u8) -> String {
    let place = DemoGeo.lookup([192, 0, 2, host].into());
    place.and_then(|p| p.country_code).expect("a demo country")
}

#[test]
fn growth_belongs_to_the_time_between_two_samples() {
    let mut engine = engine();
    for second in 0..=11 {
        let bytes = 7_000 + second * 100;
        engine.ingest(&sample(second * 1_000, &[to(1, 1).bytes(bytes, second)]));
    }
    // The 7,000 bytes from before the first sample are nobody's.
    let expected = [(0, 5_000, 500, 5), (5, 5_000, 500, 5), (10, 1_000, 100, 1)];
    assert_eq!(traffic(&engine), expected);
}

#[test]
fn growth_across_two_buckets_is_split_by_time() {
    let mut engine = engine();
    engine.ingest(&sample(3_000, &[to(1, 1).bytes(0, 0)]));
    engine.ingest(&sample(4_600, &[to(1, 1).bytes(10, 0)]));
    engine.ingest(&sample(5_600, &[to(1, 1).bytes(1_010, 5)]));
    // The last second lies in the first bucket for 400 ms.
    assert_eq!(traffic(&engine), [(0, 2_000, 410, 2), (5, 600, 600, 3)]);
}

#[test]
fn a_new_connection_brings_its_first_bytes_and_a_preexisting_one_does_not() {
    let mut engine = engine();
    engine.ingest(&sample(4_500, &[to(1, 1).bytes(900, 90)]));
    let sockets = [to(1, 1).bytes(900, 90), to(2, 2).bytes(300, 30)];
    engine.ingest(&sample(5_500, &sockets));
    // It opened within the second before, half of which is in each bucket.
    assert_eq!(traffic(&engine), [(0, 500, 150, 15), (5, 500, 150, 15)]);
    let buckets = engine.snapshot().activity;
    let row = |bucket: &ActivityBucket| {
        let app = &bucket.apps[0];
        assert_eq!(app.key, "app:/Applications/App 2.app");
        (app.bytes_in, app.new_connections, app.open_connections)
    };
    assert_eq!(row(&buckets[0]), (150, 0, 0));
    assert_eq!(row(&buckets[1]), (150, 1, 1));
}

#[test]
fn counters_of_a_new_connection_may_come_late() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[]));
    engine.ingest(&sample(1_000, &[to(1, 1)]));
    engine.ingest(&sample(2_000, &[to(1, 1).bytes(70, 7)]));
    assert_eq!(traffic(&engine), [(0, 2_000, 70, 7)]);
    // Those of a preexisting one start at an unknown amount.
    let mut engine = common::engine();
    engine.ingest(&sample(0, &[to(1, 1)]));
    engine.ingest(&sample(1_000, &[to(1, 1).bytes(70, 7)]));
    engine.ingest(&sample(2_000, &[to(1, 1).bytes(75, 8)]));
    assert_eq!(traffic(&engine), [(0, 2_000, 5, 1)]);
}

#[test]
fn a_socket_passed_to_another_process_is_not_counted_again() {
    for (kind, listed) in [("tcp", to(1, 1)), ("udp", to(1, 1).udp())] {
        let of = |pid: u32, bytes| {
            let mut socket = listed.clone().bytes(bytes, 0);
            socket.0.process = to(pid, 1).0.process;
            socket
        };
        let mut engine = engine();
        engine.ingest(&sample(0, &[of(1, 5_000)]));
        engine.ingest(&sample(1_000, &[of(1, 5_100)]));
        engine.ingest(&sample(2_000, &[of(2, 5_200)]));
        engine.ingest(&sample(3_000, &[of(2, 5_207)]));
        // The 100 bytes around the change are left out, because it may just as
        // well be another socket.
        assert_eq!(traffic(&engine), [(0, 3_000, 107, 0)], "{kind}");
        // Two processes that share a new socket report the same bytes.
        engine.ingest(&sample(4_000, &[]));
        engine.ingest(&sample(5_000, &[]));
        engine.ingest(&sample(6_000, &[of(3, 40), of(4, 40)]));
        assert_eq!(traffic(&engine)[1], (5, 1_000, 40, 0), "{kind}");
    }
}

#[test]
fn nothing_is_counted_after_a_reset() {
    let mut engine = engine();
    for (second, bytes) in [(0, 0), (1, 500), (2, 20), (3, 4_000)] {
        engine.ingest(&sample(second * 1_000, &[to(1, 1).bytes(bytes, bytes)]));
    }
    assert_eq!(traffic(&engine), [(0, 3_000, 500, 500)]);
}

#[test]
fn a_gap_is_neither_observed_nor_filled() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1).bytes(0, 0), to(1, 2).bytes(0, 0)]));
    engine.ingest(&sample(1_000, &[to(1, 1).bytes(10, 0)]));
    let late = [to(1, 1).bytes(9_000, 0), to(1, 3).bytes(800, 0)];
    engine.ingest(&sample(21_000, &late));
    assert_eq!(traffic(&engine), [(0, 1_000, 10, 0), (20, 0, 0, 0)]);
    assert_eq!(newest(&engine).new_connections, 0, "it may be older");
    assert_eq!(newest(&engine).open_connections, 2);
    engine.ingest(&sample(22_000, &[to(1, 1).bytes(9_003, 0)]));
    assert_eq!(traffic(&engine)[1], (20, 1_000, 3, 0));
}

#[test]
fn growth_that_spans_a_gap_is_dropped_even_if_it_shows_later() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1).bytes(0, 0)]));
    engine.ingest(&sample(20_000, &[to(1, 1)]));
    engine.ingest(&sample(21_000, &[to(1, 1).bytes(5_000, 0)]));
    engine.ingest(&sample(22_000, &[to(1, 1).bytes(5_001, 0)]));
    assert_eq!(traffic(&engine)[1], (20, 2_000, 1, 0));
}

#[test]
fn it_counts_connections_and_endpoints() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1)]));
    let other_port = tcp(1, "192.168.1.7:51111", "192.0.2.1:80");
    let loopback = tcp(1, "127.0.0.1:51112", "127.0.0.1:80").bytes(5, 5);
    engine.ingest(&sample(
        1_000,
        &[to(1, 1), other_port, to(2, 1), to(2, 2), loopback],
    ));
    engine.ingest(&sample(2_000, &[to(2, 3)]));
    let bucket = newest(&engine);
    assert_eq!(bucket.open_connections, 4, "the most at once");
    assert_eq!(bucket.new_connections, 4);
    assert_eq!(bucket.endpoints, 3, "each once");
    assert_eq!((bucket.bytes_in, bucket.bytes_out), (0, 0));
    let app = |pid: u32| {
        let key = format!("app:/Applications/App {pid}.app");
        let row = bucket.apps.iter().find(|a| a.key == key).expect("listed");
        (row.open_connections, row.new_connections, row.endpoints)
    };
    assert_eq!(app(1), (2, 1, 1));
    assert_eq!(app(2), (2, 3, 3));
    let expected: BTreeSet<String> = [1, 2, 3].map(country).into();
    let listed: BTreeSet<String> = bucket.countries.into_iter().map(|c| c.key).collect();
    assert_eq!(listed, expected);
    let expected: BTreeSet<String> = [1, 2, 3].map(company).into();
    let listed: BTreeSet<String> = bucket.companies.into_iter().map(|c| c.key).collect();
    assert_eq!(listed, expected);
}

#[test]
fn an_owner_found_later_gets_what_follows() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1).ownerless().bytes(0, 0)]));
    engine.ingest(&sample(1_000, &[to(1, 1).ownerless().bytes(10, 0)]));
    engine.start_hands_off(10_000);
    engine.ingest(&sample(2_000, &[to(1, 1).ownerless().bytes(30, 0)]));
    engine.ingest(&sample(3_000, &[to(1, 1).bytes(70, 0)]));
    let apps = newest(&engine).apps;
    let rows: Vec<_> = apps.iter().map(|a| (&*a.key, a.bytes_in)).collect();
    let named = "app:/Applications/App 1.app";
    assert_eq!(rows, [(named, 40), ("unattributed", 30)]);
    // The recap is written afterwards and knows better.
    engine.ingest(&sample(5_000, &[to(1, 1).bytes(70, 0)]));
    for second in 6..=11 {
        engine.ingest(&sample(second * 1_000, &[]));
    }
    let HandsOff::Complete { recap } = engine.snapshot().hands_off else {
        panic!("still running");
    };
    let rows: Vec<_> = recap
        .apps
        .iter()
        .map(|a| (&*a.app_id, a.bytes_in))
        .collect();
    assert_eq!(rows, [(named, 60)]);
    assert_eq!(recap.bytes_in, 60);
}

#[test]
fn rows_are_capped_and_totals_are_not() {
    let sockets = |bytes: u64| -> Vec<Socket> {
        (1..=40)
            .map(|n| to(u32::from(n), n).bytes(bytes * u64::from(n), 0))
            .collect()
    };
    let mut engine = engine();
    engine.ingest(&sample(0, &sockets(0)));
    engine.ingest(&sample(1_000, &sockets(10)));
    let bucket = newest(&engine);
    assert_eq!(bucket.apps.len(), MAX_GROUPS);
    assert_eq!(bucket.apps[0].key, "app:/Applications/App 40.app");
    assert!(bucket.apps.is_sorted_by_key(|a| u64::MAX - a.bytes_in));
    assert_eq!(bucket.bytes_in, 10 * (1..=40).sum::<u64>());
    assert_eq!((bucket.open_connections, bucket.endpoints), (40, 40));
}

#[test]
fn half_an_hour_is_kept() {
    let mut engine = engine();
    let mut folded = engine.snapshot();
    for second in 0..=2_000 {
        let delta = engine.ingest(&sample(second * 1_000, &[]));
        assert!(delta.activity.len() <= 2);
        fold(&mut folded, &delta);
    }
    let kept = engine.snapshot().activity;
    assert_eq!(kept.len(), MAX_BUCKETS);
    assert_eq!(since(kept[0].start), 2_000_000 - 359 * 5_000);
    assert_eq!(folded.activity, kept);
    // After a long gap everything before it is too old.
    engine.ingest(&sample(10_000_000, &[]));
    assert_eq!(engine.snapshot().activity.len(), 1);
}

#[test]
fn clearing_forgets_it_and_counting_goes_on() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1).bytes(0, 0)]));
    engine.ingest(&sample(1_000, &[to(1, 1).bytes(50, 0)]));
    engine.clear_history();
    assert_eq!(engine.snapshot().activity, []);
    engine.ingest(&sample(2_000, &[to(1, 1).bytes(60, 0)]));
    let bucket = newest(&engine);
    assert_eq!((bucket.observed_ms, bucket.bytes_in), (1_000, 10));
    assert_eq!((bucket.open_connections, bucket.endpoints), (1, 1));
}

#[test]
fn a_new_location_database_counts_from_then_on() {
    let mut engine = engine();
    engine.set_geo(Arc::new(NoGeo));
    engine.ingest(&sample(0, &[to(1, 1)]));
    assert_eq!(newest(&engine).countries, []);
    engine.set_geo(Arc::new(DemoGeo));
    engine.ingest(&sample(1_000, &[to(1, 1)]));
    let countries = newest(&engine).countries;
    assert_eq!(countries.len(), 1);
    assert_eq!(countries[0].key, country(1));
    assert_eq!(countries[0].endpoints, 1);
    assert_eq!(newest(&engine).companies[0].key, company(1));
    let shown = engine.snapshot().connections;
    assert_eq!(shown[0].company.as_deref(), Some(company(1).as_str()));
}

#[test]
fn the_window_can_be_widened() {
    let mut engine = engine();
    engine.set_history_window(3 * 60 * 60 * 1_000);
    engine.ingest(&sample(0, &[to(1, 1)]));
    engine.ingest(&sample(1_000, &[]));
    engine.ingest(&sample(2 * 60 * 60 * 1_000, &[]));
    assert_eq!(engine.snapshot().connections.len(), 1);
    engine.set_history_window(60 * 60 * 1_000);
    let delta = engine.ingest(&sample(2 * 60 * 60 * 1_000 + 1_000, &[]));
    assert_eq!(delta.evicted.len(), 1);
    assert_eq!(since(delta.history_start), 60 * 60 * 1_000 + 1_000);
}

/// Per host: absent, or how much its counters grew.
type Growth = Vec<Option<(u32, u32)>>;

proptest! {
    #![proptest_config(ProptestConfig { cases: 200, failure_persistence: None, ..ProptestConfig::default() })]

    /// Without gaps and limits every byte that a counter shows is in exactly
    /// one bucket, and in the recap if it was transferred during the run.
    #[test]
    fn totals_equal_the_growth_of_the_counters(
        steps in prop::collection::vec(
            (300..2_400_u64, prop::collection::vec(prop::option::weighted(0.8, (0..90_000_u32, 0..900_u32)), 6)),
            1..60,
        ),
        run_at in 0..30_usize,
    ) {
        let mut engine = engine();
        let mut at = 0;
        let mut counters: HashMap<usize, (u64, u64)> = HashMap::new();
        let mut expected = (0, 0);
        let mut in_run = (0, 0);
        let mut ends_at = 0;
        for (n, (elapsed, growth)) in steps.iter().enumerate() {
            at += elapsed;
            let sockets = grow(&mut counters, growth);
            engine.ingest(&sample(at, &sockets));
            if n > 0 {
                let (received, sent) = total(growth);
                expected = (expected.0 + received, expected.1 + sent);
                if n > run_at && at <= ends_at {
                    in_run = (in_run.0 + received, in_run.1 + sent);
                }
            }
            if n == run_at {
                engine.start_hands_off(20_000);
                ends_at = at + 20_000;
            }
        }
        let snapshot = engine.snapshot();
        prop_assert_eq!(sums(&snapshot.activity), expected);
        for bucket in &snapshot.activity {
            for groups in [&bucket.apps, &bucket.countries] {
                let sum: u64 = groups.iter().map(|g| g.bytes_in).sum();
                prop_assert_eq!(sum, bucket.bytes_in);
            }
        }
        let observed: u64 = snapshot.activity.iter().map(|b| b.observed_ms).sum();
        prop_assert_eq!(observed, at - steps[0].0);
        if let HandsOff::Complete { recap } = snapshot.hands_off {
            prop_assert_eq!((recap.bytes_in, recap.bytes_out), in_run);
            prop_assert_eq!(recap.apps.iter().map(|a| a.bytes_in).sum::<u64>(), in_run.0);
        }
    }
}

fn grow(counters: &mut HashMap<usize, (u64, u64)>, growth: &Growth) -> Vec<Socket> {
    let mut sockets = Vec::new();
    for (host, growth) in growth.iter().enumerate() {
        let Some((received, sent)) = growth else {
            counters.remove(&host);
            continue;
        };
        let counter = counters.entry(host).or_default();
        counter.0 += u64::from(*received);
        counter.1 += u64::from(*sent);
        let pid = host as u32 % 3 + 1;
        sockets.push(to(pid, host as u8 + 1).bytes(counter.0, counter.1));
    }
    sockets
}

fn total(growth: &Growth) -> (u64, u64) {
    growth.iter().flatten().fold((0, 0), |sum, bytes| {
        (sum.0 + u64::from(bytes.0), sum.1 + u64::from(bytes.1))
    })
}
