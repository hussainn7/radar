//! Runs the real nettop. `cargo test -p radar-collector -- --ignored`

use radar_collector::SystemCollector;
use radar_protocol::{
    Collector, CollectorEvent, Observation, RawSnapshot, SocketState, Support, Transport,
};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::mpsc::{Receiver, sync_channel};
use std::time::Duration;

fn snapshot(received: &Receiver<CollectorEvent>) -> RawSnapshot {
    match received.recv_timeout(Duration::from_secs(10)) {
        Ok(CollectorEvent::Snapshot(snapshot)) => snapshot,
        other => panic!("expected a snapshot, got {other:?}"),
    }
}

fn find(sample: &RawSnapshot, local: SocketAddr, remote: SocketAddr) -> Option<&Observation> {
    sample.observations.iter().find(|o| {
        (o.local.ip, o.local.port) == (Some(local.ip()), Some(local.port()))
            && (o.remote.ip, o.remote.port) == (Some(remote.ip()), Some(remote.port()))
    })
}

fn assert_no_children() {
    // SAFETY: the status is not wanted, so a null pointer is allowed.
    let status = unsafe { libc::waitpid(-1, std::ptr::null_mut(), libc::WNOHANG) };
    let error = std::io::Error::last_os_error();
    assert_eq!(status, -1, "a child process remains");
    assert_eq!(error.raw_os_error(), Some(libc::ECHILD));
}

#[test]
#[ignore = "runs the real nettop"]
fn finds_the_connections_of_this_process() {
    let collector = SystemCollector::new();
    let report = collector.probe().expect("nettop works here");
    assert_eq!(report.own_processes, Support::Yes);
    assert_eq!(report.other_users_processes, Support::Yes);
    assert_eq!(report.process_start_time, Support::Yes);
    assert_eq!(report.tcp, Support::Yes);
    assert_no_children();

    let mut pairs = Vec::new();
    for host in ["127.0.0.1:0", "[::1]:0"] {
        let listener = TcpListener::bind(host).expect("loopback works");
        let address = listener.local_addr().expect("it is bound");
        let mut client = TcpStream::connect(address).expect("it is listening");
        let (mut server, _) = listener.accept().expect("a client connected");
        client.write_all(&[1; 1000]).expect("it is connected");
        server.read_exact(&mut [0; 1000]).expect("it was sent");
        pairs.push((client, server, listener));
    }
    let udp = UdpSocket::bind("127.0.0.1:0").expect("loopback works");
    let udp_address = udp.local_addr().expect("it is bound");
    udp.connect(udp_address).expect("loopback works");

    let (events, received) = sync_channel(4);
    let mut handle = collector
        .start(Duration::from_secs(1), events)
        .expect("nettop works here");
    let first = snapshot(&received);
    let second = snapshot(&received);
    handle.stop();
    assert_no_children();

    assert_eq!((first.seq, second.seq), (1, 2));
    assert!(first.complete && second.complete);
    // How far apart varies: nettop counts its first interval from its launch.
    assert!(first.time.continuous_ms < second.time.continuous_ms);
    assert!(first.time.awake_ms < second.time.awake_ms);

    let path = std::env::current_exe().expect("this test has a path");
    let assert_mine = |o: &Observation| {
        let process = o.process.as_ref().expect("it has an owner");
        assert_eq!(process.pid, std::process::id());
        assert!(process.start_time_ms.is_some());
        assert_eq!(process.executable.as_deref(), path.to_str());
        assert_eq!(o.interface.as_deref(), Some("lo0"));
    };
    for sample in [&first, &second] {
        for (client, server, listener) in &pairs {
            let client = client.local_addr().expect("it is connected");
            let server = server.local_addr().expect("it is connected");
            let out = find(sample, client, server).expect("the client side is listed");
            let back = find(sample, server, client).expect("the server side is listed");
            for side in [out, back] {
                assert_mine(side);
                assert_eq!(side.transport, Transport::Tcp);
                assert_eq!(side.state, Some(SocketState::Established));
            }
            assert_eq!(out.counters.map(|c| c.bytes_out), Some(1000));
            assert_eq!(back.counters.map(|c| c.bytes_in), Some(1000));
            let port = listener.local_addr().expect("it is bound").port();
            assert!(
                sample.observations.iter().any(|o| {
                    o.state == Some(SocketState::Listen) && o.local.port == Some(port)
                })
            );
        }
        let row = find(sample, udp_address, udp_address).expect("the UDP socket is listed");
        assert_mine(row);
        assert_eq!(row.transport, Transport::Udp);
    }
}
