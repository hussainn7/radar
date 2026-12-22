//! Raw observations. A collector reports only what the system exposed and
//! leaves everything else `None`; it never fills in a guess.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

use crate::Millis;

/// Clock readings taken together, when a sample was read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleTime {
    /// Wall clock. May jump when the system clock is adjusted.
    pub wall_ms: Millis,
    /// Monotonic, includes time asleep.
    pub continuous_ms: u64,
    /// Monotonic, excludes time asleep. `continuous - awake` grows by sleep.
    pub awake_ms: u64,
}

/// Where an observation came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ObservationSource {
    /// `nettop` in CSV logging mode.
    Nettop,
    /// `libproc` socket descriptors. Limited to the user's own processes.
    Libproc,
    /// `lsof` field output.
    Lsof,
    /// Synthetic demo or test data. Never mixed with real sources.
    Synthetic,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum Transport {
    Tcp,
    Udp,
    /// QUIC as reported by the system, not inferred from UDP port 443.
    Quic,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SocketState {
    Listen,
    Connecting,
    Established,
    Closing,
    Closed,
    /// Reported by the system but not one of the states above.
    Other,
}

/// Identity of a process. A PID alone is reused by the system, so two
/// identities are the same process only if PID *and* start time agree.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessIdentity {
    pub pid: u32,
    /// `None` when the system would not say (for example, the process exited
    /// before it could be looked up).
    pub start_time_ms: Option<Millis>,
    /// Name as reported by the source. May be truncated by the system.
    pub name: String,
    pub executable: Option<String>,
}

/// One side of a socket. Either half can be a wildcard, hence `None`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocketEndpoint {
    pub ip: Option<IpAddr>,
    pub port: Option<u16>,
    /// IPv6 zone, for example `en0`.
    pub zone: Option<String>,
}

/// Cumulative counters for one socket, exactly as reported.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawCounters {
    pub bytes_in: u64,
    pub bytes_out: u64,
}

/// One socket seen in one sample.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Observation {
    /// `None` when the socket has no attributable owner.
    pub process: Option<ProcessIdentity>,
    pub transport: Transport,
    pub local: SocketEndpoint,
    pub remote: SocketEndpoint,
    pub state: Option<SocketState>,
    pub interface: Option<String>,
    pub counters: Option<RawCounters>,
    pub source: ObservationSource,
}

/// Everything one sample saw. A socket missing from a complete snapshot was
/// not open *at that instant*; when it closed is unknown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawSnapshot {
    /// Increments by one per sample. A jump means samples were dropped.
    pub seq: u64,
    pub time: SampleTime,
    /// `false` if the sample was cut short. Absence then proves nothing.
    pub complete: bool,
    pub observations: Vec<Observation>,
}
