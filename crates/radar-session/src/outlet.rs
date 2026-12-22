use radar_protocol::{Delta, EngineMessage, Snapshot};

/// Where messages go. Returns `false` once the interface is gone.
pub type Sink = Box<dyn Fn(EngineMessage) -> bool + Send>;

/// Messages that may be unacknowledged before sending pauses.
const WINDOW: u64 = 8;

/// Sends to the interface with back-pressure.
#[derive(Default)]
pub struct Outlet {
    sink: Option<Sink>,
    sent: u64,
    acknowledged: u64,
    /// Deltas were skipped, so only a snapshot can follow.
    behind: bool,
}

impl Outlet {
    pub fn open(&mut self, sink: Sink) {
        *self = Self {
            sink: Some(sink),
            ..Self::default()
        };
    }

    pub fn close(&mut self) {
        self.sink = None;
    }

    pub fn delta(&mut self, delta: Delta) {
        if self.behind || self.sent.saturating_sub(self.acknowledged) >= WINDOW {
            self.behind = true;
            return;
        }
        self.send(delta.seq, EngineMessage::Delta(delta));
    }

    /// A snapshot replaces everything, so it also restarts the window.
    pub fn snapshot(&mut self, snapshot: Snapshot) {
        self.behind = false;
        self.acknowledged = snapshot.seq.saturating_sub(1);
        self.send(snapshot.seq, EngineMessage::Snapshot(snapshot));
    }

    /// Returns `true` if the interface has caught up and needs a snapshot.
    pub fn acknowledge(&mut self, seq: u64) -> bool {
        self.acknowledged = self.acknowledged.max(seq.min(self.sent));
        self.behind && self.acknowledged == self.sent
    }

    fn send(&mut self, seq: u64, message: EngineMessage) {
        self.sent = seq;
        if let Some(sink) = &self.sink
            && !sink(message)
        {
            self.sink = None;
        }
    }
}
