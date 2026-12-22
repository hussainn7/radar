//! Messages for the interface. Everything here is bounded and already
//! aggregated; the interface filters by playhead and draws.

use serde::{Deserialize, Serialize};
#[cfg(test)]
use ts_rs::TS;

use crate::{CapabilityReport, CollectorError, Millis, ObservationSource, SocketState, Transport};

pub type ConnectionId = u64;

/// What kind of address the remote side has. Only `Public` can be placed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AddressScope {
    Public,
    Private,
    Loopback,
    LinkLocal,
    Multicast,
    /// Reserved, documentation and other special ranges.
    Reserved,
    /// No usable address was reported.
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    /// This Mac appears to have opened the connection.
    Outgoing,
    /// The local port was observed listening in the same process, in another
    /// one of the same app, or in `launchd` on behalf of a service.
    Incoming,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AppKind {
    App,
    System,
    CommandLine,
    /// Sockets without an attributable owner are grouped here.
    Unattributed,
}

/// Processes grouped the way a person thinks of them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct App {
    pub id: String,
    /// What to show.
    pub name: String,
    /// The technical name, if `name` is a plainer one, as with "apsd" for "Push
    /// notifications".
    #[serde(default)]
    pub alias: Option<String>,
    pub kind: AppKind,
}

/// How well the owning process is known.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum Attribution {
    /// PID and start time are both known.
    Verified,
    /// A PID and name without a start time. PID reuse cannot be ruled out.
    PidOnly,
    Missing,
}

/// Cumulative bytes observed for a connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Counters {
    pub bytes_in: u64,
    pub bytes_out: u64,
    /// `false` once a reset or an impossible value was seen. Hide them then.
    pub reliable: bool,
}

/// A connection that is no longer observed. It closed somewhere between the
/// two times. The exact moment is unknown and must not be presented as known.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Ending {
    pub last_seen: Millis,
    pub missing_at: Millis,
}

/// One observed relationship between a process and a remote address.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ConnectionRecord {
    pub id: ConnectionId,
    pub app_id: String,
    pub pid: Option<u32>,
    pub process_name: Option<String>,
    pub attribution: Attribution,
    pub transport: Transport,
    pub direction: Direction,
    pub state: Option<SocketState>,
    /// Identity of the remote side: its address, without the port. Two ports on
    /// one address are one endpoint.
    pub endpoint_id: String,
    pub remote_ip: Option<String>,
    pub remote_port: Option<u16>,
    pub local_port: Option<u16>,
    pub interface: Option<String>,
    pub scope: AddressScope,
    /// `None` keeps the endpoint in the list as unmapped.
    pub place_id: Option<String>,
    /// Who runs the network of the endpoint, such as "Google". Not necessarily
    /// who runs the service: many rent space at a few large companies.
    #[serde(default)]
    pub company: Option<String>,
    pub first_seen: Millis,
    /// Already open in the first sample, or in the first after a gap, so it
    /// started at some unknown time before `first_seen`.
    pub preexisting: bool,
    /// `None` while still observed.
    pub ended: Option<Ending>,
    pub counters: Option<Counters>,
    pub source: ObservationSource,
}

/// How coarse a location is. It describes the database entry, not the machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum PlacePrecision {
    City,
    Region,
    Country,
}

/// An approximate area taken from the local database.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub id: String,
    pub label: String,
    pub country_code: Option<String>,
    pub lat: f64,
    pub lon: f64,
    pub precision: PlacePrecision,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum GapReason {
    Sleep,
    /// Samples were late or dropped while the Mac was awake.
    Stalled,
    /// Radar was not collecting (closed, stopped or in demo mode).
    NotCollecting,
}

/// A stretch with no observations. Nothing is claimed about it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Gap {
    pub start: Millis,
    pub end: Millis,
    pub reason: GapReason,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Live,
    Demo,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum Phase {
    Starting,
    Collecting,
    /// No sample arrived for several intervals.
    Stalled,
    Failed {
        error: CollectorError,
    },
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GeoStatus {
    /// No database: every endpoint stays in the list as unmapped.
    Missing,
    Ready {
        name: String,
        built: Option<String>,
        attribution: Option<String>,
        imported: bool,
    },
    Failed {
        reason: String,
    },
}

/// Traffic of one group (an app, a country or a company) within an
/// [`ActivityBucket`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct GroupActivity {
    /// App id, ISO country code or name of the company.
    pub key: String,
    pub bytes_in: u64,
    pub bytes_out: u64,
    pub new_connections: u32,
    /// Most open at once in any sample of the bucket.
    pub open_connections: u32,
    /// Distinct remote endpoints seen in the bucket.
    pub endpoints: u32,
}

/// What happened in one short, fixed stretch of time. Loopback is excluded.
///
/// Bytes are differences between two samples of the same connection with
/// reliable counters. A new connection counts from its first byte. What one
/// that was already open when first seen had carried until then is not
/// included, so bytes are a lower bound.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ActivityBucket {
    /// Multiple of `duration_ms`.
    pub start: Millis,
    pub duration_ms: u64,
    /// How much of it was covered by samples. Divide by this for a rate.
    pub observed_ms: u64,
    pub bytes_in: u64,
    pub bytes_out: u64,
    pub new_connections: u32,
    pub open_connections: u32,
    pub endpoints: u32,
    /// Busiest first, capped. The totals above include what was left out.
    pub apps: Vec<GroupActivity>,
    /// Placed endpoints only, busiest first, capped.
    pub countries: Vec<GroupActivity>,
    /// Endpoints with a known company only, busiest first, capped.
    #[serde(default)]
    pub companies: Vec<GroupActivity>,
}

/// Whether history is being written to disk.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum HistoryStatus {
    #[default]
    MemoryOnly,
    Saving,
    Failed {
        reason: String,
    },
}

/// The status line. Counts describe the newest sample, not the history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub mode: Mode,
    pub phase: Phase,
    /// Apps with at least one open remote endpoint (loopback excluded). Sockets
    /// without a known owner are not an app.
    pub observed_apps: u32,
    /// Distinct remote endpoints currently open (loopback excluded).
    pub active_endpoints: u32,
    /// Open connections to them with a verified or PID-only owner.
    pub attributed_connections: u32,
    pub active_connections: u32,
    /// Sockets that exposed no remote address (typically unconnected UDP). They
    /// are counted here and nowhere else.
    pub sockets_without_remote: u32,
    pub dropped_samples: u64,
    pub geo: GeoStatus,
    /// `None` until the probe finished.
    pub capabilities: Option<CapabilityReport>,
    /// The engine only keeps memory; what writes to disk fills this in.
    #[serde(default)]
    pub history: HistoryStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RecapApp {
    pub app_id: String,
    pub name: String,
    /// Distinct remote endpoints observed during the interval. Ranking key.
    pub endpoints: u32,
    /// Not observed for this app in the retained history before the interval.
    pub new_endpoints: u32,
    /// Already open when the interval began.
    pub preexisting_endpoints: u32,
    pub new_connections: u32,
    /// Observed during the interval, with the limits of [`ActivityBucket`].
    pub bytes_in: u64,
    pub bytes_out: u64,
    /// Distinct countries of the placed endpoints.
    pub countries: u32,
}

/// Result of Hands Off. Says what was observed, never why, and never that the
/// user was idle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Recap {
    pub started_at: Millis,
    pub ended_at: Millis,
    /// Time in the interval actually covered by samples.
    pub observed_ms: u64,
    pub gaps: Vec<Gap>,
    /// Most distinct endpoints first; ties by name.
    pub apps: Vec<RecapApp>,
    /// Distinct across all apps, so not the sum of the rows.
    pub endpoints: u32,
    pub new_endpoints: u32,
    pub preexisting_endpoints: u32,
    pub bytes_in: u64,
    pub bytes_out: u64,
    /// Distinct across all apps.
    pub countries: u32,
    /// Records were left out because of the memory limit, so every count is a
    /// minimum.
    pub truncated: bool,
    /// One factual sentence.
    pub highlight: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum HandsOff {
    Idle,
    Running { started_at: Millis, ends_at: Millis },
    Complete { recap: Recap },
}

/// Counter update for a connection the interface already has.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct CounterUpdate {
    pub id: ConnectionId,
    pub counters: Counters,
}

/// Complete state. Sent first, after a reset, and when the interface lagged.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub version: u32,
    pub seq: u64,
    /// Engine time of the newest sample. Open connections were observed up to
    /// here.
    pub now: Millis,
    /// Oldest time still covered by the history.
    pub history_start: Millis,
    pub status: Status,
    pub apps: Vec<App>,
    pub places: Vec<Place>,
    pub connections: Vec<ConnectionRecord>,
    pub gaps: Vec<Gap>,
    /// Oldest first. Stretches without samples have no bucket.
    pub activity: Vec<ActivityBucket>,
    pub hands_off: HandsOff,
}

/// Changes since `seq - 1`. A different `seq` means a message was missed and
/// the interface must ask for a snapshot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Delta {
    pub seq: u64,
    pub now: Millis,
    pub history_start: Millis,
    pub status: Status,
    /// New or changed. Apps and places are never removed by a delta.
    pub apps: Vec<App>,
    pub places: Vec<Place>,
    /// New or changed, replacing any record with the same id.
    pub connections: Vec<ConnectionRecord>,
    pub counters: Vec<CounterUpdate>,
    pub evicted: Vec<ConnectionId>,
    /// New gaps only.
    pub gaps: Vec<Gap>,
    /// New or changed, oldest first, replacing any bucket with the same start.
    /// Only the buckets of the newest 30 minutes are kept.
    pub activity: Vec<ActivityBucket>,
    /// `None` if unchanged.
    pub hands_off: Option<HandsOff>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(tag = "type", rename_all = "camelCase")]
#[allow(clippy::large_enum_variant)]
pub enum EngineMessage {
    Snapshot(Snapshot),
    Delta(Delta),
}

/// Where arcs start. Radar never works out where the user is.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Origin {
    /// A hub above the globe that stands for no location.
    #[default]
    Neutral,
    Chosen {
        label: String,
        lat: f64,
        lon: f64,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub origin: Origin,
    /// Off by default: history is in memory only.
    pub keep_history: bool,
    /// Days kept on disk when `keep_history` is on. 1 to 30.
    pub retention_days: u16,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            origin: Origin::Neutral,
            keep_history: false,
            retention_days: 7,
        }
    }
}

/// Error returned by a command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, thiserror::Error)]
#[cfg_attr(test, derive(TS), ts(export))]
#[serde(rename_all = "camelCase")]
#[error("{message}")]
pub struct CommandError {
    pub code: String,
    pub message: String,
}
