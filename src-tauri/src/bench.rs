//! Measuring build only (`--features bench`). Replaces the demo traffic with
//! many synthetic sockets and prints what the interface measured.

use radar_fixture::bulk_snapshot;
use radar_protocol::{
    CapabilityReport, Collector, CollectorError, CollectorEvent, CollectorHandle, SampleTime,
};
use std::sync::mpsc::{RecvTimeoutError, Sender, SyncSender, channel};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Manager;

/// Sockets that close and open again in every sample.
const CHURN: usize = 50;

pub struct LoadCollector {
    sockets: usize,
}

impl LoadCollector {
    /// `RADAR_BENCH_SOCKETS` sets the number, 10,000 by default.
    pub fn from_env() -> Self {
        let sockets = std::env::var("RADAR_BENCH_SOCKETS")
            .ok()
            .and_then(|value| value.parse().ok());
        Self {
            sockets: sockets.unwrap_or(10_000),
        }
    }
}

struct Handle(#[allow(dead_code, reason = "dropping it ends the thread")] Option<Sender<()>>);

impl CollectorHandle for Handle {
    fn stop(&mut self) {
        self.0 = None;
    }
}

impl Collector for LoadCollector {
    fn probe(&self) -> Result<CapabilityReport, CollectorError> {
        Err(CollectorError::Unavailable("load test".into()))
    }

    fn start(
        &self,
        interval: Duration,
        events: SyncSender<CollectorEvent>,
    ) -> Result<Box<dyn CollectorHandle>, CollectorError> {
        let sockets = self.sockets;
        let (stop, stopped) = channel::<()>();
        std::thread::spawn(move || {
            let wall_ms = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;
            for seq in 0_u64.. {
                let elapsed = seq * interval.as_millis() as u64;
                let time = SampleTime {
                    wall_ms: wall_ms + elapsed,
                    continuous_ms: elapsed,
                    awake_ms: elapsed,
                };
                let gone = seq as usize * CHURN;
                let mut sample = bulk_snapshot(sockets + gone, seq, time);
                sample.observations.drain(..gone);
                let _ = events.try_send(CollectorEvent::Snapshot(sample));
                if stopped.recv_timeout(interval) != Err(RecvTimeoutError::Timeout) {
                    return;
                }
            }
        });
        Ok(Box::new(Handle(Some(stop))))
    }
}

/// Prints one line of measurements.
#[tauri::command]
pub fn bench_report(report: serde_json::Value) {
    println!("bench {report}");
}

pub fn allow(app: &tauri::App) -> tauri::Result<()> {
    app.add_capability(
        r#"{"identifier":"bench","windows":["main"],"permissions":["allow-bench-report"]}"#,
    )
}
