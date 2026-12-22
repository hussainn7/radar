use radar_core::{Engine, EngineConfig};
use radar_protocol::{
    CapabilityReport, Collector, CollectorError, CollectorEvent, CollectorHandle, Delta, GeoLookup,
    Mode, Phase,
};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel};
use std::thread::JoinHandle;
use std::time::Duration;

use crate::archive::{Archive, History};
use crate::outlet::{Outlet, Sink};

/// Samples waiting for the engine. More than this and the collector drops.
const SAMPLE_QUEUE: usize = 4;
const REQUEST_QUEUE: usize = 64;
const DAY_MS: u64 = 24 * 60 * 60 * 1000;

pub struct Sources {
    pub live: Arc<dyn Collector + Sync>,
    pub demo: Arc<dyn Collector + Sync>,
    pub demo_geo: Arc<dyn GeoLookup>,
}

#[derive(Debug, Clone, Copy)]
pub struct SessionConfig {
    pub interval: Duration,
    pub hands_off: Duration,
}

impl Default for SessionConfig {
    fn default() -> Self {
        Self {
            interval: Duration::from_secs(1),
            hands_off: Duration::from_secs(60),
        }
    }
}

enum Input {
    Connect(Sink),
    Disconnect,
    Acknowledge(u64),
    Resync,
    SetMode(Mode),
    StartHandsOff,
    ResetHandsOff,
    ClearHistory,
    SetGeo(Arc<dyn GeoLookup>),
    SetHistory(History),
    /// The run they belong to is attached, so leftovers of a stopped collector
    /// are recognised.
    Sample(u64, CollectorEvent),
    Probed(u64, Result<CapabilityReport, CollectorError>),
    Shutdown,
}

/// Handle to the session thread. Dropping it stops everything.
pub struct Session {
    inputs: SyncSender<Input>,
    thread: Option<JoinHandle<()>>,
}

impl Session {
    /// Starts the thread. Collection starts with the first `connect`.
    pub fn spawn(
        sources: Sources,
        geo: Arc<dyn GeoLookup>,
        config: SessionConfig,
    ) -> std::io::Result<Self> {
        let (inputs, queue) = sync_channel(REQUEST_QUEUE);
        let own = inputs.clone();
        let thread = std::thread::Builder::new()
            .name("radar-session".into())
            .spawn(move || Worker::new(sources, geo, config, own).run(&queue))?;
        Ok(Self {
            inputs,
            thread: Some(thread),
        })
    }

    pub fn connect(&self, sink: Sink) {
        self.send(Input::Connect(sink));
    }

    /// Stops collecting, including any child process, and stops sending.
    pub fn disconnect(&self) {
        self.send(Input::Disconnect);
    }

    pub fn acknowledge(&self, seq: u64) {
        self.send(Input::Acknowledge(seq));
    }

    pub fn resync(&self) {
        self.send(Input::Resync);
    }

    /// Also restarts a failed collector when the mode is unchanged.
    pub fn set_mode(&self, mode: Mode) {
        self.send(Input::SetMode(mode));
    }

    pub fn start_hands_off(&self) {
        self.send(Input::StartHandsOff);
    }

    pub fn reset_hands_off(&self) {
        self.send(Input::ResetHandsOff);
    }

    pub fn clear_history(&self) {
        self.send(Input::ClearHistory);
    }

    pub fn set_geo(&self, geo: Arc<dyn GeoLookup>) {
        self.send(Input::SetGeo(geo));
    }

    /// Turning history off deletes what was saved.
    pub fn set_history(&self, history: History) {
        self.send(Input::SetHistory(history));
    }

    /// Stops the collector and waits for the thread. Safe to call twice.
    pub fn shutdown(&mut self) {
        self.send(Input::Shutdown);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }

    fn send(&self, input: Input) {
        // Fails only after shutdown, when there is nothing left to do.
        let _ = self.inputs.send(input);
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.shutdown();
    }
}

struct Worker {
    sources: Sources,
    geo: Arc<dyn GeoLookup>,
    config: SessionConfig,
    inputs: SyncSender<Input>,
    mode: Mode,
    live: Engine,
    /// Exists only in demo mode. Never shares anything with `live`.
    demo: Option<Engine>,
    archive: Archive,
    outlet: Outlet,
    running: Option<Box<dyn CollectorHandle>>,
    run: u64,
}

impl Worker {
    fn new(
        sources: Sources,
        geo: Arc<dyn GeoLookup>,
        config: SessionConfig,
        inputs: SyncSender<Input>,
    ) -> Self {
        Self {
            live: Engine::new(engine_config(Mode::Live, config), geo.clone()),
            sources,
            geo,
            config,
            inputs,
            mode: Mode::Live,
            demo: None,
            archive: Archive::default(),
            outlet: Outlet::default(),
            running: None,
            run: 0,
        }
    }

    fn run(mut self, queue: &Receiver<Input>) {
        let patience = self.config.interval * 7 / 2;
        loop {
            match queue.recv_timeout(patience) {
                Ok(Input::Shutdown) | Err(RecvTimeoutError::Disconnected) => break,
                Ok(input) => self.handle(input),
                Err(RecvTimeoutError::Timeout) => {
                    if self.running.is_some() {
                        self.set_phase(Phase::Stalled);
                    }
                }
            }
        }
        self.stop();
    }

    fn handle(&mut self, input: Input) {
        match input {
            Input::Connect(sink) => {
                self.outlet.open(sink);
                if self.running.is_none() {
                    self.start();
                }
                self.send_snapshot();
            }
            Input::Disconnect => {
                self.outlet.close();
                self.stop();
            }
            Input::Acknowledge(seq) => {
                if self.outlet.acknowledge(seq) {
                    self.send_snapshot();
                }
            }
            Input::Resync => self.send_snapshot(),
            Input::SetMode(mode) => {
                self.stop();
                self.mode = mode;
                self.demo = (mode == Mode::Demo).then(|| {
                    Engine::new(
                        engine_config(Mode::Demo, self.config),
                        self.sources.demo_geo.clone(),
                    )
                });
                self.start();
                self.send_snapshot();
            }
            Input::StartHandsOff => {
                let duration = self.config.hands_off.as_millis() as u64;
                let delta = self.engine().start_hands_off(duration);
                self.send_delta(delta);
            }
            Input::ResetHandsOff => {
                let delta = self.engine().reset_hands_off();
                self.send_delta(delta);
            }
            Input::ClearHistory => {
                // Also from demo mode: the request is about the real history.
                self.live.clear_history();
                self.archive.clear();
                self.engine().clear_history();
                self.send_snapshot();
            }
            Input::SetGeo(geo) => {
                self.geo = geo.clone();
                self.live.set_geo(geo);
                self.send_snapshot();
            }
            Input::SetHistory(history) => {
                let limits = EngineConfig::new(Mode::Live);
                self.live.set_history_window(match history.retention_days {
                    Some(days) => u64::from(days) * DAY_MS,
                    None => limits.history_ms,
                });
                self.archive
                    .configure(&history, &mut self.live, limits.max_records);
                self.send_snapshot();
            }
            Input::Sample(run, _) | Input::Probed(run, _) if run != self.run => {}
            Input::Sample(_, CollectorEvent::Snapshot(sample)) => {
                let delta = self.engine().ingest(&sample);
                if self.demo.is_none() {
                    self.archive.append(&delta, &self.live);
                }
                self.send_delta(delta);
            }
            Input::Sample(_, CollectorEvent::Failed(error)) => {
                self.stop();
                self.set_phase(Phase::Failed { error });
            }
            Input::Probed(_, report) => {
                // A failed probe is not fatal: collection reports its own
                // errors, and the interface shows the limits as unknown.
                if let Ok(report) = report {
                    self.engine().set_capabilities(report);
                    self.send_snapshot();
                }
            }
            Input::Shutdown => {}
        }
    }

    fn engine(&mut self) -> &mut Engine {
        self.demo.as_mut().unwrap_or(&mut self.live)
    }

    fn send_snapshot(&mut self) {
        let mut snapshot = self.engine().snapshot();
        snapshot.status.history = self.archive.status();
        self.outlet.snapshot(snapshot);
    }

    fn send_delta(&mut self, mut delta: Delta) {
        delta.status.history = self.archive.status();
        self.outlet.delta(delta);
    }

    fn set_phase(&mut self, phase: Phase) {
        let delta = self.engine().set_phase(phase);
        self.send_delta(delta);
    }

    fn start(&mut self) {
        self.run += 1;
        let run = self.run;
        let collector = match self.mode {
            Mode::Live => self.sources.live.clone(),
            Mode::Demo => self.sources.demo.clone(),
        };
        self.engine().set_phase(Phase::Starting);

        let (samples, received) = sync_channel(SAMPLE_QUEUE);
        match collector.start(self.config.interval, samples) {
            Ok(handle) => {
                self.running = Some(handle);
                let inputs = self.inputs.clone();
                // Blocking here is what fills the small sample queue, which in
                // turn makes the collector drop instead of buffering. Ends when
                // the collector lets go of its end or the session is gone.
                let forwarder = std::thread::Builder::new()
                    .name("radar-samples".into())
                    .spawn(move || {
                        for event in received {
                            if inputs.send(Input::Sample(run, event)).is_err() {
                                return;
                            }
                        }
                    });
                if let Err(error) = forwarder {
                    let error = CollectorError::Io(error.to_string());
                    self.stop();
                    self.engine().set_phase(Phase::Failed { error });
                    return;
                }
            }
            Err(error) => {
                self.engine().set_phase(Phase::Failed { error });
                return;
            }
        }

        let inputs = self.inputs.clone();
        // Detached on purpose: a probe is short and its result is ignored if
        // the run has changed.
        let _ = std::thread::Builder::new()
            .name("radar-probe".into())
            .spawn(move || {
                let _ = inputs.send(Input::Probed(run, collector.probe()));
            });
    }

    fn stop(&mut self) {
        let Some(mut collector) = self.running.take() else {
            return;
        };
        collector.stop();
        drop(collector);
        // Anything of this run still queued is now ignored.
        self.run += 1;
        self.engine().note_not_collecting();
        self.engine().set_phase(Phase::Stopped);
        if self.demo.is_none() {
            self.archive.finish(&self.live);
        }
    }
}

fn engine_config(mode: Mode, config: SessionConfig) -> EngineConfig {
    let mut engine = EngineConfig::new(mode);
    engine.sample_interval_ms = config.interval.as_millis() as u64;
    engine
}
