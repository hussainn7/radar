use radar_protocol::{
    ActivityBucket, AddressScope, App, Attribution, CapabilityReport, ConnectionId,
    ConnectionRecord, CounterUpdate, Delta, Direction, Ending, Gap, GeoLookup, HandsOff,
    HistoryStatus, Millis, Mode, Observation, ObservationSource, PROTOCOL_VERSION, Phase, Place,
    RawSnapshot, Snapshot, SocketState, Status,
};
use std::net::IpAddr;
use std::sync::Arc;

use crate::activity::{Activity, Meter, Names};
use crate::address::{classify, routed};
use crate::apps::app_for;
use crate::direction::Listeners;
use crate::hands_off::{Interval, Run, last_seen};
use crate::history::SavedHistory;
use crate::records::Records;
use crate::sockets::{Open, Sample, Sighting, Sockets, Tuple};
use crate::timeline::{Step, Timeline};

/// Counter changes sent per delta. Those waiting longest go first, so with
/// 10,000 busy sockets each is up to date every ten samples.
pub const MAX_COUNTER_UPDATES: usize = 1_000;

#[derive(Debug, Clone)]
pub struct EngineConfig {
    pub mode: Mode,
    /// Expected time between samples. Longer silences become gaps.
    pub sample_interval_ms: u64,
    /// Rolling window kept in memory. A restored history is cut to it too.
    pub history_ms: u64,
    /// Hard limit on connection records, open ones included, whatever the
    /// window.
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

/// Turns samples into a bounded history. Knows no clock: time only moves with
/// the samples.
pub struct Engine {
    config: EngineConfig,
    geo: Arc<dyn GeoLookup>,
    capabilities: Option<CapabilityReport>,
    phase: Phase,
    seq: u64,
    samples: u64,
    /// Number of the first sample since the last gap.
    unbroken_since: u64,
    timeline: Timeline,
    activity: Activity,
    sockets: Sockets,
    records: Records,
    /// Sockets in the newest sample that reported no remote address.
    without_remote: u32,
    /// Open sockets for which there was no room.
    untracked: Untracked,
    hands_off: HandsOff,
    run: Option<Run>,
    /// Duration of a run that begins with the next sample.
    requested_run: Option<u64>,
    /// Interval of the running or displayed Hands Off. Its records stay.
    kept: Option<Interval>,
}

#[derive(Debug, Clone, Copy, Default)]
struct Untracked {
    all: u32,
    /// Without loopback, as in the other counts of the status.
    remote: u32,
}

/// A socket that is not tracked yet.
struct Arrival<'a> {
    tuple: Tuple,
    o: &'a Observation,
    /// It may be one that was tracked for another process until this sample.
    may_continue: bool,
}

/// What a delta will say apart from the state it always carries.
#[derive(Default)]
struct Changes {
    apps: Vec<App>,
    places: Vec<Place>,
    connections: Vec<ConnectionRecord>,
    counters: Vec<CounterUpdate>,
    evicted: Vec<ConnectionId>,
    gaps: Vec<Gap>,
    activity: Vec<ActivityBucket>,
    hands_off: Option<HandsOff>,
}

impl Engine {
    pub fn new(config: EngineConfig, geo: Arc<dyn GeoLookup>) -> Self {
        Self {
            timeline: Timeline::new(config.sample_interval_ms, config.history_ms),
            records: Records::new(config.max_records),
            config,
            geo,
            capabilities: None,
            phase: Phase::Starting,
            seq: 0,
            samples: 0,
            unbroken_since: 1,
            activity: Activity::default(),
            sockets: Sockets::default(),
            without_remote: 0,
            untracked: Untracked::default(),
            hands_off: HandsOff::Idle,
            run: None,
            requested_run: None,
            kept: None,
        }
    }

    pub fn set_capabilities(&mut self, report: CapabilityReport) {
        self.capabilities = Some(report);
    }

    pub fn set_phase(&mut self, phase: Phase) -> Delta {
        self.phase = phase;
        self.publish(Changes::default())
    }

    /// How far back the history reaches from the next sample on. The record
    /// limit still applies.
    pub fn set_history_window(&mut self, ms: u64) {
        self.config.history_ms = ms;
        self.timeline.set_window(ms);
    }

    /// Replaces the location database and places the whole history again.
    /// Activity counted so far keeps its countries. The caller sends a snapshot
    /// afterwards.
    pub fn set_geo(&mut self, geo: Arc<dyn GeoLookup>) {
        self.geo = geo;
        let geo = &*self.geo;
        self.records
            .relocate(|record| locate(geo, record.scope, ip_of(record)));
        for open in self.sockets.iter_mut() {
            if let (Some(meter), Some(record)) = (&mut open.meter, self.records.get(open.id)) {
                meter.set_location(self.records.country(record), record.company.as_deref());
            }
        }
    }

    /// Engine time: wall clock at the first sample plus monotonic time since,
    /// so later clock adjustments cannot reorder history.
    pub fn now(&self) -> Millis {
        self.timeline.now()
    }

    /// Open sockets the record limit left no room for in the newest sample.
    pub fn untracked_connections(&self) -> u32 {
        self.untracked.all
    }

    /// Every connection in the history, oldest first.
    pub fn records(&self) -> impl Iterator<Item = &ConnectionRecord> {
        self.records.all()
    }

    pub fn app(&self, id: &str) -> Option<&App> {
        self.records.app(id)
    }

    /// The next sample opens a `NotCollecting` gap, whatever time has passed.
    pub fn note_not_collecting(&mut self) {
        self.timeline.note_not_collecting();
    }

    /// Forgets everything that ended, all gaps, the activity and Hands Off. Open
    /// connections stay. The caller sends a snapshot afterwards.
    pub fn clear_history(&mut self) {
        self.stop_hands_off();
        self.records.clear_ended();
        self.activity.clear();
        self.timeline.clear();
    }

    /// Brings in the history of an earlier session. Only possible before the
    /// first sample; returns whether it was. That sample then opens a
    /// `NotCollecting` gap. Activity is not part of it. The caller sends a snapshot afterwards.
    pub fn restore(&mut self, saved: SavedHistory) -> bool {
        if self.timeline.has_samples() || self.timeline.now() > 0 {
            return false;
        }
        let mut start = saved.start;
        let excess = (saved.connections.len()).saturating_sub(self.config.max_records);
        for (n, (mut record, app)) in saved.connections.into_iter().enumerate() {
            if n < excess {
                start = start.max(record.ended.map_or(saved.end, |e| e.missing_at));
                continue;
            }
            let (place, company) = locate(&*self.geo, record.scope, ip_of(&record));
            record.company = company;
            self.records.insert_restored(record, app, place);
        }
        self.timeline.restore(start, saved.end, saved.gaps);
        true
    }

    pub fn ingest(&mut self, sample: &RawSnapshot) -> Delta {
        let mut changes = Changes::default();
        if !self.timeline.has_samples() {
            self.trim_restored(sample.time.wall_ms, &mut changes);
        }
        let is_first = !self.timeline.has_samples();
        let stopped_at = self.timeline.now();
        let Step::Forward { gap } = self.timeline.advance(sample) else {
            return self.publish(changes);
        };
        changes.gaps.extend(gap);
        self.phase = Phase::Collecting;
        self.samples += 1;
        if gap.is_some() {
            self.unbroken_since = self.samples;
        }
        let at = Sample {
            number: self.samples,
            time: self.timeline.now(),
            unbroken_since: self.unbroken_since,
        };
        changes
            .connections
            .extend(self.records.finish_restored(Ending {
                last_seen: stopped_at,
                missing_at: at.time,
            }));
        let observations: Vec<&Observation> = (sample.observations.iter())
            .filter(|o| self.accepts(o))
            .collect();
        let listeners = Listeners::of(&observations);
        let arrivals = self.follow(&observations, &listeners, at, &mut changes);
        self.end_missing(sample.complete, at, &mut changes);
        self.admit(arrivals, &listeners, at, &mut changes);
        self.timeline.applied(sample.complete);
        let previous = (!is_first && gap.is_none()).then_some(stopped_at);
        self.measure(previous, &mut changes);
        self.send_counters(at, &mut changes);
        self.evict(&mut changes);
        self.advance_hands_off(&mut changes);
        self.publish(changes)
    }

    pub fn snapshot(&self) -> Snapshot {
        Snapshot {
            version: PROTOCOL_VERSION,
            seq: self.seq,
            now: self.timeline.now(),
            history_start: self.timeline.history_start(),
            status: self.status(),
            apps: self.records.apps(),
            places: self.records.places(),
            connections: self.records.all().cloned().collect(),
            gaps: self.timeline.gaps().copied().collect(),
            activity: self.activity.buckets(),
            hands_off: self.hands_off.clone(),
        }
    }

    /// Records from the newest sample until exactly `duration_ms` later. If no
    /// samples are arriving, the run begins with the next one, because nothing
    /// is known about the time before it.
    pub fn start_hands_off(&mut self, duration_ms: u64) -> Delta {
        self.stop_hands_off();
        self.requested_run = Some(duration_ms);
        if self.phase == Phase::Collecting && self.timeline.has_samples() {
            self.begin_requested_run();
        }
        let hands_off = Some(self.hands_off.clone());
        self.publish(Changes {
            hands_off,
            ..Changes::default()
        })
    }

    /// Cancels a run or dismisses a recap.
    pub fn reset_hands_off(&mut self) -> Delta {
        self.stop_hands_off();
        self.publish(Changes {
            hands_off: Some(HandsOff::Idle),
            ..Changes::default()
        })
    }

    /// Demo and real observations never meet, whatever the caller does.
    fn accepts(&self, o: &Observation) -> bool {
        (self.config.mode == Mode::Demo) == (o.source == ObservationSource::Synthetic)
    }

    /// Follows the sockets that are already tracked. Returns the others.
    fn follow<'a>(
        &mut self,
        observations: &[&'a Observation],
        listeners: &Listeners,
        at: Sample,
        changes: &mut Changes,
    ) -> Vec<Arrival<'a>> {
        let mut arrivals = Vec::new();
        self.without_remote = 0;
        // Observations with an owner choose first, then those without one, and
        // a closed socket only counts if nothing shows it open.
        let closed = |o: &Observation| o.state == Some(SocketState::Closed);
        let passes: [&dyn Fn(&Observation) -> bool; 3] = [
            &|o| !closed(o) && o.process.is_some(),
            &|o| !closed(o) && o.process.is_none(),
            &closed,
        ];
        for pass in passes {
            for &o in observations.iter().filter(|o| pass(o)) {
                if o.state == Some(SocketState::Listen) {
                    continue;
                }
                let Some(tuple) = Tuple::of(o) else {
                    self.without_remote += u32::from(!closed(o));
                    continue;
                };
                if closed(o) {
                    self.sockets.close(&tuple, o, at);
                    continue;
                }
                match self.sockets.see(&tuple, o, at) {
                    Sighting::New => arrivals.push(Arrival {
                        may_continue: self.sockets.may_continue(&tuple),
                        tuple,
                        o,
                    }),
                    Sighting::Repeated => {}
                    Sighting::Known(open, change) => {
                        let mut changed = change.state;
                        if change.owner {
                            let app = attribute(&mut self.records, open.id, o);
                            changes.apps.extend(app);
                            changed = true;
                            if let Some(record) = self.records.get(open.id) {
                                if let Some(run) = &mut self.run {
                                    run.reassigned(record);
                                }
                                if let Some(meter) = &mut open.meter {
                                    meter.set_app(&record.app_id);
                                }
                            }
                        }
                        if open.direction == Direction::Unknown
                            && let Some(direction) = listeners.incoming(o)
                        {
                            open.direction = direction;
                            changed = true;
                        }
                        if changed {
                            changes
                                .connections
                                .extend(update(&mut self.records, open, at));
                        }
                    }
                }
            }
        }
        arrivals
    }

    fn end_missing(&mut self, complete: bool, at: Sample, changes: &mut Changes) {
        for open in self.sockets.take_ended(complete, at) {
            let pinned = |record: &ConnectionRecord| {
                self.kept
                    .is_some_and(|kept| kept.touches(record.first_seen, open.last_seen))
            };
            if let Some(counters) = open.counters {
                self.records.set_counters(open.id, counters);
            }
            let ending = Ending {
                last_seen: open.last_seen,
                missing_at: at.time,
            };
            changes
                .connections
                .extend(self.records.end(open.id, ending, pinned).cloned());
        }
    }

    fn admit(
        &mut self,
        arrivals: Vec<Arrival<'_>>,
        listeners: &Listeners,
        at: Sample,
        changes: &mut Changes,
    ) {
        // Where some sockets were not tracked, a new one may be one of them.
        let preexisting = self.timeline.is_fresh() || self.untracked.all > 0;
        self.untracked = Untracked::default();
        for arrival in arrivals {
            let Arrival { tuple, o, .. } = arrival;
            // An earlier arrival may have been the same socket.
            if !matches!(self.sockets.see(&tuple, o, at), Sighting::New) {
                continue;
            }
            if !self.make_room(changes) {
                self.untracked.all += 1;
                self.untracked.remote += u32::from(self.scope(o) != AddressScope::Loopback);
                continue;
            }
            let app = app_for(o.process.as_ref());
            let direction = listeners.direction(o, &app.id);
            let scope = self.scope(o);
            let (place, company) = locate(&*self.geo, scope, o.remote.ip);
            let record = ConnectionRecord {
                company,
                ..new_record(o, scope, direction, preexisting, at.time)
            };
            let (id, app, place) = self.records.insert(record, app, place);
            changes.apps.extend(app);
            changes.places.extend(place);
            let Some(record) = self.records.get(id) else {
                continue;
            };
            let meter = (scope != AddressScope::Loopback).then(|| {
                let country = self.records.country(record);
                Meter::new(record, country, !preexisting)
            });
            let may_continue = arrival.may_continue || self.sockets.may_continue(&tuple);
            let starts_at_zero = !preexisting && !may_continue;
            if let Some(counters) =
                (self.sockets).insert(tuple, o, record, meter, starts_at_zero, at)
            {
                self.records.set_counters(id, counters);
            }
            changes.connections.extend(self.records.get(id).cloned());
        }
    }

    fn scope(&self, o: &Observation) -> AddressScope {
        // Demo traffic uses documentation ranges as stand-ins for public ones.
        match o.remote.ip.map_or(AddressScope::Unknown, classify) {
            AddressScope::Reserved if self.config.mode == Mode::Demo => AddressScope::Public,
            scope => scope,
        }
    }

    /// Evicts until one more record fits. Returns `false` if all are open.
    fn make_room(&mut self, changes: &mut Changes) -> bool {
        while !self.records.has_room() {
            let Some(record) = self.records.evict_oldest() else {
                return false;
            };
            if let Some(ending) = record.ended {
                self.timeline.forget_before(ending.missing_at);
            }
            self.forget(&record, changes);
        }
        true
    }

    fn forget(&mut self, record: &ConnectionRecord, changes: &mut Changes) {
        let last_seen = last_seen(record, self.timeline.now());
        if let Some(run) = &mut self.run
            && run.interval().touches(record.first_seen, last_seen)
        {
            run.lost(record.id);
        }
        changes.evicted.push(record.id);
    }

    /// Adds the open sockets to the activity and to a running Hands Off.
    /// `previous` is the time of the sample before if nothing is missing since.
    fn measure(&mut self, previous: Option<Millis>, changes: &mut Changes) {
        let now = self.timeline.now();
        let mut run = self.run.as_mut().filter(|run| now <= run.ends_at);
        if let Some(run) = &mut run {
            run.truncated |= self.untracked.remote > 0;
        }
        self.activity.begin(previous, now);
        for open in self.sockets.iter_mut() {
            let Some(meter) = &mut open.meter else {
                continue;
            };
            if let Some(run) = &mut run {
                run.transferred(open.id, meter.growth);
            }
            self.activity.add(meter, &|| {
                let Some(record) = self.records.get(open.id) else {
                    return Default::default();
                };
                Names {
                    app_id: record.app_id.clone(),
                    country: self.records.country(record).map(Into::into),
                    company: record.company.clone(),
                }
            });
        }
        changes.activity = self.activity.finish(self.untracked.remote);
    }

    fn send_counters(&mut self, at: Sample, changes: &mut Changes) {
        let mut waiting: Vec<&mut Open> =
            self.sockets.iter_mut().filter(|open| open.unsent).collect();
        if waiting.len() > MAX_COUNTER_UPDATES {
            waiting.select_nth_unstable_by_key(MAX_COUNTER_UPDATES, |open| (open.sent_in, open.id));
            waiting.truncate(MAX_COUNTER_UPDATES);
        }
        waiting.sort_unstable_by_key(|open| open.id);
        for open in waiting {
            open.unsent = false;
            open.sent_in = at.number;
            if let Some(counters) = open.counters {
                self.records.set_counters(open.id, counters);
                changes.counters.push(CounterUpdate {
                    id: open.id,
                    counters,
                });
            }
        }
    }

    fn evict(&mut self, changes: &mut Changes) {
        let start = self.timeline.history_start();
        while let Some(record) = self.records.evict_before(start) {
            self.forget(&record, changes);
        }
        self.prune_gaps();
    }

    /// Drops gaps outside the history. The replay of a displayed run still
    /// needs its own.
    fn prune_gaps(&mut self) {
        let start = self.timeline.history_start();
        let kept = self.kept.map_or(start, |kept| kept.start.min(start));
        self.timeline.prune_gaps(kept);
    }

    fn advance_hands_off(&mut self, changes: &mut Changes) {
        let now = self.timeline.now();
        if let Some(run) = self.run.take_if(|run| now >= run.ends_at) {
            self.hands_off = HandsOff::Complete {
                recap: run.recap(&self.records, &self.timeline),
            };
            changes.hands_off = Some(self.hands_off.clone());
        }
        if self.requested_run.is_some() {
            self.begin_requested_run();
            changes.hands_off = Some(self.hands_off.clone());
        }
    }

    fn begin_requested_run(&mut self) {
        let Some(duration_ms) = self.requested_run.take() else {
            return;
        };
        let mut run = Run::begin(
            self.timeline.now(),
            duration_ms,
            &self.records,
            &self.timeline,
        );
        run.truncated = self.untracked.remote > 0;
        self.kept = Some(run.interval());
        self.hands_off = HandsOff::Running {
            started_at: run.started_at,
            ends_at: run.ends_at,
        };
        self.run = Some(run);
    }

    fn stop_hands_off(&mut self) {
        self.run = None;
        self.requested_run = None;
        self.kept = None;
        self.records.unpin_all();
        self.prune_gaps();
        self.hands_off = HandsOff::Idle;
    }

    /// If the clock was set back since the history was saved, part of it lies
    /// in the future. That part goes, or time would run backwards.
    fn trim_restored(&mut self, wall_ms: Millis, changes: &mut Changes) {
        if self.timeline.now() <= wall_ms {
            return;
        }
        changes
            .evicted
            .extend(self.records.drop_restored_after(wall_ms));
        self.timeline
            .rewind(self.records.newest_ending().unwrap_or(0));
    }

    fn publish(&mut self, changes: Changes) -> Delta {
        self.seq += 1;
        Delta {
            seq: self.seq,
            now: self.timeline.now(),
            history_start: self.timeline.history_start(),
            status: self.status(),
            apps: changes.apps,
            places: changes.places,
            connections: changes.connections,
            counters: changes.counters,
            evicted: changes.evicted,
            gaps: changes.gaps,
            activity: changes.activity,
            hands_off: changes.hands_off,
        }
    }

    fn status(&self) -> Status {
        let tally = self.records.tally();
        Status {
            mode: self.config.mode,
            phase: self.phase.clone(),
            observed_apps: tally.apps(),
            active_endpoints: tally.endpoints(),
            attributed_connections: tally.attributed,
            active_connections: tally.connections + self.untracked.remote,
            sockets_without_remote: self.without_remote,
            dropped_samples: self.timeline.dropped(),
            geo: self.geo.status(),
            capabilities: self.capabilities.clone(),
            history: HistoryStatus::MemoryOnly,
        }
    }
}

/// Where an address is and who runs its network. Only public ones are looked up.
fn locate(
    geo: &dyn GeoLookup,
    scope: AddressScope,
    ip: Option<IpAddr>,
) -> (Option<Place>, Option<String>) {
    match ip.filter(|_| scope == AddressScope::Public).map(routed) {
        Some(ip) => (geo.lookup(ip), geo.company(ip)),
        None => (None, None),
    }
}

fn ip_of(record: &ConnectionRecord) -> Option<IpAddr> {
    record.remote_ip.as_deref()?.parse().ok()
}

fn new_record(
    o: &Observation,
    scope: AddressScope,
    direction: Direction,
    preexisting: bool,
    now: Millis,
) -> ConnectionRecord {
    let process = o.process.as_ref();
    let ip = o.remote.ip.map(|ip| ip.to_canonical().to_string());
    ConnectionRecord {
        // Set when the record is added.
        id: 0,
        app_id: String::new(),
        place_id: None,
        company: None,
        pid: process.map(|p| p.pid),
        process_name: process.map(|p| p.name.clone()),
        attribution: attribution(o),
        transport: o.transport,
        direction,
        state: o.state,
        endpoint_id: match (&ip, &o.remote.zone) {
            (None, _) => "unknown".into(),
            // The same link-local address exists on every interface.
            (Some(ip), Some(zone)) if scope == AddressScope::LinkLocal => format!("{ip}%{zone}"),
            (Some(ip), _) => ip.clone(),
        },
        remote_ip: ip,
        remote_port: o.remote.port,
        local_port: o.local.port,
        interface: o.interface.clone(),
        scope,
        first_seen: now,
        preexisting,
        ended: None,
        counters: None,
        source: o.source,
    }
}

fn attribution(o: &Observation) -> Attribution {
    match &o.process {
        None => Attribution::Missing,
        Some(p) if p.start_time_ms.is_some() => Attribution::Verified,
        Some(_) => Attribution::PidOnly,
    }
}

/// Names the owner again after more became known. Returns its app if it is new.
fn attribute(records: &mut Records, id: ConnectionId, o: &Observation) -> Option<App> {
    let app = records.reassign(id, app_for(o.process.as_ref()));
    records.change(id, |record| {
        record.pid = o.process.as_ref().map(|p| p.pid);
        record.process_name = o.process.as_ref().map(|p| p.name.clone());
        record.attribution = attribution(o);
    });
    app
}

/// Brings a record up to date with its socket and returns it for the delta.
fn update(records: &mut Records, open: &mut Open, at: Sample) -> Option<ConnectionRecord> {
    open.unsent = false;
    open.sent_in = at.number;
    records
        .change(open.id, |record| {
            record.state = open.state;
            record.direction = open.direction;
            record.counters = open.counters;
        })
        .cloned()
}
