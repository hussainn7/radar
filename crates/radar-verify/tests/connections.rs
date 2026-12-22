//! Life of a connection: identity, counters, endings and gaps.

use radar_protocol::{Attribution, Counters, Direction, Ending, Gap, GapReason, SocketState};
use radar_verify::{Proc, Rig, Sock, T0};

#[test]
fn a_reused_pid_is_a_different_process() {
    let before = Proc::app("Alpha", 400).started_at(1_000);
    let after = Proc::app("Beta", 400).started_at(2_000);
    let mut rig = Rig::live();
    rig.tick(&[before.tcp("198.51.100.1", 443, 50_000).get()]);
    rig.tick(&[after.tcp("198.51.100.1", 443, 50_000).get()]);

    let records = rig.records();
    assert_eq!(records.len(), 2);
    assert_eq!(records[0].process_name.as_deref(), Some("Alpha"));
    assert_eq!(
        records[0].ended,
        Some(Ending {
            last_seen: T0,
            missing_at: T0 + 1_000
        })
    );
    assert_eq!(records[1].process_name.as_deref(), Some("Beta"));
    assert_eq!(records[1].first_seen, T0 + 1_000);
    assert_eq!(records[1].ended, None);
    assert_ne!(records[0].app_id, records[1].app_id);
    assert_eq!(rig.status().active_connections, 1);
}

/// Without start times reuse cannot be ruled out, but a different name proves
/// it. The open connection must not stay attributed to the old name.
#[test]
fn a_new_name_on_a_pid_without_start_time_is_not_the_old_process() {
    let mut rig = Rig::live();
    rig.tick(&[Proc::pid_only("alpha", 400)
        .tcp("198.51.100.1", 443, 50_000)
        .get()]);
    rig.tick(&[Proc::pid_only("beta", 400)
        .tcp("198.51.100.1", 443, 50_000)
        .get()]);

    let open: Vec<_> = rig
        .records()
        .into_iter()
        .filter(|r| r.ended.is_none())
        .collect();
    assert_eq!(open.len(), 1);
    assert_eq!(open[0].process_name.as_deref(), Some("beta"));
}

#[test]
fn attribution_says_how_well_the_owner_is_known() {
    let mut rig = Rig::live();
    rig.tick(&[
        Proc::app("Alpha", 1).tcp("198.51.100.1", 1, 50_001).get(),
        Proc::pid_only("beta", 2)
            .tcp("198.51.100.1", 2, 50_002)
            .get(),
        Sock::unowned("198.51.100.1", 3, 50_003).get(),
    ]);

    assert_eq!(rig.by_remote_port(1).attribution, Attribution::Verified);
    assert_eq!(rig.by_remote_port(2).attribution, Attribution::PidOnly);
    let unowned = rig.by_remote_port(3);
    assert_eq!(unowned.attribution, Attribution::Missing);
    assert_eq!(unowned.pid, None);
    assert_eq!(unowned.process_name, None);
}

#[test]
fn counters_that_went_back_are_never_trusted_again() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    let mut counters = |bytes_in, bytes_out| {
        rig.tick(&[app
            .tcp("198.51.100.1", 443, 50_000)
            .bytes(bytes_in, bytes_out)
            .get()]);
        rig.by_remote_port(443).counters
    };
    let expect = |bytes_in, bytes_out, reliable| {
        Some(Counters {
            bytes_in,
            bytes_out,
            reliable,
        })
    };
    assert_eq!(counters(1_000, 500), expect(1_000, 500, true));
    assert_eq!(counters(1_000, 500), expect(1_000, 500, true));
    assert_eq!(counters(1_500, 700), expect(1_500, 700, true));
    // Only one direction goes back.
    assert_eq!(counters(1_600, 10), expect(1_600, 10, false));
    assert_eq!(counters(9_000, 9_000), expect(9_000, 9_000, false));
}

#[test]
fn a_sample_without_counters_is_not_a_reset() {
    let app = Proc::app("Alpha", 1);
    let socket = app.tcp("198.51.100.1", 443, 50_000);
    let mut rig = Rig::live();
    rig.tick(&[socket.clone().bytes(1_000, 500).get()]);
    rig.tick(&[socket.clone().get()]);
    rig.tick(&[socket.bytes(1_100, 600).get()]);
    let counters = rig.by_remote_port(443).counters.expect("still counted");
    assert!(counters.reliable);
    assert_eq!((counters.bytes_in, counters.bytes_out), (1_100, 600));
}

#[test]
fn an_ending_is_bounded_by_the_samples_around_it() {
    let app = Proc::app("Alpha", 1);
    let gone = app.tcp("198.51.100.1", 1, 50_001).get();
    let stays = app.tcp("198.51.100.1", 2, 50_002).get();
    let mut rig = Rig::live();
    rig.tick(&[gone.clone(), stays.clone()]); // T0
    rig.after(1_100, &[gone, stays.clone()]);
    rig.after(1_900, &[stays]);

    assert_eq!(
        rig.by_remote_port(1).ended,
        Some(Ending {
            last_seen: T0 + 1_100,
            missing_at: T0 + 3_000
        })
    );
    assert_eq!(rig.by_remote_port(2).ended, None);
}

#[test]
fn a_closed_connection_that_returns_is_a_new_one() {
    let socket = Proc::app("Alpha", 1).tcp("198.51.100.1", 443, 50_000).get();
    let mut rig = Rig::live();
    rig.tick(std::slice::from_ref(&socket));
    rig.tick(&[]);
    rig.tick(&[socket]);
    let records = rig.records();
    assert_eq!(records.len(), 2);
    assert_eq!(records[1].first_seen, T0 + 2_000);
    assert!(!records[1].preexisting);
}

#[test]
fn absence_from_an_incomplete_sample_proves_nothing() {
    let app = Proc::app("Alpha", 1);
    let gone = app.tcp("198.51.100.1", 1, 50_001).get();
    let stays = app.tcp("198.51.100.1", 2, 50_002).get();
    let mut rig = Rig::live();
    rig.tick(&[gone, stays.clone()]); // T0
    rig.partial(std::slice::from_ref(&stays)); // T0 + 1 s
    assert_eq!(rig.by_remote_port(1).ended, None);
    assert_eq!(rig.status().active_connections, 2);

    rig.tick(&[stays]); // T0 + 2 s
    // Last seen in the first sample: the incomplete one did not show it.
    assert_eq!(
        rig.by_remote_port(1).ended,
        Some(Ending {
            last_seen: T0,
            missing_at: T0 + 2_000
        })
    );
}

#[test]
fn an_incomplete_sample_still_shows_what_it_contains() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    rig.tick(&[]);
    rig.partial(&[app.tcp("198.51.100.1", 443, 50_000).get()]);
    assert_eq!(rig.by_remote_port(443).first_seen, T0 + 1_000);
}

/// The first sample was cut short, so a connection it lacks may well have been
/// open already.
#[test]
fn nothing_is_called_new_after_an_incomplete_first_sample() {
    let app = Proc::app("Alpha", 1);
    let shown = app.tcp("198.51.100.1", 1, 50_001).get();
    let hidden = app.tcp("198.51.100.1", 2, 50_002).get();
    let later = app.tcp("198.51.100.1", 3, 50_003).get();
    let mut rig = Rig::live();
    rig.partial(std::slice::from_ref(&shown));
    rig.tick(&[shown.clone(), hidden.clone()]);
    rig.tick(&[shown, hidden, later]);
    assert!(rig.by_remote_port(1).preexisting);
    assert!(rig.by_remote_port(2).preexisting);
    assert!(!rig.by_remote_port(3).preexisting);
}

#[test]
fn preexisting_means_the_first_sample_or_the_first_after_a_gap() {
    let app = Proc::app("Alpha", 1);
    let socks: Vec<_> = (1..=4)
        .map(|n| app.tcp("198.51.100.1", n, 50_000 + n).get())
        .collect();
    let mut rig = Rig::live();
    rig.tick(&socks[..1]);
    rig.tick(&socks[..2]);
    rig.after_sleep(600_000, &socks[..3]);
    rig.tick(&socks[..4]);
    let preexisting: Vec<bool> = (1..=4).map(|n| rig.by_remote_port(n).preexisting).collect();
    assert_eq!(preexisting, [true, false, true, false]);
}

#[test]
fn sleep_is_a_gap_and_bounds_what_closed_in_it() {
    let app = Proc::app("Alpha", 1);
    let gone = app.tcp("198.51.100.1", 1, 50_001).get();
    let stays = app.tcp("198.51.100.1", 2, 50_002).get();
    let mut rig = Rig::live();
    rig.tick(&[gone.clone(), stays.clone()]);
    rig.tick(&[gone, stays.clone()]);
    let delta = rig.after_sleep(600_000, &[stays]);

    let gap = Gap {
        start: T0 + 1_000,
        end: T0 + 601_000,
        reason: GapReason::Sleep,
    };
    assert_eq!(delta.gaps, [gap]);
    assert_eq!(
        rig.by_remote_port(1).ended,
        Some(Ending {
            last_seen: gap.start,
            missing_at: gap.end
        })
    );
    // The same socket of the same process on both sides is one connection.
    let kept = rig.by_remote_port(2);
    assert_eq!((kept.first_seen, kept.ended), (T0, None));
}

#[test]
fn silence_while_awake_is_a_stall() {
    let mut rig = Rig::live();
    rig.tick(&[]);
    let delta = rig.after(30_000, &[]);
    assert_eq!(
        delta.gaps,
        [Gap {
            start: T0,
            end: T0 + 30_000,
            reason: GapReason::Stalled
        }]
    );
}

#[test]
fn a_connection_last_seen_long_before_a_gap_keeps_that_time() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    rig.tick(&[app.tcp("198.51.100.1", 443, 50_000).get()]); // T0
    rig.partial(&[]); // T0 + 1 s
    rig.after_sleep(600_000, &[]);
    assert_eq!(
        rig.by_remote_port(443).ended,
        Some(Ending {
            last_seen: T0,
            missing_at: T0 + 601_000
        })
    );
}

#[test]
fn lost_samples_are_counted() {
    let mut rig = Rig::live();
    rig.tick(&[]);
    rig.lose_samples(1);
    rig.after(2_000, &[]);
    rig.lose_samples(3);
    rig.after(4_000, &[]);
    assert_eq!(rig.status().dropped_samples, 4);
}

#[test]
fn a_changed_system_clock_does_not_reorder_history() {
    for step in [-3_600_000, 3_600_000, -200_000_000_000] {
        let app = Proc::app("Alpha", 1);
        let stays = app.tcp("198.51.100.1", 1, 50_001).get();
        let gone = app.tcp("198.51.100.1", 2, 50_002).get();
        let mut rig = Rig::live();
        rig.tick(&[stays.clone(), gone.clone()]);
        rig.tick(&[stays.clone(), gone]);
        rig.step_wall_clock(step);
        let delta = rig.tick(&[stays]);

        assert_eq!(delta.now, T0 + 2_000, "step {step}");
        assert_eq!(delta.gaps, []);
        assert_eq!(
            rig.by_remote_port(2).ended,
            Some(Ending {
                last_seen: T0 + 1_000,
                missing_at: T0 + 2_000
            })
        );
        assert_eq!(rig.by_remote_port(1).ended, None);
    }
}

#[test]
fn a_mapped_address_is_the_ipv4_endpoint() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    rig.tick(&[
        app.tcp("198.51.100.1", 1, 50_001).get(),
        app.tcp("::ffff:198.51.100.1", 2, 50_002).get(),
    ]);
    assert_eq!(rig.status().active_endpoints, 1);
    assert_eq!(
        rig.by_remote_port(1).endpoint_id,
        rig.by_remote_port(2).endpoint_id
    );
}

/// A link-local address names a machine only together with its interface.
#[test]
fn link_local_addresses_in_two_zones_are_two_endpoints() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    rig.tick(&[
        app.tcp("fe80::1%en0", 22, 50_001).get(),
        app.tcp("fe80::1%en1", 22, 50_002).get(),
    ]);
    assert_eq!(rig.status().active_connections, 2);
    assert_eq!(rig.status().active_endpoints, 2);
}

#[test]
fn direction_comes_from_the_listener_of_the_same_process() {
    // Not PID 1: that is launchd, which listens for others.
    let server = Proc::app("Alpha", 101);
    let other = Proc::app("Beta", 102);
    let mut rig = Rig::live();
    rig.tick(&[
        server.listener(8_000),
        server.tcp("198.51.100.1", 50_001, 8_000).get(),
        server.tcp("198.51.100.1", 443, 50_002).get(),
        other.tcp("198.51.100.1", 50_003, 8_000).get(),
    ]);
    assert_eq!(rig.by_remote_port(50_001).direction, Direction::Incoming);
    assert_ne!(rig.by_remote_port(443).direction, Direction::Incoming);
    assert_ne!(rig.by_remote_port(50_003).direction, Direction::Incoming);
}

#[test]
fn a_changed_state_is_the_same_connection() {
    let app = Proc::app("Alpha", 1);
    let socket = app.tcp("198.51.100.1", 443, 50_000);
    let mut rig = Rig::live();
    for state in [
        SocketState::Connecting,
        SocketState::Established,
        SocketState::Closing,
    ] {
        rig.tick(&[socket.clone().state(state).get()]);
        assert_eq!(rig.by_remote_port(443).state, Some(state));
    }
    assert_eq!(rig.by_remote_port(443).first_seen, T0);
}
