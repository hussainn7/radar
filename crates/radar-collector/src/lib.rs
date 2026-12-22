//! Read-only macOS connection collector. Needs no elevated privileges.
//!
//! Sockets come from `nettop`, process identities from the kernel's process
//! table. docs/COLLECTOR.md has the measurements behind this choice.

use radar_protocol::{
    CapabilityReport, Collector, CollectorError, CollectorEvent, CollectorHandle,
};
use std::path::PathBuf;
use std::sync::mpsc::SyncSender;
use std::time::Duration;

mod clock;
mod feed;
mod identity;
mod nettop;
mod parse;
mod probe;
mod sampler;

/// Observes the connections of this Mac.
#[derive(Debug, Clone)]
pub struct SystemCollector {
    program: PathBuf,
}

impl SystemCollector {
    pub fn new() -> Self {
        Self::with_program(nettop::PROGRAM)
    }

    /// Runs another program in place of nettop, for tests.
    #[doc(hidden)]
    pub fn with_program(program: impl Into<PathBuf>) -> Self {
        Self {
            program: program.into(),
        }
    }
}

impl Default for SystemCollector {
    fn default() -> Self {
        Self::new()
    }
}

impl Collector for SystemCollector {
    fn probe(&self) -> Result<CapabilityReport, CollectorError> {
        probe::run(&self.program)
    }

    /// `interval` is rounded up to whole seconds, all that nettop supports.
    fn start(
        &self,
        interval: Duration,
        events: SyncSender<CollectorEvent>,
    ) -> Result<Box<dyn CollectorHandle>, CollectorError> {
        let handle = sampler::Sampler::start(self.program.clone(), interval, events)?;
        Ok(Box::new(handle))
    }
}
