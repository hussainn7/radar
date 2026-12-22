//! Builds samples by hand. Addresses are private or reserved for documentation.
#![allow(dead_code)]

use radar_core::{BUCKET_MS, Engine, EngineConfig, MAX_BUCKETS};
use radar_fixture::DemoGeo;
use radar_protocol::*;
use std::collections::BTreeMap;
use std::sync::Arc;

pub const WALL: Millis = 1_767_225_600_000;

pub fn engine() -> Engine {
    engine_with(|_| {})
}

pub fn engine_with(change: impl FnOnce(&mut EngineConfig)) -> Engine {
    let mut config = EngineConfig::new(Mode::Demo);
    change(&mut config);
    Engine::new(config, Arc::new(DemoGeo))
}

/// A socket as `pid name@start local>remote`, with the usual defaults.
#[derive(Clone)]
pub struct Socket(pub Observation);

pub fn tcp(pid: u32, local: &str, remote: &str) -> Socket {
    let end = |text: &str| {
        let (ip, port) = text.rsplit_once(':').expect("ip:port");
        SocketEndpoint {
            ip: (ip != "*").then(|| ip.trim_matches(['[', ']']).parse().expect("ip")),
            port: port.parse().ok(),
            zone: None,
        }
    };
    Socket(Observation {
        process: Some(ProcessIdentity {
            pid,
            start_time_ms: Some(1_000 + u64::from(pid)),
            name: format!("app{pid}"),
            executable: Some(format!(
                "/Applications/App {pid}.app/Contents/MacOS/app{pid}"
            )),
        }),
        transport: Transport::Tcp,
        local: end(local),
        remote: end(remote),
        state: Some(SocketState::Established),
        interface: Some("en0".into()),
        counters: None,
        source: ObservationSource::Synthetic,
    })
}

/// A connection of `pid` to 192.0.2.`host`, told apart by the host.
pub fn to(pid: u32, host: u8) -> Socket {
    tcp(
        pid,
        &format!("192.168.1.7:{}", 50_000 + u32::from(host)),
        &format!("192.0.2.{host}:443"),
    )
}

impl Socket {
    pub fn udp(mut self) -> Self {
        self.0.transport = Transport::Udp;
        self.0.state = None;
        self
    }

    pub fn state(mut self, state: SocketState) -> Self {
        self.0.state = Some(state);
        self
    }

    pub fn started(mut self, time: Option<Millis>) -> Self {
        self.owner().start_time_ms = time;
        self
    }

    pub fn named(mut self, name: &str) -> Self {
        self.owner().name = name.into();
        self
    }

    pub fn path(mut self, path: Option<&str>) -> Self {
        self.owner().executable = path.map(Into::into);
        self
    }

    pub fn ownerless(mut self) -> Self {
        self.0.process = None;
        self
    }

    pub fn bytes(mut self, bytes_in: u64, bytes_out: u64) -> Self {
        self.0.counters = Some(RawCounters {
            bytes_in,
            bytes_out,
        });
        self
    }

    fn owner(&mut self) -> &mut ProcessIdentity {
        self.0.process.as_mut().expect("has an owner")
    }
}

pub fn listener(pid: u32, local: &str) -> Socket {
    tcp(pid, local, "*:*").state(SocketState::Listen)
}

/// `at` is in milliseconds since the first sample, awake all the time.
pub fn sample(at: u64, sockets: &[Socket]) -> RawSnapshot {
    RawSnapshot {
        seq: at / 1000,
        time: SampleTime {
            wall_ms: WALL + at,
            continuous_ms: 5_000 + at,
            awake_ms: 3_000 + at,
        },
        complete: true,
        observations: sockets.iter().map(|s| s.0.clone()).collect(),
    }
}

pub fn incomplete(at: u64, sockets: &[Socket]) -> RawSnapshot {
    RawSnapshot {
        complete: false,
        ..sample(at, sockets)
    }
}

/// Times relative to the first sample, so tests read well.
pub fn since(time: Millis) -> i64 {
    time as i64 - WALL as i64
}

pub fn ending(record: &ConnectionRecord) -> Option<(i64, i64)> {
    record
        .ended
        .map(|e| (since(e.last_seen), since(e.missing_at)))
}

pub fn only(engine: &Engine) -> ConnectionRecord {
    let all = engine.snapshot().connections;
    assert_eq!(all.len(), 1, "{all:#?}");
    all.into_iter().next().expect("one record")
}

pub fn gap(start: u64, end: u64, reason: GapReason) -> Gap {
    Gap {
        start: WALL + start,
        end: WALL + end,
        reason,
    }
}

/// What the interface does with messages, reduced to the rules that matter.
pub fn fold(snapshot: &mut Snapshot, delta: &Delta) {
    assert_eq!(delta.seq, snapshot.seq + 1);
    snapshot.seq = delta.seq;
    snapshot.now = delta.now;
    snapshot.history_start = delta.history_start;
    snapshot.status = delta.status.clone();
    for app in &delta.apps {
        snapshot.apps.retain(|a| a.id != app.id);
        snapshot.apps.push(app.clone());
    }
    for place in &delta.places {
        snapshot.places.retain(|p| p.id != place.id);
        snapshot.places.push(place.clone());
    }
    let known = std::mem::take(&mut snapshot.connections);
    let mut records: BTreeMap<_, _> = known.into_iter().map(|r| (r.id, r)).collect();
    records.extend(delta.connections.iter().map(|r| (r.id, r.clone())));
    for update in &delta.counters {
        let known = records.get_mut(&update.id);
        known.expect("counters of a known record").counters = Some(update.counters);
    }
    for id in &delta.evicted {
        assert!(records.remove(id).is_some(), "evicted twice: {id}");
    }
    snapshot.connections = records.into_values().collect();
    if let Some(hands_off) = &delta.hands_off {
        snapshot.hands_off = hands_off.clone();
    }
    for bucket in &delta.activity {
        snapshot.activity.retain(|b| b.start != bucket.start);
        snapshot.activity.push(bucket.clone());
    }
    snapshot.activity.sort_by_key(|b| b.start);
    if let Some(newest) = snapshot.activity.last().map(|b| b.start) {
        let oldest = newest.saturating_sub((MAX_BUCKETS as u64 - 1) * BUCKET_MS);
        snapshot.activity.retain(|b| b.start >= oldest);
    }
    snapshot.gaps.extend(&delta.gaps);
    let kept = match &snapshot.hands_off {
        HandsOff::Idle => u64::MAX,
        HandsOff::Running { started_at, .. } => *started_at,
        HandsOff::Complete { recap } => recap.started_at,
    };
    let start = snapshot.history_start.min(kept);
    snapshot.gaps.retain(|gap| gap.end >= start);
}
