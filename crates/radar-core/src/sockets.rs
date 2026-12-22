//! Recognises a socket from one sample to the next.

use radar_protocol::{
    ConnectionId, ConnectionRecord, Counters, Direction, Millis, Observation, ProcessIdentity,
    RawCounters, SocketState, Transport,
};
use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::net::IpAddr;

use crate::activity::{Bytes, Meter};

/// Largest integer the interface can represent exactly. Nothing transfers
/// nine petabytes, so a larger count is an error of the source.
const MAX_BYTES: u64 = (1 << 53) - 1;

/// What the system says about a socket apart from its owner.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Tuple {
    transport: Transport,
    local: (Option<IpAddr>, Option<u16>),
    remote: (IpAddr, Option<u16>),
}

impl Tuple {
    /// `None` if the socket has no remote address.
    pub fn of(o: &Observation) -> Option<Self> {
        let remote = o.remote.ip.filter(|ip| !ip.is_unspecified())?;
        Some(Self {
            transport: o.transport,
            local: (o.local.ip, o.local.port),
            remote: (remote, o.remote.port),
        })
    }

    fn is_complete(&self) -> bool {
        matches!(self.local, (Some(_), Some(_))) && self.remote.1.is_some()
    }

    /// The kernel allows one TCP socket per complete tuple.
    fn is_unique(&self) -> bool {
        self.transport == Transport::Tcp && self.is_complete()
    }
}

/// A tracked socket.
#[derive(Debug)]
pub struct Open {
    pub id: ConnectionId,
    pub pid: Option<u32>,
    start_time: Option<Millis>,
    name: Option<Box<str>>,
    has_path: bool,
    pub state: Option<SocketState>,
    pub direction: Direction,
    pub counters: Option<Counters>,
    /// Sample from which on the growth of `counters` is known. That is the one
    /// that read them last, or the one that found the connection if they began
    /// at zero with it.
    counted_since: Option<u64>,
    /// `None` for loopback, which is not part of the activity.
    pub meter: Option<Meter>,
    /// `counters` differ from what the interface was told.
    pub unsent: bool,
    /// Sample in which counters were last sent.
    pub sent_in: u64,
    /// Newest sample that listed the socket, and its time.
    seen_in: u64,
    pub last_seen: Millis,
    closed: bool,
}

/// What an observation means for the tracked sockets.
#[derive(Debug)]
pub enum Sighting<'a> {
    New,
    /// The same socket was already listed in this sample.
    Repeated,
    /// A tracked socket, and what its record has to follow.
    Known(&'a mut Open, Change),
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Change {
    pub state: bool,
    /// The owner is better known than before.
    pub owner: bool,
}

/// Which sample is being applied.
#[derive(Debug, Clone, Copy)]
pub struct Sample {
    pub number: u64,
    pub time: Millis,
    /// Number of the first sample since the last gap.
    pub unbroken_since: u64,
}

#[derive(Debug, Default)]
pub struct Sockets {
    by_tuple: HashMap<Tuple, Vec<Open>>,
}

impl Sockets {
    pub fn iter_mut(&mut self) -> impl Iterator<Item = &mut Open> {
        self.by_tuple.values_mut().flatten()
    }

    /// Whether a new connection may be a socket that is tracked for another
    /// process. A child that outlives its parent keeps the socket, and its
    /// counters go on where they were.
    pub fn may_continue(&self, tuple: &Tuple) -> bool {
        tuple.is_complete() && self.by_tuple.contains_key(tuple)
    }

    /// Matches an observation that shows an open socket.
    pub fn see(&mut self, tuple: &Tuple, o: &Observation, sample: Sample) -> Sighting<'_> {
        let Some(bucket) = self.by_tuple.get_mut(tuple) else {
            return Sighting::New;
        };
        let owner = o.process.as_ref();
        if tuple.is_unique()
            && bucket
                .iter()
                .any(|open| open.seen_in == sample.number && open.pid == owner.map(|p| p.pid))
        {
            return Sighting::Repeated;
        }
        let Some(open) = find(bucket, tuple, owner, sample.number) else {
            return Sighting::New;
        };
        open.seen_in = sample.number;
        open.last_seen = sample.time;
        let change = Change {
            state: open.state != o.state,
            owner: open.learn(owner),
        };
        open.state = o.state;
        open.count(o.counters, sample);
        Sighting::Known(open, change)
    }

    /// The system lists the socket as closed. Only counts if it was not also
    /// listed as open.
    pub fn close(&mut self, tuple: &Tuple, o: &Observation, sample: Sample) {
        if let Some(bucket) = self.by_tuple.get_mut(tuple)
            && let Some(open) = find(bucket, tuple, o.process.as_ref(), sample.number)
        {
            open.closed = true;
        }
    }

    /// Starts to follow the socket of a record. Returns its counters. They
    /// began with the connection if it `starts_at_zero`.
    pub fn insert(
        &mut self,
        tuple: Tuple,
        o: &Observation,
        record: &ConnectionRecord,
        meter: Option<Meter>,
        starts_at_zero: bool,
        sample: Sample,
    ) -> Option<Counters> {
        let mut open = Open {
            id: record.id,
            pid: None,
            start_time: None,
            name: None,
            has_path: false,
            state: o.state,
            direction: record.direction,
            counters: None,
            counted_since: starts_at_zero.then_some(sample.number),
            meter,
            unsent: false,
            sent_in: sample.number,
            seen_in: sample.number,
            last_seen: sample.time,
            closed: false,
        };
        open.learn(o.process.as_ref());
        open.count(o.counters, sample);
        open.unsent = false;
        let counters = open.counters;
        match self.by_tuple.entry(tuple) {
            Entry::Occupied(mut bucket) => bucket.get_mut().push(open),
            Entry::Vacant(place) => {
                place.insert(vec![open]);
            }
        }
        counters
    }

    /// Removes sockets that ended: listed as closed, or missing from a complete
    /// sample. In order of their ids.
    pub fn take_ended(&mut self, complete: bool, sample: Sample) -> Vec<Open> {
        let mut ended = Vec::new();
        self.by_tuple.retain(|_, bucket| {
            ended.extend(bucket.extract_if(.., |open| {
                open.closed || (complete && open.seen_in != sample.number)
            }));
            !bucket.is_empty()
        });
        ended.sort_unstable_by_key(|open| open.id);
        ended
    }
}

/// The tracked socket an observation belongs to, among those this sample has
/// not listed yet.
fn find<'a>(
    bucket: &'a mut [Open],
    tuple: &Tuple,
    owner: Option<&ProcessIdentity>,
    number: u64,
) -> Option<&'a mut Open> {
    let free = |open: &Open| open.seen_in != number && !open.closed;
    let at = bucket
        .iter()
        .position(|open| free(open) && open.is_owned_by(owner))
        .or_else(|| {
            // The system forgets the owner of a socket that lingers after its
            // process closed it, and sometimes names it one sample late. The
            // tuple alone identifies the socket then.
            bucket.iter().position(|open| {
                free(open) && tuple.is_unique() && (open.pid.is_none() || owner.is_none())
            })
        })?;
    bucket.get_mut(at)
}

impl Open {
    /// A PID is reused, so the start time must agree. Where it is missing the
    /// name has to do.
    fn is_owned_by(&self, owner: Option<&ProcessIdentity>) -> bool {
        let Some(owner) = owner else {
            return self.pid.is_none();
        };
        if self.pid != Some(owner.pid) {
            return false;
        }
        match (self.start_time, owner.start_time_ms) {
            (Some(a), Some(b)) => a == b,
            _ => self.name.as_deref() == Some(&owner.name),
        }
    }

    /// Takes over what an observation knows better. Returns whether the record
    /// should name the owner again.
    fn learn(&mut self, owner: Option<&ProcessIdentity>) -> bool {
        let Some(owner) = owner else {
            return false;
        };
        let better = self.pid.is_none()
            || (self.start_time.is_none() && owner.start_time_ms.is_some())
            || (!self.has_path && owner.executable.is_some());
        if better {
            self.pid = Some(owner.pid);
            self.start_time = self.start_time.or(owner.start_time_ms);
            self.has_path |= owner.executable.is_some();
            self.name = Some(owner.name.as_str().into());
        }
        better
    }

    fn count(&mut self, raw: Option<RawCounters>, sample: Sample) {
        let Some(raw) = raw else {
            return;
        };
        let before = self.counters;
        let went_back =
            before.is_some_and(|b| raw.bytes_in < b.bytes_in || raw.bytes_out < b.bytes_out);
        let impossible = raw.bytes_in > MAX_BYTES || raw.bytes_out > MAX_BYTES;
        let now = Counters {
            bytes_in: raw.bytes_in.min(MAX_BYTES),
            bytes_out: raw.bytes_out.min(MAX_BYTES),
            reliable: before.is_none_or(|b| b.reliable) && !went_back && !impossible,
        };
        let since = self.counted_since.replace(sample.number);
        if now.reliable
            && since.is_some_and(|since| since >= sample.unbroken_since)
            && let Some(meter) = &mut self.meter
        {
            let (received, sent) = before.map_or((0, 0), |b| (b.bytes_in, b.bytes_out));
            meter.growth.add(Bytes {
                received: now.bytes_in - received,
                sent: now.bytes_out - sent,
            });
        }
        if before != Some(now) {
            self.counters = Some(now);
            self.unsent = true;
        }
    }
}
