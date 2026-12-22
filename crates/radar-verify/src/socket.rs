use radar_protocol::{
    Observation, ObservationSource, ProcessIdentity, RawCounters, SocketEndpoint, SocketState,
    Transport,
};
use std::net::IpAddr;

/// A process as a collector would report it.
#[derive(Debug, Clone)]
pub struct Proc(ProcessIdentity);

impl Proc {
    /// An application bundle with a known start time.
    pub fn app(name: &str, pid: u32) -> Self {
        Self(ProcessIdentity {
            pid,
            start_time_ms: Some(500_000 + u64::from(pid)),
            name: name.into(),
            executable: Some(format!("/Applications/{name}.app/Contents/MacOS/{name}")),
        })
    }

    pub fn started_at(mut self, ms: u64) -> Self {
        self.0.start_time_ms = Some(ms);
        self
    }

    /// Only a PID and a name, as when the process could not be looked up.
    pub fn pid_only(name: &str, pid: u32) -> Self {
        Self(ProcessIdentity {
            pid,
            start_time_ms: None,
            name: name.into(),
            executable: None,
        })
    }

    pub fn tcp(&self, remote: &str, remote_port: u16, local_port: u16) -> Sock {
        Sock::new(Some(self), Transport::Tcp, remote, remote_port, local_port)
    }

    pub fn udp(&self, remote: &str, remote_port: u16, local_port: u16) -> Sock {
        Sock::new(Some(self), Transport::Udp, remote, remote_port, local_port)
    }

    /// A UDP socket that is bound but not connected.
    pub fn unconnected_udp(&self, local_port: u16) -> Observation {
        let mut observation = self.udp("192.0.2.1", 1, local_port).get();
        observation.remote = SocketEndpoint {
            ip: None,
            port: None,
            zone: None,
        };
        observation
    }

    pub fn listener(&self, local_port: u16) -> Observation {
        let mut observation = self.tcp("192.0.2.1", 1, local_port).get();
        observation.local.ip = None;
        observation.remote = SocketEndpoint {
            ip: None,
            port: None,
            zone: None,
        };
        observation.state = Some(SocketState::Listen);
        observation
    }
}

/// Builds one [`Observation`].
#[derive(Debug, Clone)]
pub struct Sock(Observation);

impl Sock {
    /// `remote` is an address, optionally with a zone: `fe80::1%en0`.
    ///
    /// # Panics
    /// If `remote` is not an address. Only literals are used in tests.
    pub fn new(
        process: Option<&Proc>,
        transport: Transport,
        remote: &str,
        remote_port: u16,
        local_port: u16,
    ) -> Self {
        let (ip, zone) = match remote.split_once('%') {
            Some((ip, zone)) => (ip, Some(zone.to_owned())),
            None => (remote, None),
        };
        let ip: IpAddr = ip.parse().expect("a literal address");
        let local = match ip {
            _ if ip.is_loopback() => ip,
            IpAddr::V4(_) => IpAddr::from([192, 168, 77, 2]),
            IpAddr::V6(_) => IpAddr::from([0xfd00, 0, 0, 0, 0, 0, 0, 2]),
        };
        Self(Observation {
            process: process.map(|p| p.0.clone()),
            transport,
            local: SocketEndpoint {
                ip: Some(local),
                port: Some(local_port),
                zone: None,
            },
            remote: SocketEndpoint {
                ip: Some(ip),
                port: Some(remote_port),
                zone,
            },
            state: (transport == Transport::Tcp).then_some(SocketState::Established),
            interface: Some(if ip.is_loopback() { "lo0" } else { "en0" }.into()),
            counters: None,
            source: ObservationSource::Nettop,
        })
    }

    /// A TCP socket whose owner the system did not reveal.
    pub fn unowned(remote: &str, remote_port: u16, local_port: u16) -> Self {
        Self::new(None, Transport::Tcp, remote, remote_port, local_port)
    }

    pub fn bytes(mut self, bytes_in: u64, bytes_out: u64) -> Self {
        self.0.counters = Some(RawCounters {
            bytes_in,
            bytes_out,
        });
        self
    }

    pub fn state(mut self, state: SocketState) -> Self {
        self.0.state = Some(state);
        self
    }

    pub fn source(mut self, source: ObservationSource) -> Self {
        self.0.source = source;
        self
    }

    pub fn get(self) -> Observation {
        self.0
    }
}
