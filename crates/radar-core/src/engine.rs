use radar_protocol::{
    AddressScope, App, Attribution, CapabilityReport, ConnectionId, ConnectionRecord,
    CounterUpdate, Counters, Delta, Direction, Ending, Gap, GapReason, GeoLookup, HandsOff, Millis,
    Mode, Observation, PROTOCOL_VERSION, Phase, Place, RawSnapshot, Recap, RecapApp, SampleTime,
    Snapshot, SocketState, Status, Transport,
};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::net::IpAddr;
use std::sync::Arc;

use crate::address::classify;
use crate::apps::app_for;

#[derive(Debug, Clone)]
pub struct EngineConfig {
    pub mode: Mode,
    /// Expected time between samples. Longer silences become gaps.
    pub sample_interval_ms: u64,
    /// Rolling window kept in memory.
    pub history_ms: u64,
    /// Hard limit on connection records, whatever the window.
    pub max_records: usize,
}

impl EngineConfig {
    pub fn new(mode: Mode) -> Self {
        Self {
            mode,
            sample_interval_ms: 1000,
            history_ms: 30 * 60 * 1000,
            max_records: 20_000,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct ConnectionKey {
    process: Option<(u32, Option<Millis>)>,
    transport: Transport,
    local: (Option<IpAddr>, Option<u16>),
    remote: (Option<IpAddr>, Option<u16>),
}

struct HandsOffRun {
    started_at: Millis,
    ends_at: Millis,
    /// App and endpoint pairs observed before the run.
    known: HashSet<(String, String)>,
}

pub struct Engine {
    config: EngineConfig,
    geo: Arc<dyn GeoLookup>,
    capabilities: Option<CapabilityReport>,
    phase: Phase,
    seq: u64,
    next_id: ConnectionId,
    anchor: Option<SampleTime>,
    last: Option<(u64, SampleTime)>,
    now: Millis,
    dropped: u64,
    without_remote: u32,
    records: BTreeMap<ConnectionId, ConnectionRecord>,
    open: HashMap<ConnectionKey, ConnectionId>,
    apps: BTreeMap<String, App>,
    places: BTreeMap<String, Place>,
    gaps: Vec<Gap>,
    run: Option<HandsOffRun>,
    hands_off: HandsOff,
}

impl Engine {
    pub fn new(config: EngineConfig, geo: Arc<dyn GeoLookup>) -> Self {
        Self {
            config,
            geo,
            capabilities: None,
            phase: Phase::Starting,
            seq: 0,
            next_id: 1,
            anchor: None,
            last: None,
            now: 0,
            dropped: 0,
            without_remote: 0,
            records: BTreeMap::new(),
            open: HashMap::new(),
            apps: BTreeMap::new(),
            places: BTreeMap::new(),
            gaps: Vec::new(),
            run: None,
            hands_off: HandsOff::Idle,
        }
    }

    pub fn set_capabilities(&mut self, report: CapabilityReport) {
        self.capabilities = Some(report);
    }

    pub fn set_phase(&mut self, phase: Phase) -> Delta {
        self.phase = phase;
        self.delta()
    }

    /// Engine time: wall clock at the first sample plus monotonic time since,
    /// so later clock adjustments cannot reorder history.
    pub fn now(&self) -> Millis {
        self.now
    }

    pub fn ingest(&mut self, sample: &RawSnapshot) -> Delta {
        let anchor = *self.anchor.get_or_insert(sample.time);
        let now = anchor.wall_ms + (sample.time.continuous_ms - anchor.continuous_ms);
        let first = self.last.is_none();
        let gap = self.note_gap(sample, now);
        let fresh_start = first || gap.is_some();
        self.now = now;
        self.last = Some((sample.seq, sample.time));
        self.phase = Phase::Collecting;

        let mut delta = self.delta();
        delta.gaps.extend(gap);

        let listening: HashSet<(Option<u32>, u16)> = sample
            .observations
            .iter()
            .filter(|o| o.state == Some(SocketState::Listen))
            .filter_map(|o| Some((o.process.as_ref().map(|p| p.pid), o.local.port?)))
            .collect();

        let mut seen = HashSet::new();
        self.without_remote = 0;
        for observation in &sample.observations {
            if observation.state == Some(SocketState::Listen) {
                continue;
            }
            if observation.remote.ip.is_none() {
                self.without_remote += 1;
                continue;
            }
            let key = key_of(observation);
            if !seen.insert(key.clone()) {
                continue;
            }
            match self.open.get(&key) {
                Some(&id) => self.update(id, observation, &mut delta),
                None => {
                    let id = self.insert(observation, fresh_start, &listening, &mut delta);
                    self.open.insert(key, id);
                }
            }
        }
        if sample.complete {
            self.end_missing(&seen, now, &mut delta);
        }
        self.evict(&mut delta);
        self.advance_hands_off(&mut delta);
        delta.status = self.status();
        delta.history_start = self.history_start();
        delta
    }

    pub fn snapshot(&self) -> Snapshot {
        Snapshot {
            version: PROTOCOL_VERSION,
            seq: self.seq,
            now: self.now,
            history_start: self.history_start(),
            status: self.status(),
            apps: self.apps.values().cloned().collect(),
            places: self.places.values().cloned().collect(),
            connections: self.records.values().cloned().collect(),
            gaps: self.gaps.clone(),
            hands_off: self.hands_off.clone(),
        }
    }

    pub fn start_hands_off(&mut self, duration_ms: u64) -> Delta {
        let known = self
            .records
            .values()
            .map(|r| (r.app_id.clone(), r.endpoint_id.clone()))
            .collect();
        self.run = Some(HandsOffRun {
            started_at: self.now,
            ends_at: self.now + duration_ms,
            known,
        });
        self.hands_off = HandsOff::Running {
            started_at: self.now,
            ends_at: self.now + duration_ms,
        };
        let mut delta = self.delta();
        delta.hands_off = Some(self.hands_off.clone());
        delta
    }

    /// Cancels a run or dismisses a recap.
    pub fn reset_hands_off(&mut self) -> Delta {
        self.run = None;
        self.hands_off = HandsOff::Idle;
        let mut delta = self.delta();
        delta.hands_off = Some(HandsOff::Idle);
        delta
    }

    fn delta(&mut self) -> Delta {
        self.seq += 1;
        Delta {
            seq: self.seq,
            now: self.now,
            history_start: self.history_start(),
            status: self.status(),
            apps: Vec::new(),
            places: Vec::new(),
            connections: Vec::new(),
            counters: Vec::new(),
            evicted: Vec::new(),
            gaps: Vec::new(),
            hands_off: None,
        }
    }

    fn history_start(&self) -> Millis {
        let first = self.anchor.map_or(self.now, |a| a.wall_ms);
        first.max(self.now.saturating_sub(self.config.history_ms))
    }

    fn note_gap(&mut self, sample: &RawSnapshot, now: Millis) -> Option<Gap> {
        let (seq, time) = self.last?;
        self.dropped += sample.seq.saturating_sub(seq + 1);
        let elapsed = sample.time.continuous_ms.saturating_sub(time.continuous_ms);
        let awake = sample.time.awake_ms.saturating_sub(time.awake_ms);
        let limit = self.config.sample_interval_ms * 5 / 2;
        if elapsed <= limit {
            return None;
        }
        let gap = Gap {
            start: self.now,
            end: now,
            reason: if elapsed - awake.min(elapsed) > limit / 2 {
                GapReason::Sleep
            } else {
                GapReason::Stalled
            },
        };
        self.gaps.push(gap);
        Some(gap)
    }

    fn insert(
        &mut self,
        observation: &Observation,
        preexisting: bool,
        listening: &HashSet<(Option<u32>, u16)>,
        delta: &mut Delta,
    ) -> ConnectionId {
        let app = app_for(observation.process.as_ref());
        let app_id = app.id.clone();
        if !self.apps.contains_key(&app_id) {
            self.apps.insert(app_id.clone(), app.clone());
            delta.apps.push(app);
        }
        let ip = observation.remote.ip;
        // Demo traffic uses documentation ranges as stand-ins for public ones.
        let scope = match ip.map_or(AddressScope::Unknown, classify) {
            AddressScope::Reserved if self.config.mode == Mode::Demo => AddressScope::Public,
            scope => scope,
        };
        let place = ip
            .filter(|_| scope == AddressScope::Public)
            .and_then(|ip| self.geo.lookup(ip));
        let place_id = place.as_ref().map(|p| p.id.clone());
        if let Some(place) = place
            && !self.places.contains_key(&place.id)
        {
            self.places.insert(place.id.clone(), place.clone());
            delta.places.push(place);
        }
        let pid = observation.process.as_ref().map(|p| p.pid);
        let id = self.next_id;
        self.next_id += 1;
        let record = ConnectionRecord {
            id,
            app_id,
            pid,
            process_name: observation.process.as_ref().map(|p| p.name.clone()),
            attribution: match &observation.process {
                None => Attribution::Missing,
                Some(p) if p.start_time_ms.is_some() => Attribution::Verified,
                Some(_) => Attribution::PidOnly,
            },
            transport: observation.transport,
            direction: match observation.local.port {
                Some(port) if listening.contains(&(pid, port)) => Direction::Incoming,
                _ if observation.transport == Transport::Tcp => Direction::Outgoing,
                _ => Direction::Unknown,
            },
            state: observation.state,
            endpoint_id: ip.map_or_else(|| "unknown".into(), |ip| ip.to_string()),
            remote_ip: ip.map(|ip| ip.to_string()),
            remote_port: observation.remote.port,
            local_port: observation.local.port,
            interface: observation.interface.clone(),
            scope,
            place_id,
            first_seen: self.now,
            preexisting,
            ended: None,
            counters: observation.counters.map(|c| Counters {
                bytes_in: c.bytes_in,
                bytes_out: c.bytes_out,
                reliable: true,
            }),
            source: observation.source,
        };
        delta.connections.push(record.clone());
        self.records.insert(id, record);
        id
    }

    fn update(&mut self, id: ConnectionId, observation: &Observation, delta: &mut Delta) {
        let Some(record) = self.records.get_mut(&id) else {
            return;
        };
        if let Some(raw) = observation.counters {
            let before = record.counters;
            let went_back =
                before.is_some_and(|b| raw.bytes_in < b.bytes_in || raw.bytes_out < b.bytes_out);
            let counters = Counters {
                bytes_in: raw.bytes_in,
                bytes_out: raw.bytes_out,
                reliable: before.is_none_or(|b| b.reliable) && !went_back,
            };
            if before != Some(counters) {
                record.counters = Some(counters);
                delta.counters.push(CounterUpdate { id, counters });
            }
        }
        if record.state != observation.state {
            record.state = observation.state;
            delta.connections.push(record.clone());
        }
    }

    fn end_missing(&mut self, seen: &HashSet<ConnectionKey>, now: Millis, delta: &mut Delta) {
        let last_seen = delta
            .gaps
            .last()
            .map_or(now.saturating_sub(self.config.sample_interval_ms), |g| {
                g.start
            });
        let records = &mut self.records;
        self.open.retain(|key, id| {
            if seen.contains(key) {
                return true;
            }
            if let Some(record) = records.get_mut(id) {
                record.ended = Some(Ending {
                    last_seen: last_seen.max(record.first_seen),
                    missing_at: now,
                });
                delta.connections.push(record.clone());
            }
            false
        });
    }

    fn evict(&mut self, delta: &mut Delta) {
        let start = self.history_start();
        let mut excess = self.records.len().saturating_sub(self.config.max_records);
        self.records.retain(|id, record| {
            let Some(ended) = record.ended else {
                return true;
            };
            let over = excess > 0;
            if ended.missing_at >= start && !over {
                return true;
            }
            excess = excess.saturating_sub(1);
            delta.evicted.push(*id);
            false
        });
        self.gaps.retain(|gap| gap.end >= start);
    }

    fn advance_hands_off(&mut self, delta: &mut Delta) {
        let Some(run) = self.run.take_if(|run| self.now >= run.ends_at) else {
            return;
        };
        self.hands_off = HandsOff::Complete {
            recap: self.recap(&run),
        };
        delta.hands_off = Some(self.hands_off.clone());
    }

    fn recap(&self, run: &HandsOffRun) -> Recap {
        let (start, end) = (run.started_at, run.ends_at);
        let mut rows: BTreeMap<&str, [HashSet<&str>; 3]> = BTreeMap::new();
        let mut new_connections: HashMap<&str, u32> = HashMap::new();
        for record in self.records.values() {
            let last = record.ended.map_or(self.now, |e| e.last_seen);
            if record.first_seen > end || last < start || record.scope == AddressScope::Loopback {
                continue;
            }
            let [all, new, old] = rows.entry(&record.app_id).or_default();
            all.insert(&record.endpoint_id);
            if record.first_seen <= start {
                old.insert(&record.endpoint_id);
            } else {
                *new_connections.entry(&record.app_id).or_default() += 1;
            }
            let pair = (record.app_id.clone(), record.endpoint_id.clone());
            if !run.known.contains(&pair) {
                new.insert(&record.endpoint_id);
            }
        }
        let union = |slot: usize| {
            rows.values()
                .flat_map(|sets| sets[slot].iter())
                .collect::<HashSet<_>>()
                .len() as u32
        };
        let mut apps: Vec<RecapApp> = rows
            .iter()
            .map(|(id, [all, new, old])| RecapApp {
                app_id: (*id).into(),
                name: self.apps.get(*id).map_or(*id, |a| &a.name).into(),
                endpoints: all.len() as u32,
                new_endpoints: new.len() as u32,
                preexisting_endpoints: old.len() as u32,
                new_connections: new_connections.get(id).copied().unwrap_or(0),
            })
            .collect();
        apps.sort_by(|a, b| b.endpoints.cmp(&a.endpoints).then(a.name.cmp(&b.name)));
        let gaps: Vec<Gap> = self
            .gaps
            .iter()
            .filter(|g| g.end > start && g.start < end)
            .copied()
            .collect();
        let missing: u64 = gaps
            .iter()
            .map(|g| g.end.min(end) - g.start.max(start))
            .sum();
        let new_endpoints = union(1);
        let contacting = apps.iter().filter(|a| a.new_endpoints > 0).count();
        Recap {
            started_at: start,
            ended_at: end,
            observed_ms: (end - start).saturating_sub(missing),
            gaps,
            endpoints: union(0),
            new_endpoints,
            preexisting_endpoints: union(2),
            highlight: format!(
                "{contacting} apps contacted {new_endpoints} new endpoints during this minute."
            ),
            apps,
        }
    }

    fn status(&self) -> Status {
        let mut apps = HashSet::new();
        let mut endpoints = HashSet::new();
        let (mut active, mut attributed) = (0, 0);
        for id in self.open.values() {
            let Some(record) = self.records.get(id) else {
                continue;
            };
            if record.scope == AddressScope::Loopback {
                continue;
            }
            active += 1;
            if record.attribution != Attribution::Missing {
                attributed += 1;
            }
            apps.insert(&record.app_id);
            endpoints.insert(&record.endpoint_id);
        }
        Status {
            mode: self.config.mode,
            phase: self.phase.clone(),
            observed_apps: apps.len() as u32,
            active_endpoints: endpoints.len() as u32,
            attributed_connections: attributed,
            active_connections: active,
            sockets_without_remote: self.without_remote,
            dropped_samples: self.dropped,
            geo: self.geo.status(),
            capabilities: self.capabilities.clone(),
        }
    }
}

fn key_of(observation: &Observation) -> ConnectionKey {
    ConnectionKey {
        process: observation
            .process
            .as_ref()
            .map(|p| (p.pid, p.start_time_ms)),
        transport: observation.transport,
        local: (observation.local.ip, observation.local.port),
        remote: (observation.remote.ip, observation.remote.port),
    }
}
