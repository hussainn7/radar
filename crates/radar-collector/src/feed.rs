//! Complete samples from one run of nettop.

use radar_protocol::CollectorError;
use std::collections::VecDeque;
use std::io;
use std::os::fd::BorrowedFd;
use std::path::Path;
use std::time::{Duration, Instant};

use crate::clock;
use crate::nettop::{Nettop, Wake};
use crate::parse::{Decoder, Sample};

/// Nettop writes a sample in one burst. Once it has been silent for this long
/// *and* sleeps, the burst is over. Silence alone is not enough: with all
/// processors busy, pauses of 34 ms were measured in the middle of a burst.
const SETTLE: Duration = Duration::from_millis(40);

pub struct Feed {
    nettop: Nettop,
    decoder: Decoder,
    ready: VecDeque<Sample>,
    /// Longest acceptable time without a sample. `Instant` stands still while
    /// the Mac sleeps, so waking up does not count as silence.
    patience: Duration,
    last_sample: Instant,
}

impl Feed {
    pub fn open(
        program: &Path,
        interval: Duration,
        patience: Duration,
    ) -> Result<Self, CollectorError> {
        Ok(Self {
            nettop: Nettop::spawn(program, interval)?,
            decoder: Decoder::default(),
            ready: VecDeque::new(),
            patience,
            last_sample: Instant::now(),
        })
    }

    /// Waits for the next sample. `None` once `stop` has been closed.
    pub fn next(&mut self, stop: Option<BorrowedFd>) -> Result<Option<Sample>, CollectorError> {
        let mut buffer = [0; 16 * 1024];
        loop {
            if let Some(sample) = self.ready.pop_front() {
                self.last_sample = Instant::now();
                return Ok(Some(sample));
            }
            let left = self.patience.saturating_sub(self.last_sample.elapsed());
            if left.is_zero() {
                return Err(CollectorError::Exited(format!(
                    "nettop delivered nothing for {} seconds",
                    self.patience.as_secs()
                )));
            }
            // Once rows have come late, only the next header ends a sample. That
            // costs one interval but cannot cut a sample short.
            let settling = self.decoder.has_open_sample() && !self.decoder.saw_late_rows();
            let timeout = if settling { left.min(SETTLE) } else { left };
            match self.nettop.wait(stop, timeout).map_err(io_error)? {
                Wake::Stop => return Ok(None),
                Wake::Timeout => {
                    if settling && self.has_settled().map_err(io_error)? {
                        self.ready.extend(self.decoder.finish()?);
                    }
                }
                Wake::Output => {
                    let length = self.nettop.read(&mut buffer).map_err(io_error)?;
                    if length == 0 {
                        return self.ended();
                    }
                    let mut done = Vec::new();
                    self.decoder
                        .push(&buffer[..length], clock::now(), &mut done)?;
                    self.ready.extend(done);
                }
            }
        }
    }

    fn has_settled(&self) -> io::Result<bool> {
        // Look for output once more: nettop may have written its last rows and
        // gone to sleep just after the silence was noticed.
        Ok(self.nettop.is_asleep()
            && matches!(self.nettop.wait(None, Duration::ZERO)?, Wake::Timeout))
    }

    fn ended(&mut self) -> Result<Option<Sample>, CollectorError> {
        if let Some(rest) = self.decoder.cut_short() {
            return Ok(Some(rest));
        }
        Err(CollectorError::Exited(match self.nettop.stop() {
            Some(status) => status.to_string(),
            None => "unknown status".into(),
        }))
    }
}

fn io_error(error: io::Error) -> CollectorError {
    CollectorError::Io(error.to_string())
}
