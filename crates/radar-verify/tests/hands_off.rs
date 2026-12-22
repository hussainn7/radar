//! Hands Off: a 60-second interval, both ends included.
//!
//! In these scenarios second `s` is the sample at `T0 + s * 1000`. The run
//! starts at second 10 and ends at second 70.

use radar_core::EngineConfig;
use radar_protocol::{Gap, GapReason, Mode, NoGeo, Observation, RecapApp};
use radar_verify::{Proc, Rig, T0};
use std::ops::RangeInclusive;
use std::sync::Arc;

const START: u64 = 10;
const END: u64 = 70;

/// A socket and the seconds in which a sample shows it.
type Plan<'a> = &'a [(Observation, RangeInclusive<u64>)];

fn at(second: u64, plan: Plan) -> Vec<Observation> {
    plan.iter()
        .filter(|(_, seconds)| seconds.contains(&second))
        .map(|(socket, _)| socket.clone())
        .collect()
}

/// Plays seconds 0 to `END`, one sample each.
fn play(plan: Plan) -> Rig {
    let mut rig = Rig::live();
    for second in 0..=END {
        assert_eq!(rig.recap(), None);
        rig.tick(&at(second, plan));
        if second == START {
            rig.start_hands_off();
        }
    }
    rig
}

fn row<'a>(apps: &'a [RecapApp], name: &str) -> &'a RecapApp {
    apps.iter().find(|a| a.name == name).expect("app in recap")
}

#[test]
fn counts_what_was_observed_between_both_ends() {
    let alpha = Proc::app("Alpha", 1);
    let beta = Proc::app("Beta", 2);
    let open = |app: &Proc, host: u8, port, local| {
        app.tcp(&format!("198.51.100.{host}"), port, local).get()
    };
    let rig = play(&[
        // Open all the time.
        (open(&alpha, 1, 443, 50_001), 0..=99),
        // Gone in the sample at the start, so it ended before the run.
        (open(&alpha, 2, 443, 50_002), 0..=START - 1),
        // Still there at the start.
        (open(&alpha, 3, 443, 50_003), 0..=START),
        // Back to an address used before the run: not new.
        (open(&alpha, 2, 443, 50_004), 20..=25),
        // First seen in the last sample, so it opened in the last second.
        (open(&alpha, 4, 443, 50_005), END..=99),
        // Known for Alpha, new for Beta. Two ports, one endpoint.
        (open(&beta, 1, 443, 50_006), 30..=40),
        (open(&beta, 1, 8_443, 50_007), 31..=40),
        (beta.tcp("127.0.0.1", 5_000, 50_008).get(), 32..=40),
    ]);

    let recap = rig.recap().expect("finished at the last sample");
    assert_eq!(recap.started_at, T0 + 10_000);
    assert_eq!(recap.ended_at, T0 + 70_000);
    assert_eq!(recap.observed_ms, 60_000);
    assert_eq!(recap.gaps, []);

    let alpha = row(&recap.apps, "Alpha");
    assert_eq!(alpha.endpoints, 4); // .1 .2 .3 .4
    assert_eq!(alpha.new_endpoints, 1); // .4
    assert_eq!(alpha.preexisting_endpoints, 2); // .1 .3
    assert_eq!(alpha.new_connections, 2); // .2 again, .4
    let beta = row(&recap.apps, "Beta");
    assert_eq!(beta.endpoints, 1);
    assert_eq!(beta.new_endpoints, 1);
    assert_eq!(beta.preexisting_endpoints, 0);
    assert_eq!(beta.new_connections, 2);

    // Distinct over all apps: .1 is shared.
    assert_eq!(recap.endpoints, 4);
    assert_eq!(recap.new_endpoints, 2); // .4 for Alpha, .1 for Beta
    assert_eq!(recap.preexisting_endpoints, 2);
    let order: Vec<_> = recap.apps.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(order, ["Alpha", "Beta"]);
}

#[test]
fn a_connection_that_ended_just_before_the_start_is_not_part_of_it() {
    let app = Proc::app("Alpha", 1);
    let rig = play(&[(app.tcp("198.51.100.1", 443, 50_001).get(), 0..=START - 1)]);
    let recap = rig.recap().expect("finished");
    assert_eq!(recap.endpoints, 0);
    assert!(recap.apps.is_empty());
}

#[test]
fn a_connection_first_seen_at_the_start_was_already_open() {
    let app = Proc::app("Alpha", 1);
    let rig = play(&[(app.tcp("198.51.100.1", 443, 50_001).get(), START..=99)]);
    let recap = rig.recap().expect("finished");
    let alpha = row(&recap.apps, "Alpha");
    assert_eq!(alpha.endpoints, 1);
    assert_eq!(alpha.preexisting_endpoints, 1);
    assert_eq!(alpha.new_endpoints, 0);
    assert_eq!(alpha.new_connections, 0);
}

#[test]
fn a_connection_first_seen_after_the_end_is_not_part_of_it() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    for second in 0..END {
        rig.tick(&[]);
        if second == START {
            rig.start_hands_off();
        }
    }
    // The last sample is late: second 70.5.
    rig.after(1_500, &[app.tcp("198.51.100.1", 443, 50_001).get()]);
    let recap = rig.recap().expect("finished");
    assert_eq!(recap.ended_at, T0 + 70_000);
    assert_eq!(recap.endpoints, 0);
}

#[test]
fn ties_are_ordered_by_name() {
    let rig = play(&[
        (
            Proc::app("Cedar", 1).tcp("198.51.100.1", 1, 50_001).get(),
            20..=30,
        ),
        (
            Proc::app("Aspen", 2).tcp("198.51.100.2", 1, 50_002).get(),
            20..=30,
        ),
        (
            Proc::app("Birch", 3).tcp("198.51.100.3", 1, 50_003).get(),
            20..=30,
        ),
        (
            Proc::app("Birch", 3).tcp("198.51.100.4", 1, 50_004).get(),
            20..=30,
        ),
    ]);
    let recap = rig.recap().expect("finished");
    let order: Vec<_> = recap.apps.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(order, ["Birch", "Aspen", "Cedar"]);
}

#[test]
fn sleeping_through_the_end_is_not_claimed_as_observed() {
    let app = Proc::app("Alpha", 1);
    let before = app.tcp("198.51.100.1", 1, 50_001).get();
    let after = app.tcp("198.51.100.2", 2, 50_002).get();
    let mut rig = Rig::live();
    for second in 0..=40 {
        rig.tick(std::slice::from_ref(&before));
        if second == START {
            rig.start_hands_off();
        }
    }
    // Asleep from second 40 to second 640.
    rig.after_sleep(600_000, &[before, after]);

    let recap = rig.recap().expect("finished on waking");
    assert_eq!(recap.observed_ms, 30_000);
    assert_eq!(recap.gaps.len(), 1);
    assert_eq!(recap.gaps[0].start, T0 + 40_000);
    assert_eq!(recap.gaps[0].reason, GapReason::Sleep);
    assert_eq!(recap.ended_at, T0 + 70_000);
    assert_eq!(recap.endpoints, 1);
}

#[test]
fn a_gap_inside_the_run_is_subtracted() {
    let mut rig = Rig::live();
    for second in 0..=20 {
        rig.tick(&[]);
        if second == START {
            rig.start_hands_off();
        }
    }
    rig.after(15_000, &[]); // seconds 20 to 35
    for _ in 36..=END {
        rig.tick(&[]);
    }
    let recap = rig.recap().expect("finished");
    assert_eq!(recap.observed_ms, 45_000);
    assert_eq!(
        recap.gaps,
        [Gap {
            start: T0 + 20_000,
            end: T0 + 35_000,
            reason: GapReason::Stalled
        }]
    );
}

#[test]
fn a_gap_that_ends_at_the_start_is_not_part_of_the_run() {
    let mut rig = Rig::live();
    rig.tick(&[]);
    rig.after_sleep(10_000, &[]);
    rig.start_hands_off();
    for _ in 0..60 {
        rig.tick(&[]);
    }
    let recap = rig.recap().expect("finished");
    assert_eq!(recap.gaps, []);
    assert_eq!(recap.observed_ms, 60_000);
}

/// The record limit protects memory. If it makes the counts too low, the recap
/// has to say so.
#[test]
fn a_recap_shortened_by_the_record_limit_admits_it() {
    let app = Proc::app("Alpha", 1);
    let mut config = EngineConfig::new(Mode::Live);
    config.max_records = 20;
    let mut rig = Rig::with(config, Arc::new(NoGeo));
    rig.tick(&[]);
    rig.start_hands_off();
    for n in 1..=60u8 {
        rig.tick(&[app
            .tcp(&format!("198.51.100.{n}"), 443, 50_000 + u16::from(n))
            .get()]);
    }
    let recap = rig.recap().expect("finished");
    assert!(recap.endpoints <= 60);
    assert!(
        recap.endpoints == 60 || recap.highlight.contains("minimum"),
        "{} of 60 endpoints: {}",
        recap.endpoints,
        recap.highlight
    );
}

#[test]
fn the_highlight_repeats_the_numbers_and_judges_nothing() {
    let app = Proc::app("Alpha", 1);
    let rig = play(&[(app.tcp("198.51.100.1", 443, 50_001).get(), 20..=30)]);
    let recap = rig.recap().expect("finished");
    let text = recap.highlight.to_lowercase();
    assert!(text.contains('1') || text.contains("one"), "{text}");
    assert!(!text.contains("1 apps"), "{text}");
    assert!(!text.contains("1 new addresses"), "{text}");
    for word in [
        "suspicious",
        "malicious",
        "secret",
        "spy",
        "idle",
        "away",
        "while you",
        "without you",
        "never contacted",
        "first time",
    ] {
        assert!(!text.contains(word), "{text}");
    }
}

/// With part of the minute missing, "during this minute" claims too much.
#[test]
fn the_highlight_admits_an_incomplete_minute() {
    let app = Proc::app("Alpha", 1);
    let socket = app.tcp("198.51.100.1", 443, 50_001).get();
    let mut whole = Rig::live();
    let mut broken = Rig::live();
    for rig in [&mut whole, &mut broken] {
        rig.tick(&[]);
        rig.start_hands_off();
        rig.tick(std::slice::from_ref(&socket));
    }
    for _ in 0..59 {
        whole.tick(&[]);
    }
    broken.after_sleep(59_000, &[]);
    let whole = whole.recap().expect("finished");
    let broken = broken.recap().expect("finished");
    assert_eq!(whole.endpoints, broken.endpoints);
    assert_ne!(whole.highlight, broken.highlight);
}

/// Radar did observe the app, only not in the history it still has.
#[test]
fn the_highlight_does_not_call_a_forgotten_app_unobserved() {
    let app = Proc::app("Alpha", 101);
    let mut config = EngineConfig::new(Mode::Live);
    config.history_ms = 120_000;
    let mut rig = Rig::with(config, Arc::new(NoGeo));
    rig.tick(&[app.tcp("198.51.100.1", 443, 50_001).get()]);
    for _ in 0..200 {
        rig.tick(&[]);
    }
    rig.start_hands_off();
    let sockets: Vec<_> = (11..=14)
        .map(|n| app.tcp(&format!("198.51.100.{n}"), 443, 50_000 + n).get())
        .collect();
    for _ in 0..60 {
        rig.tick(&sockets);
    }
    let recap = rig.recap().expect("finished");
    assert_eq!(recap.new_endpoints, 4);
    assert!(
        !recap.highlight.contains("not observed before"),
        "{}",
        recap.highlight
    );
}
