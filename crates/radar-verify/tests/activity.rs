//! The activity series: traffic and connections in short, fixed stretches.
//! The length of a bucket is not specified, so no test depends on it.

use radar_core::EngineConfig;
use radar_protocol::{
    ActivityBucket, GeoLookup, GeoStatus, GroupActivity, Mode, Place, PlacePrecision,
};
use radar_verify::{Proc, Rig, Sock, T0};
use std::net::{IpAddr, Ipv4Addr};
use std::sync::Arc;

const MINUTE: u64 = 60_000;

fn activity(rig: &Rig) -> Vec<ActivityBucket> {
    rig.engine.snapshot().activity
}

/// Bytes in and out over the whole series.
fn bytes(rig: &Rig) -> (u64, u64) {
    activity(rig)
        .iter()
        .fold((0, 0), |(i, o), b| (i + b.bytes_in, o + b.bytes_out))
}

fn new_connections(rig: &Rig) -> u32 {
    activity(rig).iter().map(|b| b.new_connections).sum()
}

fn observed(rig: &Rig) -> u64 {
    activity(rig).iter().map(|b| b.observed_ms).sum()
}

fn group<'a>(groups: &'a [GroupActivity], key: &str) -> &'a GroupActivity {
    let mut found = groups.iter().filter(|g| g.key == key);
    let first = found.next().unwrap_or_else(|| panic!("no {key}"));
    assert!(found.next().is_none(), "{key} is listed twice");
    first
}

/// Two places in country AA, one in BB and one without a country. Addresses for
/// documentation have no place, so these are from the AS112 project.
struct TwoCountries;

impl GeoLookup for TwoCountries {
    fn lookup(&self, ip: IpAddr) -> Option<Place> {
        let IpAddr::V4(ip) = ip else { return None };
        let (id, country) = match ip.octets() {
            [192, 175, 48, 200..=255] => ("nowhere", None),
            [192, 175, 48, 0..=99] => ("a-west", Some("AA")),
            [192, 175, 48, _] => ("a-east", Some("AA")),
            [192, 31, 196, _] => ("b", Some("BB")),
            _ => return None,
        };
        Some(Place {
            id: id.into(),
            label: id.into(),
            country_code: country.map(Into::into),
            lat: 1.0,
            lon: 2.0,
            precision: PlacePrecision::Region,
        })
    }

    fn status(&self) -> GeoStatus {
        GeoStatus::Missing
    }
}

fn placed() -> Rig {
    Rig::with(EngineConfig::new(Mode::Live), Arc::new(TwoCountries))
}

#[test]
fn bytes_are_what_was_added_between_samples() {
    let app = Proc::app("Alpha", 101);
    let old = app.tcp("198.51.100.1", 1, 50_001);
    let new = app.tcp("198.51.100.2", 2, 50_002);
    let mut rig = Rig::live();
    // 5,000 were carried before anyone looked, at some unknown time.
    rig.tick(&[old.clone().bytes(5_000, 700).get()]);
    assert_eq!(bytes(&rig), (0, 0));
    rig.tick(&[old.clone().bytes(6_000, 900).get()]);
    assert_eq!(bytes(&rig), (1_000, 200));
    // The new one was not there a second ago, so all it has is from since then.
    rig.tick(&[
        old.clone().bytes(6_500, 900).get(),
        new.clone().bytes(800, 100).get(),
    ]);
    assert_eq!(bytes(&rig), (2_300, 300));
    rig.tick(&[
        old.bytes(6_500, 900).get(),
        new.clone().bytes(1_000, 150).get(),
    ]);
    assert_eq!(bytes(&rig), (2_500, 350));
    rig.tick(&[]);
    assert_eq!(bytes(&rig), (2_500, 350));
}

#[test]
fn a_reset_counter_adds_nothing_from_then_on() {
    let app = Proc::app("Alpha", 101);
    let socket = app.tcp("198.51.100.1", 1, 50_001);
    let mut rig = Rig::live();
    for value in [1_000, 1_500, 200, 900, 5_000] {
        rig.tick(&[socket.clone().bytes(value, 0).get()]);
    }
    assert_eq!(bytes(&rig), (500, 0));
}

#[test]
fn a_sample_without_counters_never_adds_too_much() {
    let app = Proc::app("Alpha", 101);
    let socket = app.tcp("198.51.100.1", 1, 50_001);
    let mut rig = Rig::live();
    rig.tick(&[socket.clone().bytes(1_000, 0).get()]);
    rig.tick(&[socket.clone().get()]);
    rig.tick(&[socket.bytes(1_800, 0).get()]);
    let (received, _) = bytes(&rig);
    assert!(received == 0 || received == 800, "{received}");
}

/// When a process forks and ends, its child keeps the socket. nettop then lists
/// the same socket with the same total under another PID. That is not new
/// traffic. If it is another socket after all, counting less is still true.
#[test]
fn a_socket_that_changes_hands_is_not_counted_again() {
    let first = Proc::app("Alpha", 101).started_at(1_000);
    let second = Proc::app("Alpha", 102).started_at(900_000);
    let at = |p: &Proc, n| p.tcp("198.51.100.1", 443, 50_001).bytes(n, 0).get();
    let mut rig = Rig::live();
    rig.tick(&[at(&first, 5_000_000)]);
    rig.tick(&[at(&first, 5_001_000)]);
    rig.tick(&[at(&second, 5_002_000)]);
    rig.tick(&[at(&second, 5_003_000)]);
    let (received, _) = bytes(&rig);
    assert!(received <= 3_000, "{received} of at most 3,000");
}

#[test]
fn nothing_is_attributed_to_a_gap() {
    let app = Proc::app("Alpha", 101);
    let old = app.tcp("198.51.100.1", 1, 50_001);
    let found = app.tcp("198.51.100.2", 2, 50_002);
    let mut rig = Rig::live();
    rig.tick(&[old.clone().bytes(1_000, 0).get()]);
    rig.tick(&[old.clone().bytes(1_100, 0).get()]);
    let asleep = T0 + 1_000;
    let awake = asleep + 10 * MINUTE;
    rig.after_sleep(
        10 * MINUTE,
        &[
            old.clone().bytes(9_000, 0).get(),
            found.clone().bytes(50, 0).get(),
        ],
    );
    assert_eq!(bytes(&rig), (100, 0));
    // The one found afterwards began at an unknown time.
    assert_eq!(new_connections(&rig), 0);
    rig.tick(&[old.bytes(9_007, 0).get(), found.bytes(50, 0).get()]);
    assert_eq!(bytes(&rig), (107, 0));

    assert_eq!(observed(&rig), 2_000);
    for bucket in activity(&rig) {
        let end = bucket.start + bucket.duration_ms;
        assert!(
            bucket.start <= asleep || end >= awake,
            "a bucket at {} lies in the gap",
            bucket.start
        );
    }
}

#[test]
fn lost_samples_are_a_gap_too() {
    let app = Proc::app("Alpha", 101);
    let socket = app.tcp("198.51.100.1", 1, 50_001);
    let mut rig = Rig::live();
    rig.tick(&[socket.clone().bytes(0, 0).get()]);
    rig.after(MINUTE, &[socket.bytes(6_000, 0).get()]);
    assert_eq!(rig.engine.snapshot().gaps.len(), 1);
    assert_eq!((bytes(&rig), observed(&rig)), ((0, 0), 0));
}

#[test]
fn loopback_is_left_out() {
    let app = Proc::app("Alpha", 101);
    let mut rig = Rig::live();
    rig.tick(&[]);
    for n in 0..5 {
        rig.tick(&[
            app.tcp("127.0.0.1", 8_000, 50_001).bytes(n * 100, n).get(),
            app.tcp("::1", 8_000, 50_002).bytes(n * 100, n).get(),
        ]);
    }
    assert_eq!(bytes(&rig), (0, 0));
    for bucket in activity(&rig) {
        assert_eq!(
            (
                bucket.new_connections,
                bucket.open_connections,
                bucket.endpoints
            ),
            (0, 0, 0)
        );
        assert_eq!((bucket.apps, bucket.countries), (vec![], vec![]));
    }
    assert_eq!(observed(&rig), 5_000, "it was still watching");
}

/// "Divide by this for a rate": a steady stream has the same rate everywhere.
#[test]
fn a_steady_stream_has_one_rate() {
    let app = Proc::app("Alpha", 101);
    let socket = app.tcp("198.51.100.1", 1, 50_001);
    // Whole seconds, and an interval that never meets the edge of a bucket.
    for step in [1_000, 730] {
        let mut rig = Rig::live();
        for n in 0..120 {
            // Three bytes in and one out per millisecond.
            let ms = n * step;
            rig.after(step, &[socket.clone().bytes(3 * ms, ms).get()]);
        }
        let series = activity(&rig);
        for bucket in &series {
            assert!(bucket.observed_ms <= bucket.duration_ms, "{bucket:?}");
            // A bucket may have been touched only by the very first sample.
            let expected = 3 * bucket.observed_ms;
            assert!(bucket.bytes_in.abs_diff(expected) <= 3, "{bucket:?}");
            assert!(bucket.bytes_out.abs_diff(bucket.observed_ms) <= 1);
        }
        assert_eq!(observed(&rig), 119 * step);
        assert_eq!(bytes(&rig), (3 * 119 * step, 119 * step));
        // All but the two at the ends are fully covered.
        for bucket in &series[1..series.len() - 1] {
            assert_eq!(bucket.observed_ms, bucket.duration_ms);
        }
    }
}

/// A megabyte that arrived within a second is not 100 MB/s because the first
/// 10 ms of the next bucket were all that was observed of it.
#[test]
fn a_bucket_cut_short_has_no_impossible_rate() {
    let app = Proc::app("Alpha", 101);
    let socket = app.tcp("198.51.100.1", 1, 50_001);
    // The sample lands this long after a multiple of any likely duration.
    for late in [0, 10] {
        let mut rig = Rig::live();
        rig.tick(&[]);
        for _ in 0..59 {
            rig.tick(&[]);
        }
        let found = [socket.clone().bytes(1_000_000, 0).get()];
        rig.after(1_000 + late, &found);
        rig.after_sleep(5 * MINUTE, &[]);
        assert_eq!(bytes(&rig), (1_000_000, 0));
        for bucket in activity(&rig) {
            assert!(
                bucket.bytes_in * 1_000 <= 1_000_000 * bucket.observed_ms,
                "{} bytes in {} ms",
                bucket.bytes_in,
                bucket.observed_ms
            );
        }
    }
}

#[test]
fn buckets_are_aligned_and_in_order() {
    let app = Proc::app("Alpha", 101);
    let socket = app.tcp("198.51.100.1", 1, 50_001).get();
    let mut rig = Rig::live();
    for _ in 0..45 {
        rig.after(1_300, std::slice::from_ref(&socket));
    }
    rig.after_sleep(5 * MINUTE, std::slice::from_ref(&socket));
    for _ in 0..10 {
        rig.after(1_300, std::slice::from_ref(&socket));
    }
    let series = activity(&rig);
    let duration = series[0].duration_ms;
    assert!(series.iter().all(|b| b.duration_ms == duration));
    assert!(series.iter().all(|b| b.start % duration == 0));
    assert!(series.windows(2).all(|w| w[0].start < w[1].start));
}

#[test]
fn only_connections_seen_to_begin_are_new() {
    let app = Proc::app("Alpha", 101);
    let socket = |port| app.tcp("198.51.100.1", port, 50_000 + port).get();
    let mut rig = Rig::live();
    rig.tick(&[socket(1)]);
    rig.tick(&[socket(1), socket(2)]);
    rig.tick(&[socket(1), socket(2), socket(3)]);
    rig.tick(&[]);
    assert_eq!(new_connections(&rig), 2);
}

/// Everything within a few milliseconds, so it is one bucket whatever its size.
#[test]
fn a_bucket_counts_the_most_open_and_each_address_once() {
    let alpha = Proc::app("Alpha", 101);
    let beta = Proc::app("Beta", 102);
    let shared = "192.175.48.1";
    let mut rig = placed();
    let a = alpha.tcp(shared, 80, 50_001);
    let b = alpha.tcp(shared, 443, 50_002);
    let c = beta.tcp(shared, 443, 50_003);
    let east = beta.tcp("192.175.48.150", 443, 50_004);
    let other = beta.tcp("192.31.196.1", 443, 50_005);
    let no_country = beta.tcp("192.175.48.201", 443, 50_006);
    let unmapped = beta.tcp("192.168.77.9", 443, 50_007);
    rig.after(5, &[a.clone().bytes(100, 0).get()]);
    rig.after(
        5,
        &[
            a.clone().bytes(110, 1).get(),
            b.clone().bytes(0, 0).get(),
            c.clone().bytes(0, 0).get(),
            east.clone().bytes(0, 0).get(),
        ],
    );
    rig.after(
        5,
        &[
            b.bytes(20, 2).get(),
            c.bytes(40, 0).get(),
            east.bytes(80, 0).get(),
        ],
    );
    let last = [
        other.clone().bytes(0, 0).get(),
        no_country.clone().bytes(0, 0).get(),
        unmapped.clone().bytes(0, 0).get(),
    ];
    rig.after(5, &last);
    rig.after(
        5,
        &[
            other.bytes(160, 0).get(),
            no_country.bytes(320, 0).get(),
            unmapped.bytes(640, 0).get(),
        ],
    );

    let series = activity(&rig);
    assert_eq!(series.len(), 1);
    let bucket = &series[0];
    assert_eq!(bucket.start, T0);
    assert_eq!(bucket.observed_ms, 20);
    // 10 + 20 + 40 + 80 + 160 + 320 + 640
    assert_eq!((bucket.bytes_in, bucket.bytes_out), (1_270, 3));
    assert_eq!(bucket.open_connections, 4);
    // The first was open before.
    assert_eq!(bucket.new_connections, 6);
    assert_eq!(bucket.endpoints, 5);

    let ids: Vec<_> = rig.records().iter().map(|r| r.app_id.clone()).collect();
    assert_eq!(bucket.apps.len(), 2);
    assert_eq!(
        group(&bucket.apps, &ids[0]),
        &GroupActivity {
            key: ids[0].clone(),
            bytes_in: 30,
            bytes_out: 3,
            new_connections: 1,
            open_connections: 2,
            endpoints: 1,
        }
    );
    let second = ids.iter().find(|id| **id != ids[0]).expect("Beta");
    assert_eq!(
        group(&bucket.apps, second),
        &GroupActivity {
            key: second.clone(),
            bytes_in: 1_240,
            bytes_out: 0,
            new_connections: 5,
            open_connections: 3,
            endpoints: 5,
        }
    );
    assert_eq!(&bucket.apps[0].key, second, "busiest first");

    // Two places, one country. Neither the unmapped one nor the one without a
    // country is counted under any.
    assert_eq!(bucket.countries.len(), 2);
    assert_eq!(
        group(&bucket.countries, "AA"),
        &GroupActivity {
            key: "AA".into(),
            bytes_in: 150,
            bytes_out: 3,
            new_connections: 3,
            open_connections: 4,
            endpoints: 2,
        }
    );
    assert_eq!(
        group(&bucket.countries, "BB"),
        &GroupActivity {
            key: "BB".into(),
            bytes_in: 160,
            bytes_out: 0,
            new_connections: 1,
            open_connections: 1,
            endpoints: 1,
        }
    );
}

#[test]
fn totals_include_apps_that_are_not_listed() {
    let apps: Vec<_> = (0..500)
        .map(|n| Proc::app(&format!("App{n}"), 1_000 + n))
        .collect();
    let sockets = |step: u64| -> Vec<_> {
        (0u32..)
            .zip(&apps)
            .map(|(n, app)| {
                let ip = Ipv4Addr::from(0xCB00_7100 + n % 250);
                app.tcp(&ip.to_string(), 443, 50_000)
                    .bytes(step * u64::from(n + 1), 0)
                    .get()
            })
            .collect()
    };
    let mut rig = Rig::live();
    rig.after(5, &sockets(0));
    rig.after(5, &sockets(1));
    let series = activity(&rig);
    let bucket = &series[0];
    // 1 + 2 + … + 500
    assert_eq!(bucket.bytes_in, 125_250);
    assert_eq!((bucket.open_connections, bucket.endpoints), (500, 250));
    let listed: Vec<_> = bucket.apps.iter().map(|a| a.bytes_in).collect();
    assert!(listed.len() < 500, "capped");
    let expected: Vec<_> = (0..listed.len() as u64).map(|n| 500 - n).collect();
    assert_eq!(listed, expected, "the busiest");
}

#[test]
fn sockets_without_an_owner_count_in_the_totals() {
    let mut rig = Rig::live();
    let socket = Sock::unowned("198.51.100.1", 443, 50_001);
    rig.after(5, &[socket.clone().bytes(10, 0).get()]);
    rig.after(5, &[socket.bytes(30, 0).get()]);
    let series = activity(&rig);
    assert_eq!((series[0].bytes_in, series[0].endpoints), (20, 1));
}

#[test]
fn only_half_an_hour_is_kept() {
    let app = Proc::app("Alpha", 101);
    let socket = app.tcp("198.51.100.1", 1, 50_001);
    let mut rig = Rig::live();
    rig.check_mirror = false;
    let seconds = 45 * 60;
    for n in 0..=seconds {
        rig.tick(&[socket.clone().bytes(n * 10, 0).get()]);
    }
    let now = T0 + seconds * 1_000;
    let series = activity(&rig);
    let first = &series[0];
    let covered = now - first.start;
    assert!(
        (30 * MINUTE - first.duration_ms..=30 * MINUTE + first.duration_ms).contains(&covered),
        "{covered} ms"
    );
    let (received, _) = bytes(&rig);
    assert_eq!(received, observed(&rig) / 100);
}

#[test]
fn clearing_forgets_the_series() {
    let app = Proc::app("Alpha", 101);
    let socket = app.tcp("198.51.100.1", 1, 50_001);
    let mut rig = Rig::live();
    for n in 0..30 {
        rig.tick(&[socket.clone().bytes(n * 10, 0).get()]);
    }
    rig.engine.clear_history();
    assert_eq!(bytes(&rig), (0, 0));
    assert_eq!(new_connections(&rig), 0);
}

#[test]
fn a_recap_counts_the_bytes_of_its_minute_only() {
    let alpha = Proc::app("Alpha", 101);
    let beta = Proc::app("Beta", 102);
    let west = alpha.tcp("192.175.48.1", 1, 50_001);
    let east = beta.tcp("192.175.48.150", 2, 50_002);
    let b = beta.tcp("192.31.196.1", 3, 50_003);
    let unmapped = beta.tcp("192.168.77.9", 4, 50_004);
    let local = beta.tcp("127.0.0.1", 5, 50_005);
    let mut rig = placed();
    // `west` runs all the time with 10 bytes a second. The others appear 20 s
    // into the minute and receive 1 byte a second.
    let sockets = |second: u64, others: bool| {
        let mut all = vec![west.clone().bytes(70_000 + second * 10, second).get()];
        if others {
            for socket in [&east, &b, &unmapped, &local] {
                all.push(socket.clone().bytes(second - 25, 0).get());
            }
        }
        all
    };
    for second in 0..=5 {
        rig.tick(&sockets(second, false));
    }
    rig.start_hands_off();
    for second in 6..=90 {
        rig.tick(&sockets(second, second >= 25));
    }
    let recap = rig.recap().expect("finished");
    assert_eq!(recap.started_at, T0 + 5_000);
    // `west`: 60 s of 10 bytes. The others: from second 25 to 65, 40 bytes each.
    assert_eq!((recap.bytes_in, recap.bytes_out), (600 + 3 * 40, 60));
    assert_eq!(recap.countries, 2);
    let row = |name: &str| {
        let app = recap.apps.iter().find(|a| a.name == name).expect(name);
        (app.bytes_in, app.bytes_out, app.countries)
    };
    assert_eq!(row("Alpha"), (600, 60, 1));
    assert_eq!(row("Beta"), (120, 0, 2));
}

#[test]
fn a_recap_adds_nothing_for_the_time_asleep() {
    let app = Proc::app("Alpha", 101);
    let socket = app.tcp("198.51.100.1", 1, 50_001);
    let mut rig = Rig::live();
    rig.tick(&[socket.clone().bytes(0, 0).get()]);
    rig.start_hands_off();
    for n in 1..=10 {
        rig.tick(&[socket.clone().bytes(n, 0).get()]);
    }
    rig.after_sleep(30_000, &[socket.clone().bytes(9_999, 0).get()]);
    for n in 1..=30 {
        rig.tick(&[socket.clone().bytes(9_999 + n, 0).get()]);
    }
    let recap = rig.recap().expect("finished");
    assert_eq!(recap.observed_ms, 30_000);
    assert_eq!(recap.bytes_in, 10 + 20);
}
