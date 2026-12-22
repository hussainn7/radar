//! How much happened when: counts and bytes in fixed stretches of time.
//!
//! Only the newest bucket is still being counted. Older ones are kept as the
//! finished message, so a sample costs one pass over the open sockets.

use radar_protocol::{ActivityBucket, ConnectionRecord, GroupActivity, Millis};
use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{BuildHasherDefault, DefaultHasher, Hash, Hasher};

pub const BUCKET_MS: u64 = 5_000;
/// 30 minutes.
pub const MAX_BUCKETS: usize = 360;
/// Apps, countries and companies listed per bucket.
pub const MAX_GROUPS: usize = 32;

/// A name reduced to a number, so that a sample hashes no text. Among 10,000
/// names two are the same number with a chance of about 3 in 10^12; a count
/// would then be too low by one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Key(u64);

impl Key {
    fn of(name: &str) -> Self {
        let mut hasher = DefaultHasher::new();
        name.hash(&mut hasher);
        Self(hasher.finish())
    }
}

impl Hash for Key {
    fn hash<H: Hasher>(&self, state: &mut H) {
        state.write_u64(self.0);
    }
}

/// Keys are hashes already.
#[derive(Default)]
struct Unchanged(u64);

impl Hasher for Unchanged {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, _: &[u8]) {
        unreachable!("a key writes one u64 and nothing else is hashed")
    }

    fn write_u64(&mut self, value: u64) {
        self.0 = value;
    }
}

type Map<T> = HashMap<Key, T, BuildHasherDefault<Unchanged>>;
type Set = HashSet<Key, BuildHasherDefault<Unchanged>>;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Bytes {
    pub received: u64,
    pub sent: u64,
}

impl Bytes {
    pub fn add(&mut self, other: Self) {
        self.received = self.received.saturating_add(other.received);
        self.sent = self.sent.saturating_add(other.sent);
    }

    pub fn is_zero(self) -> bool {
        self == Self::default()
    }
}

/// What an open socket adds to every sample.
#[derive(Debug)]
pub struct Meter {
    app: Key,
    country: Option<Key>,
    company: Option<Key>,
    endpoint: Key,
    /// Number of the bucket that counted the endpoint for these groups.
    counted_in: u64,
    /// Not counted as a new connection yet.
    is_new: bool,
    /// Bytes since the previous sample.
    pub growth: Bytes,
}

impl Meter {
    /// `country` is the code of the country the record was placed in.
    pub fn new(record: &ConnectionRecord, country: Option<&str>, is_new: bool) -> Self {
        Self {
            app: Key::of(&record.app_id),
            country: country.map(Key::of),
            company: record.company.as_deref().map(Key::of),
            endpoint: Key::of(&record.endpoint_id),
            counted_in: 0,
            is_new,
            growth: Bytes::default(),
        }
    }

    pub fn set_app(&mut self, app_id: &str) {
        self.app = Key::of(app_id);
        self.counted_in = 0;
    }

    pub fn set_location(&mut self, country: Option<&str>, company: Option<&str>) {
        self.country = country.map(Key::of);
        self.company = company.map(Key::of);
        self.counted_in = 0;
    }
}

/// The names of the groups a socket belongs to.
#[derive(Debug, Default)]
pub struct Names {
    pub app_id: String,
    pub country: Option<String>,
    pub company: Option<String>,
}

#[derive(Debug, Default)]
struct Group {
    name: String,
    bytes: Bytes,
    new_connections: u32,
    open_now: u32,
    open_most: u32,
    endpoints: Set,
}

#[derive(Debug)]
struct Counting {
    /// From 1, never reused.
    number: u64,
    start: Millis,
    observed_ms: u64,
    all: Group,
    apps: Map<Group>,
    countries: Map<Group>,
    companies: Map<Group>,
}

/// The part of the time since the previous sample that lies in one bucket.
#[derive(Debug, Clone, Copy)]
struct Portion {
    start: Millis,
    ms: u64,
}

#[derive(Debug, Default)]
pub struct Activity {
    /// Every bucket as last sent, oldest first.
    sent: VecDeque<ActivityBucket>,
    /// The buckets the current sample adds to, oldest first. The newest is
    /// that of the sample itself; others only get their part of the time since
    /// the previous sample.
    counting: Vec<Counting>,
    /// Time since the previous sample, one part per bucket. Empty if nothing
    /// is known about it.
    portions: Vec<Portion>,
    buckets: u64,
}

impl Activity {
    /// Starts a sample at `now`. `before` is the time of the previous one, or
    /// `None` after a gap and for the first.
    pub fn begin(&mut self, before: Option<Millis>, now: Millis) {
        self.portions.clear();
        let mut from = before.unwrap_or(now);
        let oldest = bucket_of(from);
        self.counting.retain(|bucket| bucket.start >= oldest);
        while from < now {
            let start = bucket_of(from);
            let end = now.min(start.saturating_add(BUCKET_MS));
            let ms = end - from;
            self.portions.push(Portion { start, ms });
            self.bucket(start).observed_ms += ms;
            from = end;
        }
        self.bucket(bucket_of(now));
    }

    /// Adds an open socket. `names` is only asked about a group that is new to
    /// the bucket.
    pub fn add(&mut self, meter: &mut Meter, names: &dyn Fn() -> Names) {
        let mut growth = std::mem::take(&mut meter.growth);
        if !growth.is_zero() {
            growth = self.spread(meter, growth, names);
        }
        let is_new = std::mem::take(&mut meter.is_new);
        let Some(newest) = self.counting.last_mut() else {
            return;
        };
        let counted = std::mem::replace(&mut meter.counted_in, newest.number) == newest.number;
        for group in newest.groups(meter, names) {
            group.bytes.add(growth);
            group.open_now += 1;
            group.new_connections += u32::from(is_new);
            if !counted {
                group.endpoints.insert(meter.endpoint);
            }
        }
    }

    /// Gives earlier buckets their part of the bytes and returns the rest. When
    /// between two samples they were transferred is unknown, so they are
    /// spread evenly, like the observed time. Otherwise a bucket that was only
    /// watched for a moment could show an impossible rate. An app may thus
    /// have bytes in the bucket before that of its first connection.
    fn spread(&mut self, meter: &Meter, growth: Bytes, names: &dyn Fn() -> Names) -> Bytes {
        let mut rest = growth;
        let mut rest_ms: u64 = self.portions.iter().map(|p| p.ms).sum();
        let newest = self.counting.last().map(|bucket| bucket.start);
        for portion in &self.portions {
            if Some(portion.start) == newest {
                break;
            }
            let share = |bytes: u64| {
                // At most `bytes`, because a portion is part of the rest.
                (u128::from(bytes) * u128::from(portion.ms) / u128::from(rest_ms)) as u64
            };
            let bytes = Bytes {
                received: share(rest.received),
                sent: share(rest.sent),
            };
            rest.received -= bytes.received;
            rest.sent -= bytes.sent;
            rest_ms -= portion.ms;
            let bucket = self.counting.iter_mut().find(|b| b.start == portion.start);
            for group in bucket.into_iter().flat_map(|b| b.groups(meter, names)) {
                group.bytes.add(bytes);
            }
        }
        rest
    }

    /// Ends the sample and returns the buckets it changed. `untracked` sockets
    /// were open too, but nothing else is known about them.
    pub fn finish(&mut self, untracked: u32) -> Vec<ActivityBucket> {
        if let Some(newest) = self.counting.last_mut() {
            newest.all.open_now += untracked;
            let named = (newest.apps.values_mut())
                .chain(newest.countries.values_mut())
                .chain(newest.companies.values_mut());
            for group in named.chain([&mut newest.all]) {
                group.open_most = group.open_most.max(group.open_now);
                group.open_now = 0;
            }
        }
        let changed: Vec<ActivityBucket> = self.counting.iter().map(Counting::message).collect();
        self.counting.drain(..self.counting.len().saturating_sub(1));
        if let (Some(first), Some(last)) = (changed.first(), changed.last()) {
            while self.sent.back().is_some_and(|b| b.start >= first.start) {
                self.sent.pop_back();
            }
            self.sent.extend(changed.iter().cloned());
            let oldest = (last.start).saturating_sub((MAX_BUCKETS as u64 - 1) * BUCKET_MS);
            while self.sent.front().is_some_and(|b| b.start < oldest) {
                self.sent.pop_front();
            }
        }
        changed
    }

    pub fn buckets(&self) -> Vec<ActivityBucket> {
        self.sent.iter().cloned().collect()
    }

    pub fn clear(&mut self) {
        self.sent.clear();
        self.counting.clear();
    }

    /// The bucket that starts at `start`, which is never before the newest.
    fn bucket(&mut self, start: Millis) -> &mut Counting {
        let known = self.counting.iter().position(|b| b.start == start);
        let at = known.unwrap_or_else(|| {
            self.buckets += 1;
            self.counting.push(Counting {
                number: self.buckets,
                start,
                observed_ms: 0,
                all: Group::default(),
                apps: Map::default(),
                countries: Map::default(),
                companies: Map::default(),
            });
            self.counting.len() - 1
        });
        &mut self.counting[at]
    }
}

impl Counting {
    /// The groups a socket belongs to: all, its app, its country, its company.
    fn groups(
        &mut self,
        meter: &Meter,
        names: &dyn Fn() -> Names,
    ) -> impl Iterator<Item = &mut Group> {
        let named = |name| Group {
            name,
            ..Group::default()
        };
        let app = (self.apps.entry(meter.app)).or_insert_with(|| named(names().app_id));
        let country = meter.country.map(|key| {
            let group = self.countries.entry(key);
            group.or_insert_with(|| named(names().country.unwrap_or_default()))
        });
        let company = meter.company.map(|key| {
            let group = self.companies.entry(key);
            group.or_insert_with(|| named(names().company.unwrap_or_default()))
        });
        [Some(&mut self.all), Some(app), country, company]
            .into_iter()
            .flatten()
    }

    fn message(&self) -> ActivityBucket {
        ActivityBucket {
            start: self.start,
            duration_ms: BUCKET_MS,
            observed_ms: self.observed_ms,
            bytes_in: self.all.bytes.received,
            bytes_out: self.all.bytes.sent,
            new_connections: self.all.new_connections,
            open_connections: self.all.open_most,
            endpoints: self.all.endpoints.len() as u32,
            apps: busiest(&self.apps),
            countries: busiest(&self.countries),
            companies: busiest(&self.companies),
        }
    }
}

/// Most bytes first, then most connections, then by name.
fn busiest(groups: &Map<Group>) -> Vec<GroupActivity> {
    let mut groups: Vec<&Group> = groups.values().collect();
    groups.sort_unstable_by(|a, b| {
        let bytes = |g: &Group| g.bytes.received.saturating_add(g.bytes.sent);
        (bytes(b).cmp(&bytes(a)))
            .then_with(|| b.open_most.cmp(&a.open_most))
            .then_with(|| a.name.cmp(&b.name))
    });
    groups.truncate(MAX_GROUPS);
    groups
        .into_iter()
        .map(|g| GroupActivity {
            key: g.name.clone(),
            bytes_in: g.bytes.received,
            bytes_out: g.bytes.sent,
            new_connections: g.new_connections,
            open_connections: g.open_most,
            endpoints: g.endpoints.len() as u32,
        })
        .collect()
}

fn bucket_of(time: Millis) -> Millis {
    time - time % BUCKET_MS
}
