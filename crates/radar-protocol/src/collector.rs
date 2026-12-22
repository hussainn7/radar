//! The boundary a platform adapter implements.

use serde::{Deserialize, Serialize};
use std::sync::mpsc::SyncSender;
use std::time::Duration;

use crate::{ObservationSource, RawSnapshot};

/// What a collector sends. The channel is bounded: if the engine falls behind
/// the collector drops the sample (the `seq` jump records it) and never blocks
/// or buffers without limit.
#[derive(Debug, Clone, PartialEq)]
pub enum CollectorEvent {
    Snapshot(RawSnapshot),
    /// The collector stopped by itself. No more events follow.
    Failed(CollectorError),
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(tag = "code", content = "detail", rename_all = "camelCase")]
pub enum CollectorError {
    #[error("this system does not provide the tool Radar needs: {0}")]
    Unavailable(String),
    #[error("macOS did not allow the observation: {0}")]
    PermissionDenied(String),
    #[error("the output of the system tool was not recognised: {0}")]
    UnsupportedFormat(String),
    #[error("the system tool stopped unexpectedly: {0}")]
    Exited(String),
    #[error("input/output error: {0}")]
    Io(String),
}

/// How far a fact is available under the current permissions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum Support {
    Yes,
    Partial,
    No,
    Unknown,
}

/// Measured on this Mac by the probe, not assumed from the OS version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct CapabilityReport {
    pub source: ObservationSource,
    pub os_version: String,
    pub sample_interval_ms: u64,
    pub own_processes: Support,
    pub other_users_processes: Support,
    pub process_start_time: Support,
    pub byte_counters: Support,
    pub tcp: Support,
    pub udp: Support,
    /// Plain sentences shown to the user as the limits of what Radar sees.
    pub blind_spots: Vec<String>,
}

/// A source of observations. Implementations must be replaceable: nothing
/// outside the adapter may depend on how the data was obtained.
pub trait Collector: Send {
    /// Checks what is available. May run briefly; must not leave a process
    /// behind.
    fn probe(&self) -> Result<CapabilityReport, CollectorError>;

    /// Starts sampling until the handle is stopped or dropped.
    fn start(
        &self,
        interval: Duration,
        events: SyncSender<CollectorEvent>,
    ) -> Result<Box<dyn CollectorHandle>, CollectorError>;
}

/// A running collector. Dropping it must also stop it.
pub trait CollectorHandle: Send {
    /// Stops sampling and returns once threads have ended and any child
    /// process has been reaped. Safe to call twice.
    fn stop(&mut self);
}
