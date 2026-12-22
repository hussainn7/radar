//! The real collector feeding a real engine, for the end-to-end tests.

use radar_collector::SystemCollector;
use radar_core::{Engine, EngineConfig};
use radar_protocol::{
    Collector, CollectorError, CollectorEvent, CollectorHandle, ConnectionRecord, Mode, NoGeo,
    RawSnapshot,
};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, sync_channel};
use std::time::{Duration, Instant};

pub struct Session {
    pub engine: Engine,
    pub handle: Box<dyn CollectorHandle>,
    events: Receiver<CollectorEvent>,
}

impl Session {
    pub fn start(interval: Duration) -> Result<Self, CollectorError> {
        let (sender, events) = sync_channel(8);
        let handle = SystemCollector::new().start(interval, sender)?;
        let mut config = EngineConfig::new(Mode::Live);
        config.sample_interval_ms = interval.as_millis() as u64;
        Ok(Self {
            engine: Engine::new(config, Arc::new(NoGeo)),
            handle,
            events,
        })
    }

    /// Waits for one sample and gives it to the engine.
    ///
    /// # Panics
    /// If none arrives in ten seconds or the collector fails.
    pub fn next_sample(&mut self) -> RawSnapshot {
        match self.events.recv_timeout(Duration::from_secs(10)) {
            Ok(CollectorEvent::Snapshot(sample)) => {
                self.engine.ingest(&sample);
                sample
            }
            Ok(CollectorEvent::Failed(error)) => panic!("the collector failed: {error}"),
            Err(error) => panic!("no sample for ten seconds: {error}"),
        }
    }

    /// Takes samples until `done`, at most for `limit`.
    pub fn until(&mut self, limit: Duration, done: impl Fn(&[ConnectionRecord]) -> bool) -> bool {
        let deadline = Instant::now() + limit;
        while Instant::now() < deadline {
            self.next_sample();
            if done(&self.engine.snapshot().connections) {
                return true;
            }
        }
        false
    }
}
