//! How samples become records.

mod common;

use common::*;
use radar_core::MAX_COUNTER_UPDATES;
use radar_fixture::bulk_snapshot;
use radar_protocol::*;

#[test]
fn a_record_ends_between_two_samples() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[]));
    let delta = engine.ingest(&sample(1_000, &[to(1, 1)]));
    assert_eq!(delta.connections.len(), 1);
    assert_eq!(delta.apps[0].name, "App 1");
    assert_eq!(delta.places.len(), 1);
    engine.ingest(&sample(2_100, &[to(1, 1)]));
    let delta = engine.ingest(&sample(3_300, &[]));
    assert_eq!(ending(&delta.connections[0]), Some((2_100, 3_300)));
    let record = only(&engine);
    assert_eq!(since(record.first_seen), 1_000);
    assert!(!record.preexisting);
    assert_eq!(engine.snapshot().status.active_connections, 0);
}

#[test]
fn what_the_first_sample_shows_was_open_before() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1)]));
    assert!(only(&engine).preexisting);
}

#[test]
fn an_incomplete_first_sample_proves_nothing_about_the_next() {
    let mut engine = engine();
    engine.ingest(&incomplete(0, &[]));
    engine.ingest(&sample(1_000, &[to(1, 1)]));
    assert!(only(&engine).preexisting);
    engine.ingest(&sample(2_000, &[to(1, 1), to(1, 2)]));
    assert!(!engine.snapshot().connections[1].preexisting);
}

#[test]
fn an_incomplete_sample_ends_nothing() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1)]));
    engine.ingest(&incomplete(1_000, &[]));
    engine.ingest(&incomplete(2_000, &[]));
    assert_eq!(ending(&only(&engine)), None);
    // It was last seen in the first sample, however many came after.
    engine.ingest(&sample(3_000, &[]));
    assert_eq!(ending(&only(&engine)), Some((0, 3_000)));
}

#[test]
fn a_connection_that_comes_back_is_a_new_record() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1)]));
    engine.ingest(&sample(1_000, &[]));
    engine.ingest(&sample(2_000, &[to(1, 1)]));
    let all = engine.snapshot().connections;
    assert_eq!(all.len(), 2);
    assert_eq!(ending(&all[0]), Some((0, 1_000)));
    assert_eq!(since(all[1].first_seen), 2_000);
    assert!(!all[1].preexisting);
}

#[test]
fn a_reused_pid_is_another_process() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1)]));
    engine.ingest(&sample(1_000, &[to(1, 1).started(Some(9_999))]));
    let all = engine.snapshot().connections;
    assert_eq!(all.len(), 2);
    assert_eq!(ending(&all[0]), Some((0, 1_000)));
    // Without start times only the name can tell.
    let mut engine = common::engine();
    engine.ingest(&sample(0, &[to(1, 1).started(None)]));
    engine.ingest(&sample(1_000, &[to(1, 1).started(None)]));
    assert_eq!(only(&engine).attribution, Attribution::PidOnly);
    engine.ingest(&sample(2_000, &[to(1, 1).started(None).named("other")]));
    assert_eq!(engine.snapshot().connections.len(), 2);
}

#[test]
fn an_owner_that_becomes_better_known_does_not_split_the_record() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(21, 1).started(None).path(None)]));
    assert_eq!(only(&engine).app_id, "name:app21");
    let delta = engine.ingest(&sample(1_000, &[to(21, 1)]));
    let record = only(&engine);
    assert_eq!(record.attribution, Attribution::Verified);
    assert_eq!(record.app_id, "app:/Applications/App 21.app");
    assert_eq!(delta.connections, [record]);
    assert_eq!(delta.apps.len(), 1);
    let snapshot = engine.snapshot();
    assert_eq!(snapshot.apps.len(), 1, "the old app is gone");
    assert_eq!(snapshot.status.observed_apps, 1);
    // A failed lookup later on takes nothing back.
    let delta = engine.ingest(&sample(2_000, &[to(21, 1).started(None).path(None)]));
    assert_eq!(delta.connections, []);
}

#[test]
fn a_lingering_socket_keeps_the_owner_it_had() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1)]));
    let closing = to(1, 1).ownerless().state(SocketState::Closing);
    engine.ingest(&sample(1_000, std::slice::from_ref(&closing)));
    let record = only(&engine);
    assert_eq!(record.pid, Some(1));
    assert_eq!(record.state, Some(SocketState::Closing));
    assert_eq!(engine.snapshot().status.active_connections, 1);
    // The same tuple in the hands of a different process is something else.
    engine.ingest(&sample(2_000, &[to(2, 1)]));
    assert_eq!(engine.snapshot().connections.len(), 2);
}

#[test]
fn sockets_shared_by_two_processes_are_two_connections() {
    let mut engine = engine();
    let pair = [to(1, 1).ownerless(), to(1, 1), {
        let mut other = to(2, 9);
        other.0.local = to(1, 1).0.local;
        other.0.remote = to(1, 1).0.remote;
        other
    }];
    for second in 0..3 {
        engine.ingest(&sample(second * 1_000, &pair));
    }
    let all = engine.snapshot().connections;
    let pids: Vec<_> = all.iter().map(|r| r.pid).collect();
    assert_eq!(pids, [Some(1), Some(2), None]);
    assert!(all.iter().all(|r| r.ended.is_none()));
    let status = engine.snapshot().status;
    assert_eq!((status.active_connections, status.active_endpoints), (3, 1));
    assert_eq!(status.attributed_connections, 2);
}

#[test]
fn a_tcp_socket_listed_twice_counts_once() {
    let mut engine = engine();
    for second in 0..2 {
        engine.ingest(&sample(second * 1_000, &[to(1, 1), to(1, 1)]));
        assert_eq!(ending(&only(&engine)), None);
    }
}

#[test]
fn equal_datagram_sockets_are_counted_separately() {
    let mut engine = engine();
    let one = to(1, 1).udp();
    let open = |engine: &radar_core::Engine| engine.snapshot().status.active_connections;
    engine.ingest(&sample(0, &[one.clone(), one.clone()]));
    engine.ingest(&sample(1_000, &[one.clone(), one.clone(), one.clone()]));
    assert_eq!(open(&engine), 3);
    engine.ingest(&sample(2_000, std::slice::from_ref(&one)));
    assert_eq!(open(&engine), 1);
    let all = engine.snapshot().connections;
    assert_eq!(all.len(), 3);
    assert_eq!(all.iter().filter(|r| r.ended.is_some()).count(), 2);
}

#[test]
fn closed_sockets_are_not_connections() {
    let mut engine = engine();
    let closed = |host| to(1, host).state(SocketState::Closed);
    engine.ingest(&sample(0, &[to(1, 1), closed(2)]));
    assert_eq!(only(&engine).remote_ip.as_deref(), Some("192.0.2.1"));
    // Being listed as closed is evidence even in an incomplete sample.
    engine.ingest(&incomplete(1_000, &[closed(1)]));
    assert_eq!(ending(&only(&engine)), Some((0, 1_000)));
    // A closed twin does not end the open one, in either order.
    engine.ingest(&sample(2_000, &[closed(1), to(1, 1)]));
    engine.ingest(&sample(3_000, &[to(1, 1), closed(1)]));
    engine.ingest(&sample(4_000, &[closed(1), to(1, 1)]));
    let all = engine.snapshot().connections;
    assert_eq!(all.len(), 2);
    assert_eq!(all[1].ended, None);
}

#[test]
fn closing_sockets_stay_until_the_system_drops_them() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1).state(SocketState::Connecting)]));
    engine.ingest(&sample(1_000, &[to(1, 1)]));
    let delta = engine.ingest(&sample(2_000, &[to(1, 1).state(SocketState::Closing)]));
    assert_eq!(delta.connections[0].state, Some(SocketState::Closing));
    assert_eq!(delta.status.active_connections, 1);
    engine.ingest(&sample(3_000, &[]));
    assert_eq!(ending(&only(&engine)), Some((2_000, 3_000)));
}

#[test]
fn sockets_without_a_remote_address_are_only_counted() {
    let mut engine = engine();
    let sockets = [
        tcp(1, "*:5353", "*:*").udp(),
        tcp(1, "*:5354", "0.0.0.0:0").udp(),
        tcp(1, "*:80", "*:*").state(SocketState::Closed),
        listener(1, "*:80"),
    ];
    let delta = engine.ingest(&sample(0, &sockets));
    assert_eq!(delta.status.sockets_without_remote, 2);
    assert_eq!(engine.snapshot().connections, []);
}

#[test]
fn sockets_without_an_owner_are_not_an_app() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[to(1, 1).ownerless(), to(2, 2)]));
    let status = engine.snapshot().status;
    assert_eq!((status.observed_apps, status.active_endpoints), (1, 2));
    engine.ingest(&sample(1_000, &[to(1, 1), to(2, 2)]));
    assert_eq!(engine.snapshot().status.observed_apps, 2);
}

#[test]
fn demo_and_real_observations_never_meet() {
    let mut real = to(1, 1);
    real.0.source = ObservationSource::Nettop;
    let mut real_listener = listener(2, "*:50002");
    real_listener.0.source = ObservationSource::Nettop;
    let mixed = [real, real_listener, to(2, 2)];
    let mut demo = engine();
    demo.ingest(&sample(0, &mixed));
    let record = only(&demo);
    assert_eq!(record.source, ObservationSource::Synthetic);
    assert_eq!(
        record.direction,
        Direction::Outgoing,
        "nobody listens there"
    );
    let mut live = engine_with(|c| c.mode = Mode::Live);
    live.ingest(&sample(0, &mixed));
    assert_eq!(only(&live).source, ObservationSource::Nettop);
}

#[test]
fn loopback_is_listed_but_not_counted() {
    let mut engine = engine();
    engine.ingest(&sample(0, &[tcp(1, "127.0.0.1:50000", "127.0.0.1:80")]));
    assert_eq!(only(&engine).scope, AddressScope::Loopback);
    let status = engine.snapshot().status;
    assert_eq!(
        (
            status.observed_apps,
            status.active_endpoints,
            status.active_connections
        ),
        (0, 0, 0)
    );
}

#[test]
fn endpoints_are_addresses_in_one_spelling() {
    let mut engine = engine();
    let mut local = tcp(1, "[fe80::7]:50004", "[fe80::1]:443");
    local.0.remote.zone = Some("en0".into());
    let sockets = [
        tcp(1, "192.168.1.7:50001", "192.0.2.1:443"),
        tcp(1, "192.168.1.7:50002", "192.0.2.1:80"),
        tcp(1, "[::ffff:192.168.1.7]:50003", "[::ffff:192.0.2.1]:443"),
        local,
    ];
    engine.ingest(&sample(0, &sockets));
    let snapshot = engine.snapshot();
    assert_eq!(snapshot.status.active_endpoints, 2);
    let ids: Vec<_> = snapshot
        .connections
        .iter()
        .map(|r| r.endpoint_id.as_str())
        .collect();
    assert_eq!(ids, ["192.0.2.1", "192.0.2.1", "192.0.2.1", "fe80::1%en0"]);
}

#[test]
fn counters_become_unreliable_once_and_for_all() {
    let mut engine = engine();
    let counters = |engine: &radar_core::Engine| only(engine).counters.expect("counters");
    engine.ingest(&sample(0, &[to(1, 1).bytes(100, 10)]));
    let delta = engine.ingest(&sample(1_000, &[to(1, 1).bytes(150, 10)]));
    assert_eq!(delta.counters.len(), 1);
    assert_eq!(delta.connections, []);
    assert!(counters(&engine).reliable);
    let delta = engine.ingest(&sample(2_000, &[to(1, 1).bytes(150, 10)]));
    assert_eq!(delta.counters, [], "nothing changed");
    engine.ingest(&sample(3_000, &[to(1, 1)]));
    assert_eq!(counters(&engine).bytes_in, 150, "missing is not zero");
    engine.ingest(&sample(4_000, &[to(1, 1).bytes(20, 10)]));
    engine.ingest(&sample(5_000, &[to(1, 1).bytes(900, 90)]));
    assert_eq!(
        counters(&engine),
        Counters {
            bytes_in: 900,
            bytes_out: 90,
            reliable: false
        }
    );
    let mut engine = common::engine();
    engine.ingest(&sample(0, &[to(1, 1).bytes(u64::MAX, 0)]));
    assert!(!counters(&engine).reliable);
    assert!(counters(&engine).bytes_in < 1 << 53);
}

#[test]
fn counter_updates_are_spread_over_deltas() {
    let mut engine = engine();
    let count = MAX_COUNTER_UPDATES * 3;
    let bulk = |second: u64| bulk_snapshot(count, second, sample(second * 1_000, &[]).time);
    let mut folded = {
        engine.ingest(&bulk(0));
        engine.snapshot()
    };
    let mut told = std::collections::HashSet::new();
    for second in 1..=3 {
        let delta = engine.ingest(&bulk(second));
        assert_eq!(delta.counters.len(), MAX_COUNTER_UPDATES);
        assert_eq!(delta.connections, []);
        told.extend(delta.counters.iter().map(|c| c.id));
        fold(&mut folded, &delta);
        assert_eq!(folded, engine.snapshot());
    }
    assert_eq!(told.len(), count, "each had its turn");
    // A record that ends carries its newest counters, sent or not.
    let first = bulk(0);
    let delta = engine.ingest(&sample(4_000, &[]));
    for record in &delta.connections {
        let began = &first.observations[record.id as usize - 1];
        assert_eq!(
            record.counters.map(|c| c.bytes_in),
            began.counters.map(|c| c.bytes_in + 300)
        );
    }
}

mod direction {
    use super::*;

    fn direction(sockets: &[Socket]) -> Direction {
        let mut engine = engine();
        engine.ingest(&sample(0, sockets));
        only(&engine).direction
    }

    #[test]
    fn incoming_needs_an_observed_listener() {
        let accepted = || tcp(1, "192.168.1.7:22000", "192.0.2.1:51000");
        assert_eq!(direction(&[accepted()]), Direction::Unknown);
        for listening in [
            listener(1, "*:22000"),
            listener(1, "192.168.1.7:22000"),
            // A forked helper of the same app, and launchd for a service.
            listener(2, "*:22000").path(accepted().0.process.unwrap().executable.as_deref()),
            listener(1, "*:22000").path(Some("/sbin/launchd")),
        ] {
            assert_eq!(direction(&[accepted(), listening]), Direction::Incoming);
        }
        for listening in [
            listener(2, "*:22000"),
            listener(1, "127.0.0.1:22000"),
            listener(1, "*:22000").ownerless(),
            listener(1, "*:22001"),
        ] {
            assert_eq!(direction(&[accepted(), listening]), Direction::Unknown);
        }
    }

    #[test]
    fn outgoing_needs_ports_of_a_client() {
        for (local, remote, expected) in [
            (50_000, 443, Direction::Outgoing),
            (50_000, 8_443, Direction::Outgoing),
            (10_000, 443, Direction::Outgoing),
            (10_000, 8_443, Direction::Unknown),
            (50_000, 50_001, Direction::Unknown),
            (22, 443, Direction::Unknown),
        ] {
            let socket = tcp(
                1,
                &format!("192.168.1.7:{local}"),
                &format!("192.0.2.1:{remote}"),
            );
            assert_eq!(direction(&[socket]), expected, "{local} to {remote}");
        }
        let heard = [to(1, 1), listener(2, "*:50001")];
        assert_eq!(direction(&heard), Direction::Unknown);
    }

    #[test]
    fn datagrams_are_outgoing_only_towards_service_ports() {
        assert_eq!(direction(&[to(1, 1).udp()]), Direction::Outgoing);
        let mut quic = to(1, 1);
        quic.0.transport = Transport::Quic;
        assert_eq!(direction(&[quic]), Direction::Outgoing);
        let call = tcp(1, "192.168.1.7:50000", "192.0.2.1:3478").udp();
        assert_eq!(direction(&[call]), Direction::Unknown);
        let served = tcp(1, "192.168.1.7:53", "192.0.2.1:50000").udp();
        assert_eq!(direction(&[served]), Direction::Unknown);
    }

    #[test]
    fn a_listener_seen_later_settles_it() {
        let mut engine = engine();
        let accepted = tcp(1, "192.168.1.7:22000", "192.0.2.1:51000");
        engine.ingest(&incomplete(0, std::slice::from_ref(&accepted)));
        let delta = engine.ingest(&sample(1_000, &[accepted, listener(1, "*:22000")]));
        assert_eq!(delta.connections[0].direction, Direction::Incoming);
        assert_eq!(only(&engine).direction, Direction::Incoming);
    }
}
