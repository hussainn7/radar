//! The background thread: samples, restarts and delivery.

use radar_protocol::{
    CollectorError, CollectorEvent, CollectorHandle, Observation, RawSnapshot, SampleTime,
};
use std::io::{PipeReader, PipeWriter, Write};
use std::os::fd::AsFd;
use std::path::PathBuf;
use std::sync::mpsc::{SyncSender, TrySendError};
use std::thread::JoinHandle;
use std::time::Duration;

use crate::feed::Feed;
use crate::identity::{IdentityCache, SystemTable};
use crate::nettop::poll;

/// Pauses before each restart of nettop. When they are used up, sampling fails.
const RESTARTS: [Duration; 3] = [
    Duration::from_millis(250),
    Duration::from_millis(500),
    Duration::from_millis(1000),
];
/// Samples after which earlier failures no longer count.
const HEALTHY: u32 = 30;
/// How often to retry the final message while the channel is full.
const RETRY: Duration = Duration::from_millis(20);

pub struct Sampler {
    program: PathBuf,
    interval: Duration,
    events: SyncSender<CollectorEvent>,
    stop: PipeReader,
    identities: IdentityCache<SystemTable>,
    seq: u64,
}

/// Why sampling ended for good.
enum End {
    Stopped,
    Failed(CollectorError),
}

impl Sampler {
    /// Starts nettop and the thread that reads it. The first start happens
    /// here so that a missing tool is reported to the caller directly.
    pub fn start(
        program: PathBuf,
        interval: Duration,
        events: SyncSender<CollectorEvent>,
    ) -> Result<Handle, CollectorError> {
        let io_error = |e: std::io::Error| CollectorError::Io(e.to_string());
        let (stop, stopper) = std::io::pipe().map_err(io_error)?;
        let mut sampler = Self {
            program,
            interval,
            events,
            stop,
            identities: IdentityCache::new(SystemTable),
            seq: 0,
        };
        let feed = sampler.open()?;
        let thread = std::thread::Builder::new()
            .name("radar-collector".into())
            .spawn(move || {
                if let End::Failed(error) = sampler.run(feed) {
                    sampler.report(error);
                }
            })
            .map_err(io_error)?;
        Ok(Handle {
            stopper: Some(stopper),
            thread: Some(thread),
        })
    }

    fn open(&self) -> Result<Feed, CollectorError> {
        let patience = self.interval.saturating_mul(5).max(Duration::from_secs(10));
        Feed::open(&self.program, self.interval, patience)
    }

    fn run(&mut self, first: Feed) -> End {
        let mut pauses = RESTARTS.iter();
        let mut feed = Ok(first);
        loop {
            let mut samples = 0;
            let error = match feed {
                Ok(feed) => match self.drain(feed, &mut samples) {
                    End::Stopped => return End::Stopped,
                    End::Failed(error) => error,
                },
                Err(error) => error,
            };
            // Another attempt would print the same unknown format.
            if matches!(error, CollectorError::UnsupportedFormat(_)) {
                return End::Failed(error);
            }
            if samples >= HEALTHY {
                pauses = RESTARTS.iter();
            }
            let Some(&pause) = pauses.next() else {
                return End::Failed(error);
            };
            if self.stopped_within(pause) {
                return End::Stopped;
            }
            feed = self.open();
        }
    }

    /// Forwards samples until nettop fails or nobody wants them any more.
    fn drain(&mut self, mut feed: Feed, samples: &mut u32) -> End {
        loop {
            match feed.next(Some(self.stop.as_fd())) {
                Ok(Some(sample)) => {
                    *samples += 1;
                    if !self.deliver(sample.time, sample.complete, sample.observations) {
                        return End::Stopped;
                    }
                }
                Ok(None) => return End::Stopped,
                Err(error) => return End::Failed(error),
            }
        }
    }

    /// Sends a snapshot or, if the channel is full, drops it. `false` if the
    /// receiver is gone.
    fn deliver(
        &mut self,
        time: SampleTime,
        complete: bool,
        mut observations: Vec<Observation>,
    ) -> bool {
        self.identities.identify(&mut observations, time.wall_ms);
        self.seq += 1;
        let event = CollectorEvent::Snapshot(RawSnapshot {
            seq: self.seq,
            time,
            complete,
            observations,
        });
        !matches!(
            self.events.try_send(event),
            Err(TrySendError::Disconnected(_))
        )
    }

    /// Unlike a sample the last word must arrive, so wait for room.
    fn report(&self, error: CollectorError) {
        let mut event = CollectorEvent::Failed(error);
        while let Err(TrySendError::Full(back)) = self.events.try_send(event) {
            event = back;
            if self.stopped_within(RETRY) {
                return;
            }
        }
    }

    fn stopped_within(&self, time: Duration) -> bool {
        // If waiting itself fails, end rather than retry without a pause.
        poll([Some(self.stop.as_fd())], time).map_or(true, |[stop]| stop)
    }
}

/// Stops the thread through the pipe it watches.
pub struct Handle {
    stopper: Option<PipeWriter>,
    thread: Option<JoinHandle<()>>,
}

impl CollectorHandle for Handle {
    fn stop(&mut self) {
        if let Some(mut stopper) = self.stopper.take() {
            // Closing alone would not do if a process spawned at the wrong
            // moment had inherited a copy of this end.
            let _ = stopper.write_all(b"x");
        }
        if let Some(thread) = self.thread.take() {
            // A panic has already been printed, and ends the channel too.
            let _ = thread.join();
        }
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        self.stop();
    }
}
