//! Engine time, gaps and how far back the history reaches.

use radar_protocol::{Gap, GapReason, Millis, RawSnapshot, SampleTime};
use std::collections::VecDeque;

/// More gaps than this are only possible with days of history.
pub const MAX_GAPS: usize = 1_000;

#[derive(Debug)]
pub struct Timeline {
    interval_ms: u64,
    window_ms: u64,
    /// Engine time and continuous clock at the first sample.
    anchor: Option<(Millis, u64)>,
    last: Option<(u64, SampleTime)>,
    now: Millis,
    /// Before this nothing was observed, or it was forgotten.
    covered_from: Millis,
    gaps: VecDeque<Gap>,
    dropped: u64,
    not_collecting: bool,
    /// No complete sample arrived since the start or the last gap, so a socket
    /// that turns up may have been open for long.
    fresh: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Step {
    /// Not newer than the previous sample. Must be ignored.
    Stale,
    Forward {
        gap: Option<Gap>,
    },
}

impl Timeline {
    pub fn new(interval_ms: u64, window_ms: u64) -> Self {
        Self {
            interval_ms: interval_ms.max(1),
            window_ms,
            anchor: None,
            last: None,
            now: 0,
            covered_from: 0,
            gaps: VecDeque::new(),
            dropped: 0,
            not_collecting: false,
            fresh: true,
        }
    }

    pub fn set_window(&mut self, window_ms: u64) {
        self.window_ms = window_ms;
    }

    pub fn now(&self) -> Millis {
        self.now
    }

    pub fn dropped(&self) -> u64 {
        self.dropped
    }

    pub fn is_fresh(&self) -> bool {
        self.fresh
    }

    pub fn has_samples(&self) -> bool {
        self.last.is_some()
    }

    pub fn gaps(&self) -> impl Iterator<Item = &Gap> {
        self.gaps.iter()
    }

    pub fn history_start(&self) -> Millis {
        self.covered_from
            .max(self.now.saturating_sub(self.window_ms))
    }

    pub fn advance(&mut self, sample: &RawSnapshot) -> Step {
        let time = sample.time;
        let gap = match self.last {
            None => self.begin(time),
            Some((seq, last)) => {
                if time.continuous_ms <= last.continuous_ms && !self.restarted(time) {
                    return Step::Stale;
                }
                let before = self.now;
                self.now = self.time_of(time);
                if !self.not_collecting {
                    let missed = sample.seq.saturating_sub(seq).saturating_sub(1);
                    self.dropped = self.dropped.saturating_add(missed);
                }
                self.gap_reason(last, time).map(|reason| Gap {
                    start: before,
                    end: self.now,
                    reason,
                })
            }
        };
        self.last = Some((sample.seq, time));
        self.not_collecting = false;
        if let Some(gap) = gap {
            self.fresh = true;
            self.push_gap(gap);
        }
        Step::Forward { gap }
    }

    /// To be called when a sample was applied.
    pub fn applied(&mut self, complete: bool) {
        self.fresh &= !complete;
    }

    pub fn note_not_collecting(&mut self) {
        self.not_collecting = true;
    }

    /// Nothing before `time` is complete any more.
    pub fn forget_before(&mut self, time: Millis) {
        self.covered_from = self.covered_from.max(time);
    }

    /// Drops gaps that ended before `start`.
    pub fn prune_gaps(&mut self, start: Millis) {
        self.gaps.retain(|gap| gap.end >= start);
    }

    pub fn clear(&mut self) {
        self.gaps.clear();
        self.covered_from = self.now;
    }

    /// Continues a history that ended at `end`. Only before the first sample.
    pub fn restore(&mut self, start: Millis, end: Millis, gaps: Vec<Gap>) {
        self.now = end;
        self.covered_from = start;
        for gap in gaps {
            self.push_gap(gap);
        }
    }

    /// The clock was set back since the restored history was written. What it
    /// says about the time from `time` on cannot be kept.
    pub fn rewind(&mut self, time: Millis) {
        self.now = self.now.min(time);
        self.covered_from = self.covered_from.min(time);
        self.gaps.retain(|gap| gap.end <= time);
    }

    fn begin(&mut self, time: SampleTime) -> Option<Gap> {
        let restored = self.now;
        self.anchor = Some((time.wall_ms, time.continuous_ms));
        self.now = time.wall_ms;
        if restored == 0 {
            self.covered_from = self.now;
            return None;
        }
        (restored < self.now).then_some(Gap {
            start: restored,
            end: self.now,
            reason: GapReason::NotCollecting,
        })
    }

    /// After a pause a collector may count from zero again. Engine time then
    /// goes on from the wall clock, but never backwards.
    fn restarted(&mut self, time: SampleTime) -> bool {
        if self.not_collecting {
            let start = time.wall_ms.max(self.now.saturating_add(1));
            self.anchor = Some((start, time.continuous_ms));
        }
        self.not_collecting
    }

    fn time_of(&self, time: SampleTime) -> Millis {
        self.anchor.map_or(time.wall_ms, |(wall, continuous)| {
            wall.saturating_add(time.continuous_ms.saturating_sub(continuous))
        })
    }

    fn gap_reason(&self, last: SampleTime, time: SampleTime) -> Option<GapReason> {
        if self.not_collecting {
            return Some(GapReason::NotCollecting);
        }
        let elapsed = time.continuous_ms.saturating_sub(last.continuous_ms);
        if elapsed <= self.interval_ms.saturating_mul(5) / 2 {
            return None;
        }
        let awake = time.awake_ms.saturating_sub(last.awake_ms).min(elapsed);
        Some(if elapsed - awake > elapsed / 2 {
            GapReason::Sleep
        } else {
            GapReason::Stalled
        })
    }

    fn push_gap(&mut self, gap: Gap) {
        if self.gaps.len() == MAX_GAPS
            && let Some(oldest) = self.gaps.pop_front()
        {
            // Without the gap the time would look observed.
            self.forget_before(oldest.end);
        }
        self.gaps.push_back(gap);
    }
}
