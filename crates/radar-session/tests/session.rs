//! Runs the real thread against scripted collectors. No test waits for real
//! time beyond a few milliseconds of thread hand-over.

use radar_fixture::{DemoGeo, Scenario};
use radar_protocol::{
    CapabilityReport, Collector, CollectorError, CollectorEvent, CollectorHandle, EngineMessage,
    GapReason, HandsOff, HistoryStatus, Mode, NoGeo, ObservationSource, Phase, RawSnapshot,
    SampleTime, Snapshot,
};
use radar_session::{History, Session, SessionConfig, Sources};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, SyncSender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const PATIENCE: Duration = Duration::from_secs(10);

/// Lets the test send the samples.
#[derive(Default)]
struct Scripted {
    /// Relabels samples, because a live engine refuses synthetic ones.
    live: bool,
    events: Mutex<Option<SyncSender<CollectorEvent>>>,
    starts: AtomicUsize,
    running: Arc<AtomicUsize>,
}

struct ScriptedHandle(Arc<AtomicUsize>, bool);

impl Scripted {
    fn emit(&self, event: CollectorEvent) {
        let events = self.events.lock().unwrap().clone().expect("started");
        events.send(event).expect("session listens");
    }

    fn sample(&self, tick: u64) {
        self.send(sample(tick));
    }

    fn send(&self, mut sample: RawSnapshot) {
        if self.live {
            for observation in &mut sample.observations {
                observation.source = ObservationSource::Nettop;
            }
        }
        self.emit(CollectorEvent::Snapshot(sample));
    }
}

impl Collector for Scripted {
    fn probe(&self) -> Result<CapabilityReport, CollectorError> {
        Err(CollectorError::Unavailable("not in this test".into()))
    }

    fn start(
        &self,
        _: Duration,
        events: SyncSender<CollectorEvent>,
    ) -> Result<Box<dyn CollectorHandle>, CollectorError> {
        *self.events.lock().unwrap() = Some(events);
        self.starts.fetch_add(1, Ordering::SeqCst);
        self.running.fetch_add(1, Ordering::SeqCst);
        Ok(Box::new(ScriptedHandle(self.running.clone(), true)))
    }
}

impl CollectorHandle for ScriptedHandle {
    fn stop(&mut self) {
        if std::mem::take(&mut self.1) {
            self.0.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

impl Drop for ScriptedHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

fn sample(tick: u64) -> RawSnapshot {
    Scenario::default().snapshot(
        tick,
        SampleTime {
            wall_ms: 1_767_225_600_000,
            continuous_ms: 0,
            awake_ms: 0,
        },
    )
}

struct Bench {
    session: Session,
    live: Arc<Scripted>,
    demo: Arc<Scripted>,
}

impl Bench {
    fn new() -> Self {
        let live = Arc::new(Scripted {
            live: true,
            ..Scripted::default()
        });
        let demo = Arc::new(Scripted::default());
        let session = Session::spawn(
            Sources {
                live: ScriptedRef(live.clone()).into(),
                demo: ScriptedRef(demo.clone()).into(),
                demo_geo: Arc::new(DemoGeo),
            },
            Arc::new(NoGeo),
            SessionConfig {
                // Long, so that a slow test machine is never "stalled".
                interval: Duration::from_secs(1),
                hands_off: Duration::from_secs(5),
            },
        )
        .unwrap();
        Self {
            session,
            live,
            demo,
        }
    }

    fn connect(&self) -> Receiver<EngineMessage> {
        let (sink, messages) = channel();
        self.session
            .connect(Box::new(move |message| sink.send(message).is_ok()));
        messages
    }
}

struct ScriptedRef(Arc<Scripted>);

impl From<ScriptedRef> for Arc<dyn Collector + Sync> {
    fn from(value: ScriptedRef) -> Self {
        value.0
    }
}

fn next(messages: &Receiver<EngineMessage>) -> EngineMessage {
    messages.recv_timeout(PATIENCE).expect("a message")
}

fn snapshot(messages: &Receiver<EngineMessage>) -> Snapshot {
    loop {
        if let EngineMessage::Snapshot(snapshot) = next(messages) {
            return snapshot;
        }
    }
}

fn seq(message: &EngineMessage) -> u64 {
    match message {
        EngineMessage::Snapshot(m) => m.seq,
        EngineMessage::Delta(m) => m.seq,
    }
}

#[test]
fn begins_with_a_snapshot_and_continues_without_holes() {
    let bench = Bench::new();
    let messages = bench.connect();
    let first = snapshot(&messages);
    assert_eq!(first.status.mode, Mode::Live);
    let mut expected = first.seq;
    for tick in 0..5 {
        bench.live.sample(tick);
        expected += 1;
        let message = next(&messages);
        assert_eq!(seq(&message), expected);
        bench.session.acknowledge(expected);
    }
}

#[test]
fn a_silent_interface_gets_one_snapshot_when_it_returns() {
    let bench = Bench::new();
    let messages = bench.connect();
    let mut last = snapshot(&messages).seq;
    for tick in 0..40 {
        bench.live.sample(tick);
    }
    // Only the window arrives, however many samples were taken.
    let mut received = 0;
    while let Ok(message) = messages.recv_timeout(Duration::from_millis(300)) {
        last = seq(&message);
        received += 1;
    }
    assert!((1..=8).contains(&received), "{received} unacknowledged");

    bench.session.acknowledge(last);
    let caught_up = snapshot(&messages);
    assert!(caught_up.seq > last);
    assert!(!caught_up.connections.is_empty());
}

#[test]
fn demo_and_live_never_mix() {
    let bench = Bench::new();
    let messages = bench.connect();
    snapshot(&messages);
    bench.live.sample(0);
    let live = next(&messages);
    let EngineMessage::Delta(live) = live else {
        panic!("a delta");
    };
    assert!(!live.connections.is_empty());
    assert!(live.connections.iter().all(|c| c.place_id.is_none()));

    bench.session.set_mode(Mode::Demo);
    let demo = snapshot(&messages);
    assert_eq!(demo.status.mode, Mode::Demo);
    assert!(demo.connections.is_empty(), "a fresh engine");
    assert_eq!(bench.live.running.load(Ordering::SeqCst), 0);
    bench.demo.sample(0);
    let EngineMessage::Delta(shown) = next(&messages) else {
        panic!("a delta");
    };
    assert!(shown.connections.iter().any(|c| c.place_id.is_some()));

    bench.session.set_mode(Mode::Live);
    let back = snapshot(&messages);
    assert_eq!(back.status.mode, Mode::Live);
    assert_eq!(back.connections.len(), live.connections.len());
    assert_eq!(bench.demo.running.load(Ordering::SeqCst), 0);

    // The time in demo mode is a gap in the live history, not a stall.
    bench.live.sample(600);
    let EngineMessage::Delta(resumed) = next(&messages) else {
        panic!("a delta");
    };
    assert_eq!(resumed.gaps.len(), 1);
    assert_eq!(resumed.gaps[0].reason, GapReason::NotCollecting);
}

#[test]
fn hands_off_runs_on_sample_time() {
    let bench = Bench::new();
    let messages = bench.connect();
    snapshot(&messages);
    bench.live.sample(100);
    next(&messages);
    bench.session.start_hands_off();
    let mut states = Vec::new();
    for tick in 101..=106 {
        bench.live.sample(tick);
    }
    while let Ok(message) = messages.recv_timeout(Duration::from_millis(300)) {
        bench.session.acknowledge(seq(&message));
        if let EngineMessage::Delta(delta) = message {
            states.extend(delta.hands_off);
        }
    }
    let [
        HandsOff::Running {
            started_at,
            ends_at,
        },
        HandsOff::Complete { recap },
    ] = &states[..]
    else {
        panic!("{states:?}");
    };
    assert_eq!(ends_at - started_at, 5_000);
    assert_eq!((recap.started_at, recap.ended_at), (*started_at, *ends_at));
}

#[test]
fn a_failure_is_shown_and_can_be_retried() {
    let bench = Bench::new();
    let messages = bench.connect();
    snapshot(&messages);
    let error = CollectorError::Exited("status 1".into());
    bench.live.emit(CollectorEvent::Failed(error.clone()));
    let phase = loop {
        if let EngineMessage::Delta(delta) = next(&messages)
            && matches!(delta.status.phase, Phase::Failed { .. })
        {
            break delta.status.phase;
        }
    };
    assert_eq!(phase, Phase::Failed { error });
    assert_eq!(bench.live.running.load(Ordering::SeqCst), 0);

    bench.session.set_mode(Mode::Live);
    snapshot(&messages);
    assert_eq!(bench.live.starts.load(Ordering::SeqCst), 2);
}

#[test]
fn stops_the_collector_on_disconnect_and_on_drop() {
    let bench = Bench::new();
    let messages = bench.connect();
    snapshot(&messages);
    let running = bench.live.running.clone();
    assert_eq!(running.load(Ordering::SeqCst), 1);
    bench.session.disconnect();
    let messages = bench.connect();
    snapshot(&messages);
    assert_eq!(bench.live.starts.load(Ordering::SeqCst), 2);
    assert_eq!(running.load(Ordering::SeqCst), 1);
    drop(bench);
    assert_eq!(running.load(Ordering::SeqCst), 0);
}

#[test]
fn history_survives_a_restart_only_when_wanted() {
    let directory = tempfile::tempdir().unwrap();
    let keep = |days: Option<u16>| History {
        directory: directory.path().join("history"),
        retention_days: days,
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64;
    let recent = |tick: u64| {
        Scenario::default().snapshot(
            tick,
            SampleTime {
                wall_ms: now - 600_000,
                continuous_ms: 0,
                awake_ms: 0,
            },
        )
    };

    let bench = Bench::new();
    bench.session.set_history(keep(Some(7)));
    let messages = bench.connect();
    assert_eq!(snapshot(&messages).status.history, HistoryStatus::Saving);
    for tick in 0..30 {
        bench.live.send(recent(tick));
        bench.session.acknowledge(seq(&next(&messages)));
    }
    drop(bench);

    let bench = Bench::new();
    bench.session.set_history(keep(Some(7)));
    let messages = bench.connect();
    assert!(!snapshot(&messages).connections.is_empty());

    bench.session.set_history(keep(None));
    assert_eq!(
        snapshot(&messages).status.history,
        HistoryStatus::MemoryOnly
    );
    drop(bench);
    let left = std::fs::read_dir(directory.path().join("history")).unwrap();
    assert_eq!(left.count(), 0);
}

#[test]
fn a_history_that_cannot_be_written_says_so() {
    let file = tempfile::NamedTempFile::new().unwrap();
    let bench = Bench::new();
    bench.session.set_history(History {
        directory: file.path().join("history"),
        retention_days: Some(7),
    });
    let messages = bench.connect();
    let status = snapshot(&messages).status.history;
    assert!(matches!(status, HistoryStatus::Failed { .. }), "{status:?}");
}
