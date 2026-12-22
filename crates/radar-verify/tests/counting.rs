//! "Endpoint" means a distinct remote address, everywhere.

use radar_protocol::AddressScope;
use radar_verify::{Proc, Rig, Sock};

#[test]
fn two_ports_and_protocols_on_one_address_are_one_endpoint() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    rig.tick(&[
        app.tcp("198.51.100.1", 443, 50_001).get(),
        app.tcp("198.51.100.1", 8_443, 50_002).get(),
        app.udp("198.51.100.1", 443, 50_003).get(),
    ]);
    let status = rig.status();
    assert_eq!(status.active_endpoints, 1);
    assert_eq!(status.active_connections, 3);
    assert_eq!(status.observed_apps, 1);
}

#[test]
fn an_endpoint_used_by_two_apps_is_counted_once() {
    let mut rig = Rig::live();
    rig.tick(&[
        Proc::app("Alpha", 1).tcp("198.51.100.1", 443, 50_001).get(),
        Proc::app("Beta", 2).tcp("198.51.100.1", 443, 50_002).get(),
        Proc::app("Beta", 2).tcp("198.51.100.2", 443, 50_003).get(),
    ]);
    let status = rig.status();
    assert_eq!(status.active_endpoints, 2);
    assert_eq!(status.active_connections, 3);
    assert_eq!(status.observed_apps, 2);
}

#[test]
fn loopback_is_listed_but_not_counted() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    rig.tick(&[
        app.tcp("127.0.0.1", 1, 50_001).get(),
        app.tcp("::1", 2, 50_002).get(),
        app.tcp("::ffff:127.0.0.1", 3, 50_003).get(),
    ]);
    assert_eq!(rig.records().len(), 3);
    assert!(
        rig.records()
            .iter()
            .all(|r| r.scope == AddressScope::Loopback)
    );
    let status = rig.status();
    assert_eq!(status.active_endpoints, 0);
    assert_eq!(status.active_connections, 0);
    assert_eq!(status.attributed_connections, 0);
    assert_eq!(status.observed_apps, 0);
}

#[test]
fn private_and_link_local_addresses_are_endpoints_without_a_place() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    rig.tick(&[
        app.tcp("192.168.77.9", 1, 50_001).get(),
        app.tcp("fe80::9%en0", 2, 50_002).get(),
        app.tcp("100.64.0.9", 3, 50_003).get(),
    ]);
    assert_eq!(rig.status().active_endpoints, 3);
    assert!(rig.records().iter().all(|r| r.place_id.is_none()));
}

#[test]
fn sockets_without_a_remote_address_are_only_counted_as_such() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    rig.tick(&[app.unconnected_udp(5_353), app.unconnected_udp(5_354)]);
    let status = rig.status();
    assert_eq!(status.sockets_without_remote, 2);
    assert_eq!(status.active_connections, 0);
    assert_eq!(status.active_endpoints, 0);
    assert_eq!(status.observed_apps, 0);
    assert!(rig.records().is_empty());
}

/// Some tools print `0.0.0.0` or `::` where others print `*`.
#[test]
fn an_unspecified_address_is_no_remote_address() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::live();
    rig.tick(&[
        app.udp("0.0.0.0", 0, 5_353).get(),
        app.udp("::", 0, 5_354).get(),
    ]);
    let status = rig.status();
    assert_eq!(status.active_endpoints, 0);
    assert_eq!(status.sockets_without_remote, 2);
}

#[test]
fn attributed_connections_have_an_owner() {
    let mut rig = Rig::live();
    rig.tick(&[
        Proc::app("Alpha", 1).tcp("198.51.100.1", 443, 50_001).get(),
        Proc::pid_only("beta", 2)
            .tcp("198.51.100.1", 443, 50_002)
            .get(),
        Sock::unowned("198.51.100.1", 443, 50_003).get(),
    ]);
    let status = rig.status();
    assert_eq!(status.active_connections, 3);
    assert_eq!(status.attributed_connections, 2);
}

/// "Unattributed" is a group for sockets without a known owner, not an app
/// that was observed.
#[test]
fn unattributed_sockets_are_not_an_app() {
    let mut rig = Rig::live();
    rig.tick(&[Sock::unowned("198.51.100.1", 443, 50_001).get()]);
    assert_eq!(rig.status().active_endpoints, 1);
    assert_eq!(rig.status().observed_apps, 0);
}

#[test]
fn a_socket_listed_twice_in_a_sample_is_one_connection() {
    let socket = Proc::app("Alpha", 1).tcp("198.51.100.1", 443, 50_001).get();
    let mut rig = Rig::live();
    rig.tick(&[socket.clone(), socket]);
    assert_eq!(rig.status().active_connections, 1);
    assert_eq!(rig.records().len(), 1);
}

#[test]
fn helpers_belong_to_the_app_that_contains_them() {
    use radar_protocol::{ObservationSource, ProcessIdentity};
    let mut helper = Proc::app("Alpha", 2).tcp("198.51.100.2", 443, 50_002).get();
    helper.process = Some(ProcessIdentity {
        pid: 2,
        start_time_ms: Some(9_000),
        name: "Alpha Helper".into(),
        executable: Some(
            "/Applications/Alpha.app/Contents/Frameworks/Alpha Helper.app/Contents/MacOS/Alpha Helper"
                .into(),
        ),
    });
    helper.source = ObservationSource::Nettop;
    let mut rig = Rig::live();
    rig.tick(&[
        Proc::app("Alpha", 1).tcp("198.51.100.1", 443, 50_001).get(),
        helper,
    ]);
    assert_eq!(rig.status().observed_apps, 1);
    assert_eq!(rig.status().active_endpoints, 2);
}
