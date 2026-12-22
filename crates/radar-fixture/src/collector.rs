use radar_protocol::{
    CapabilityReport, Collector, CollectorError, CollectorEvent, CollectorHandle,
    ObservationSource, SampleTime, Support,
};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, SyncSender, TrySendError, channel};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::Scenario;

/// Plays the [`Scenario`] in real time.
#[derive(Debug, Clone, Copy, Default)]
pub struct DemoCollector {
    scenario: Scenario,
    /// Seconds of synthetic past delivered at once on start.
    backfill: u64,
}

impl DemoCollector {
    pub fn new(scenario: Scenario, backfill: u64) -> Self {
        Self { scenario, backfill }
    }
}

impl Collector for DemoCollector {
    fn probe(&self) -> Result<CapabilityReport, CollectorError> {
        Ok(CapabilityReport {
            source: ObservationSource::Synthetic,
            os_version: "Demo".into(),
            sample_interval_ms: 1000,
            own_processes: Support::Yes,
            other_users_processes: Support::Yes,
            process_start_time: Support::Yes,
            byte_counters: Support::Partial,
            tcp: Support::Yes,
            udp: Support::Yes,
            blind_spots: vec!["Demo data. Every app, address and location is made up.".into()],
        })
    }

    fn start(
        &self,
        interval: Duration,
        events: SyncSender<CollectorEvent>,
    ) -> Result<Box<dyn CollectorHandle>, CollectorError> {
        let (stop, stopped) = channel();
        let demo = *self;
        let thread = std::thread::Builder::new()
            .name("radar-demo".into())
            .spawn(move || demo.run(interval, &events, &stopped))
            .map_err(|e| CollectorError::Io(e.to_string()))?;
        Ok(Box::new(Handle {
            stop: Some(stop),
            thread: Some(thread),
        }))
    }
}

impl DemoCollector {
    fn run(&self, interval: Duration, events: &SyncSender<CollectorEvent>, stop: &Receiver<()>) {
        let started = Instant::now();
        let wall = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let past = self.backfill * 1000;
        let base = SampleTime {
            wall_ms: wall.saturating_sub(past),
            continuous_ms: 0,
            awake_ms: 0,
        };
        for tick in 0..self.backfill {
            let mut event = CollectorEvent::Snapshot(self.scenario.snapshot(tick, base));
            // Unlike live samples the past must not be dropped, so wait for
            // room but stay stoppable.
            loop {
                match events.try_send(event) {
                    Ok(()) => break,
                    Err(TrySendError::Full(back)) => event = back,
                    Err(TrySendError::Disconnected(_)) => return,
                }
                match stop.recv_timeout(Duration::from_millis(2)) {
                    Err(RecvTimeoutError::Timeout) => {}
                    Ok(()) | Err(RecvTimeoutError::Disconnected) => return,
                }
            }
        }
        let mut tick = self.backfill;
        loop {
            let snapshot = self.scenario.snapshot(tick, base);
            match events.try_send(CollectorEvent::Snapshot(snapshot)) {
                Ok(()) | Err(TrySendError::Full(_)) => {}
                Err(TrySendError::Disconnected(_)) => return,
            }
            tick += 1;
            let due = started + interval * (tick - self.backfill) as u32;
            match stop.recv_timeout(due.saturating_duration_since(Instant::now())) {
                Err(RecvTimeoutError::Timeout) => {}
                Ok(()) | Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }
}

struct Handle {
    stop: Option<Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl CollectorHandle for Handle {
    fn stop(&mut self) {
        self.stop.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        self.stop();
    }
}
