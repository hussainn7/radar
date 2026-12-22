//! Read-only macOS connection collector. Needs no elevated privileges.

use radar_protocol::{
    CapabilityReport, Collector, CollectorError, CollectorEvent, CollectorHandle,
};
use std::sync::mpsc::SyncSender;
use std::time::Duration;

/// Observes the connections of this Mac.
#[derive(Debug, Clone, Default)]
pub struct SystemCollector {}

impl SystemCollector {
    pub fn new() -> Self {
        Self::default()
    }
}

impl Collector for SystemCollector {
    fn probe(&self) -> Result<CapabilityReport, CollectorError> {
        Err(CollectorError::Unavailable("not implemented yet".into()))
    }

    fn start(
        &self,
        _interval: Duration,
        _events: SyncSender<CollectorEvent>,
    ) -> Result<Box<dyn CollectorHandle>, CollectorError> {
        Err(CollectorError::Unavailable("not implemented yet".into()))
    }
}
