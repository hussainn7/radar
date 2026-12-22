//! Hands Off: what was observed from one moment to exactly `duration` later.

use radar_protocol::{
    AddressScope, AppKind, ConnectionId, ConnectionRecord, Direction, Gap, Millis, Recap, RecapApp,
};
use std::collections::{BTreeMap, HashMap, HashSet};

use crate::activity::Bytes;
use crate::highlight::{AppFacts, Facts, highlight};
use crate::records::Records;
use crate::timeline::Timeline;

pub struct Run {
    pub started_at: Millis,
    pub ends_at: Millis,
    /// App and endpoint pairs in the history when the run began. Taken from
    /// the records, so never more than those.
    known: HashSet<(String, String)>,
    /// Observed time in the history before the run.
    observed_before: u64,
    /// By connection, because its app may only become known later.
    bytes: HashMap<ConnectionId, Bytes>,
    all_bytes: Bytes,
    /// Connections of the run were left out or forgotten, so counts are too low.
    pub truncated: bool,
}

/// The times of a run that is recorded or shown.
#[derive(Debug, Clone, Copy)]
pub struct Interval {
    pub start: Millis,
    pub end: Millis,
}

impl Interval {
    /// Whether a connection was observed in it. Both ends count.
    pub fn touches(&self, first_seen: Millis, last_seen: Millis) -> bool {
        first_seen <= self.end && last_seen >= self.start
    }

    fn observed_ms<'a>(&self, gaps: impl Iterator<Item = &'a Gap>) -> u64 {
        let missing: u64 = gaps
            .map(|gap| {
                let end = gap.end.min(self.end);
                end.saturating_sub(gap.start.max(self.start))
            })
            .sum();
        (self.end.saturating_sub(self.start)).saturating_sub(missing)
    }
}

#[derive(Default)]
struct Row<'a> {
    endpoints: HashSet<&'a str>,
    new: HashSet<&'a str>,
    preexisting: HashSet<&'a str>,
    countries: HashSet<&'a str>,
    bytes: Bytes,
    new_connections: u32,
    seen_before: bool,
    /// Every connection to a new endpoint was opened by this Mac.
    all_outgoing: bool,
}

impl Run {
    pub fn begin(now: Millis, duration_ms: u64, records: &Records, timeline: &Timeline) -> Self {
        let before = Interval {
            start: timeline.history_start(),
            end: now,
        };
        Self {
            started_at: now,
            ends_at: now.saturating_add(duration_ms),
            known: records.all().map(pair).collect(),
            observed_before: before.observed_ms(timeline.gaps()),
            bytes: HashMap::new(),
            all_bytes: Bytes::default(),
            truncated: false,
        }
    }

    /// A record turned out to belong to another app. What it shows about the
    /// time before the run now holds for that app.
    pub fn reassigned(&mut self, record: &ConnectionRecord) {
        if record.first_seen <= self.started_at {
            self.known.insert(pair(record));
        }
    }

    /// Counts what a connection transferred between two samples of the run.
    pub fn transferred(&mut self, id: ConnectionId, bytes: Bytes) {
        if !bytes.is_zero() {
            self.bytes.entry(id).or_default().add(bytes);
            self.all_bytes.add(bytes);
        }
    }

    /// A record of the run had to be evicted, so counts are too low. What it
    /// transferred is still part of the total.
    pub fn lost(&mut self, id: ConnectionId) {
        self.truncated = true;
        self.bytes.remove(&id);
    }

    pub fn interval(&self) -> Interval {
        Interval {
            start: self.started_at,
            end: self.ends_at,
        }
    }

    pub fn recap(&self, records: &Records, timeline: &Timeline) -> Recap {
        let interval = self.interval();
        let known_apps: HashSet<&str> = self.known.iter().map(|(app, _)| app.as_str()).collect();
        let mut rows: BTreeMap<&str, Row<'_>> = BTreeMap::new();
        for record in records.all() {
            let last_seen = last_seen(record, timeline.now());
            if record.scope == AddressScope::Loopback
                || !interval.touches(record.first_seen, last_seen)
            {
                continue;
            }
            let row = rows.entry(&record.app_id).or_insert_with(|| Row {
                seen_before: known_apps.contains(record.app_id.as_str()),
                all_outgoing: true,
                ..Row::default()
            });
            let endpoint = record.endpoint_id.as_str();
            row.endpoints.insert(endpoint);
            row.countries.extend(records.country(record));
            row.bytes
                .add(self.bytes.get(&record.id).copied().unwrap_or_default());
            if record.first_seen <= interval.start {
                row.preexisting.insert(endpoint);
            } else {
                row.new_connections += 1;
            }
            if !self.known.contains(&pair(record)) {
                row.new.insert(endpoint);
                row.all_outgoing &= record.direction == Direction::Outgoing;
            }
        }

        let endpoints = distinct(rows.values().map(|row| &row.endpoints));
        let new_endpoints = distinct(rows.values().map(|row| &row.new));
        let preexisting_endpoints = distinct(rows.values().map(|row| &row.preexisting));
        let countries = distinct(rows.values().map(|row| &row.countries));
        let mut ranked: Vec<(RecapApp, AppFacts)> = rows
            .iter()
            .map(|(id, row)| {
                let app = records.app(id);
                let name = app.map_or(*id, |app| &app.name);
                let recap = RecapApp {
                    app_id: (*id).into(),
                    name: name.into(),
                    endpoints: row.endpoints.len() as u32,
                    new_endpoints: row.new.len() as u32,
                    preexisting_endpoints: row.preexisting.len() as u32,
                    new_connections: row.new_connections,
                    bytes_in: row.bytes.received,
                    bytes_out: row.bytes.sent,
                    countries: row.countries.len() as u32,
                };
                let facts = AppFacts {
                    name: app
                        .is_some_and(|app| app.kind != AppKind::Unattributed)
                        .then(|| name.into()),
                    new_endpoints: recap.new_endpoints,
                    seen_before: row.seen_before,
                    all_outgoing: row.all_outgoing,
                    bytes: row.bytes,
                };
                (recap, facts)
            })
            .collect();
        ranked.sort_by(|(a, _), (b, _)| {
            (b.endpoints.cmp(&a.endpoints))
                .then_with(|| a.name.cmp(&b.name))
                .then_with(|| a.app_id.cmp(&b.app_id))
        });
        let (apps, app_facts) = ranked.into_iter().unzip();

        let gaps: Vec<Gap> = timeline
            .gaps()
            .filter(|gap| gap.end > interval.start && gap.start < interval.end)
            .copied()
            .collect();
        let observed_ms = interval.observed_ms(gaps.iter());
        let highlight = highlight(&Facts {
            apps: app_facts,
            endpoints,
            new_endpoints,
            duration_ms: interval.end - interval.start,
            observed_ms,
            observed_before_ms: self.observed_before,
            truncated: self.truncated,
        });
        Recap {
            started_at: interval.start,
            ended_at: interval.end,
            observed_ms,
            gaps,
            apps,
            endpoints,
            new_endpoints,
            preexisting_endpoints,
            bytes_in: self.all_bytes.received,
            bytes_out: self.all_bytes.sent,
            countries,
            truncated: self.truncated,
            highlight,
        }
    }
}

fn pair(record: &ConnectionRecord) -> (String, String) {
    (record.app_id.clone(), record.endpoint_id.clone())
}

/// Size of the union: apps share endpoints.
fn distinct<'a>(sets: impl Iterator<Item = &'a HashSet<&'a str>>) -> u32 {
    sets.flatten().collect::<HashSet<_>>().len() as u32
}

pub fn last_seen(record: &ConnectionRecord, now: Millis) -> Millis {
    record.ended.map_or(now, |ending| ending.last_seen)
}
