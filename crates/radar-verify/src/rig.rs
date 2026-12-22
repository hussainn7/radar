use radar_core::{Engine, EngineConfig};
use radar_protocol::{
    ConnectionRecord, Delta, GeoLookup, HandsOff, Mode, NoGeo, Observation, RawSnapshot, Recap,
    SampleTime, Status,
};
use std::sync::Arc;

use crate::Mirror;

/// Wall clock of the first sample in every scenario.
pub const T0: u64 = 1_000_000_000;

/// An engine with a hand-driven clock. After every message it checks that the
/// deltas sent so far add up to the engine's own snapshot.
pub struct Rig {
    pub engine: Engine,
    mirror: Mirror,
    next_seq: u64,
    time: SampleTime,
    started: bool,
    /// Off for load tests, where comparing everything each time is slow.
    pub check_mirror: bool,
}

impl Rig {
    pub fn live() -> Self {
        Self::with(EngineConfig::new(Mode::Live), Arc::new(NoGeo))
    }

    pub fn with(config: EngineConfig, geo: Arc<dyn GeoLookup>) -> Self {
        let engine = Engine::new(config, geo);
        Self {
            mirror: Mirror::new(&engine.snapshot()),
            engine,
            next_seq: 0,
            time: SampleTime {
                wall_ms: T0,
                // Unrelated to the wall clock, as on a real machine.
                continuous_ms: 7_000,
                awake_ms: 5_000,
            },
            started: false,
            check_mirror: true,
        }
    }

    /// The next sample: the first at `T0`, later ones a second apart.
    pub fn tick(&mut self, sockets: &[Observation]) -> Delta {
        self.after(1_000, sockets)
    }

    /// A complete sample `ms` after the previous one, with the Mac awake.
    pub fn after(&mut self, ms: u64, sockets: &[Observation]) -> Delta {
        self.sample(ms, ms, true, sockets)
    }

    /// A sample that was cut short.
    pub fn partial(&mut self, sockets: &[Observation]) -> Delta {
        self.sample(1_000, 1_000, false, sockets)
    }

    /// The first sample after `ms` during which the Mac slept, apart from one
    /// second awake.
    pub fn after_sleep(&mut self, ms: u64, sockets: &[Observation]) -> Delta {
        self.sample(ms, 1_000, true, sockets)
    }

    /// Someone, or NTP, changes the system clock.
    pub fn step_wall_clock(&mut self, by_ms: i64) {
        self.time.wall_ms = self.time.wall_ms.saturating_add_signed(by_ms);
    }

    /// Samples taken but never delivered.
    pub fn lose_samples(&mut self, count: u64) {
        self.next_seq += count;
    }

    pub fn sample(
        &mut self,
        elapsed: u64,
        awake: u64,
        complete: bool,
        sockets: &[Observation],
    ) -> Delta {
        if self.started {
            self.time.wall_ms += elapsed;
            self.time.continuous_ms += elapsed;
            self.time.awake_ms += awake;
        }
        self.started = true;
        let raw = RawSnapshot {
            seq: self.next_seq,
            time: self.time,
            complete,
            observations: sockets.to_vec(),
        };
        self.next_seq += 1;
        let delta = self.engine.ingest(&raw);
        self.received(delta)
    }

    /// Feeds a message the engine returned to the mirror.
    pub fn received(&mut self, delta: Delta) -> Delta {
        self.mirror.apply(&delta);
        if self.check_mirror {
            self.mirror.assert_matches(&self.engine.snapshot());
        }
        delta
    }

    pub fn start_hands_off(&mut self) {
        let delta = self.engine.start_hands_off(60_000);
        self.received(delta);
    }

    pub fn status(&self) -> Status {
        self.engine.snapshot().status
    }

    pub fn records(&self) -> Vec<ConnectionRecord> {
        self.engine.snapshot().connections
    }

    /// # Panics
    /// Unless exactly one connection has this remote port.
    pub fn by_remote_port(&self, port: u16) -> ConnectionRecord {
        let mut found: Vec<_> = self
            .records()
            .into_iter()
            .filter(|r| r.remote_port == Some(port))
            .collect();
        assert_eq!(found.len(), 1, "connections with remote port {port}");
        found.remove(0)
    }

    pub fn recap(&self) -> Option<Recap> {
        match self.engine.snapshot().hands_off {
            HandsOff::Complete { recap } => Some(recap),
            _ => None,
        }
    }
}
