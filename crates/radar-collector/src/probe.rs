//! What Radar can see on this Mac, measured with one real sample.

use radar_protocol::{
    CapabilityReport, CollectorError, Observation, ObservationSource, Support, Transport,
};
use std::ffi::c_void;
use std::io;
use std::net::{Ipv4Addr, UdpSocket};
use std::path::Path;
use std::time::Duration;

use crate::feed::Feed;
use crate::identity::process_facts;

const INTERVAL: Duration = Duration::from_secs(1);
const PATIENCE: Duration = Duration::from_secs(5);

/// The evidence for each is under "Blind spots" in docs/COLLECTOR.md.
const BLIND_SPOTS: [&str; 7] = [
    "Connections that open and close between two samples, about one second apart, can be missed.",
    "Only the start and the end of the gap in which a connection closed are known, not the exact moment.",
    "UDP sockets that are not connected to one peer show no remote address.",
    "Name lookups are made by the macOS service mDNSResponder, so they appear under it and not under the app that asked.",
    "Work that macOS services do for an app, such as background downloads, appears under the service.",
    "With a VPN, relay or proxy, Radar sees the connection to that service, not the final destination.",
    "Radar sees addresses, ports and byte counts. It does not see website names or content.",
];

pub fn run(program: &Path) -> Result<CapabilityReport, CollectorError> {
    // A socket connected to itself: no listener and nothing is ever sent.
    let marker = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0))
        .and_then(|socket| {
            let address = socket.local_addr()?;
            socket.connect(address)?;
            Ok((socket, address.port()))
        })
        .map_err(|e| CollectorError::Io(e.to_string()))?;

    let mut feed = Feed::open(program, INTERVAL, PATIENCE)?;
    let rows = loop {
        match feed.next(None)? {
            Some(sample) if sample.complete => break sample.observations,
            _ => {}
        }
    };
    drop(feed);
    Ok(assess(&rows, marker.1, std::process::id()))
}

fn assess(rows: &[Observation], marker_port: u16, me: u32) -> CapabilityReport {
    let my_uid = process_facts(me).map(|p| p.uid);
    let mut pids: Vec<u32> = rows
        .iter()
        .filter_map(|o| o.process.as_ref().map(|p| p.pid))
        .collect();
    pids.sort_unstable();
    pids.dedup();
    // A process that exited since the sample says nothing either way.
    let facts: Vec<_> = pids
        .iter()
        .map(|&pid| (pid, process_facts(pid)))
        .filter(|(pid, facts)| facts.is_some() || is_running(*pid))
        .collect();

    let marker = rows.iter().any(|o| {
        o.local.port == Some(marker_port)
            && o.remote.port == Some(marker_port)
            && o.process.as_ref().is_some_and(|p| p.pid == me)
    });
    let others = facts
        .iter()
        .any(|(_, f)| f.as_ref().is_some_and(|f| Some(f.uid) != my_uid));
    let tcp = rows.iter().any(|o| o.transport == Transport::Tcp);
    let udp: Vec<_> = rows
        .iter()
        .filter(|o| o.transport == Transport::Udp)
        .collect();

    CapabilityReport {
        source: ObservationSource::Nettop,
        os_version: os_version(),
        sample_interval_ms: INTERVAL.as_millis() as u64,
        own_processes: if marker { Support::Yes } else { Support::No },
        // No such row may just mean that no such process has a socket.
        other_users_processes: if others {
            Support::Yes
        } else {
            Support::Unknown
        },
        process_start_time: share(facts.iter().map(|(_, f)| f.is_some())),
        // Listening sockets have no traffic of their own to count.
        byte_counters: share(
            rows.iter()
                .filter(|o| o.remote.ip.is_some())
                .map(|o| o.counters.is_some()),
        ),
        tcp: if tcp { Support::Yes } else { Support::Unknown },
        udp: share(udp.iter().map(|o| o.remote.ip.is_some())),
        blind_spots: BLIND_SPOTS.map(String::from).to_vec(),
    }
}

fn share(facts: impl Iterator<Item = bool>) -> Support {
    let (yes, no): (Vec<bool>, Vec<bool>) = facts.partition(|&fact| fact);
    match (yes.is_empty(), no.is_empty()) {
        (true, true) => Support::Unknown,
        (false, true) => Support::Yes,
        (true, false) => Support::No,
        (false, false) => Support::Partial,
    }
}

fn is_running(pid: u32) -> bool {
    // SAFETY: signal 0 only checks that the process exists.
    pid.try_into()
        .is_ok_and(|pid| unsafe { libc::kill(pid, 0) } == 0)
        || io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

fn os_version() -> String {
    let mut buffer = [0u8; 32];
    let mut length = buffer.len();
    // SAFETY: the name is a C string, and the pointer and length describe
    // `buffer`.
    let status = unsafe {
        libc::sysctlbyname(
            c"kern.osproductversion".as_ptr(),
            buffer.as_mut_ptr().cast::<c_void>(),
            &mut length,
            std::ptr::null_mut(),
            0,
        )
    };
    let text = String::from_utf8_lossy(&buffer[..length.min(buffer.len())]);
    match text.trim_end_matches('\0') {
        version if status == 0 && !version.is_empty() => format!("macOS {version}"),
        _ => "macOS".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse::tests::observation;

    #[test]
    fn support_follows_the_evidence() {
        assert_eq!(share([].into_iter()), Support::Unknown);
        assert_eq!(share([true, true].into_iter()), Support::Yes);
        assert_eq!(share([false].into_iter()), Support::No);
        assert_eq!(share([true, false].into_iter()), Support::Partial);
    }

    #[test]
    fn a_report_claims_only_what_the_rows_show() {
        let me = std::process::id();
        let report = assess(&[observation(me, "me")], 50000, me);
        // The row has our PID but is not the marker socket.
        assert_eq!(report.own_processes, Support::No);
        assert_eq!(report.other_users_processes, Support::Unknown);
        assert_eq!(report.process_start_time, Support::Yes);
        assert_eq!(report.byte_counters, Support::Yes);
        assert_eq!(report.tcp, Support::Yes);
        assert_eq!(report.udp, Support::Unknown);
        assert!(report.os_version.starts_with("macOS 1"));
    }
}
