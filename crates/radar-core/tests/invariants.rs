//! What must hold for any sequence of samples and commands.

mod common;

use common::*;
use proptest::prelude::*;
use radar_core::{BUCKET_MS, Engine, MAX_BUCKETS};
use radar_protocol::*;
use std::collections::HashSet;

const LIMIT: usize = 12;

#[derive(Debug, Clone)]
enum Step {
    Sample {
        /// Added to the continuous clock; may repeat or go back.
        elapsed: i64,
        slept: u64,
        wall: u64,
        seq: u64,
        complete: bool,
        sockets: Vec<Pick>,
    },
    HandsOff(u64),
    Reset,
    NotCollecting,
    Stalled,
    Clear,
    NoGeo,
}

/// A socket from a small world, so that they recur and collide.
#[derive(Debug, Clone)]
struct Pick {
    owner: Option<(u32, Option<u64>)>,
    host: u8,
    state: u8,
    datagram: bool,
    bytes: Option<u64>,
}

fn pick() -> impl Strategy<Value = Pick> {
    (
        prop::option::weighted(0.8, (1..4_u32, prop::option::of(1..3_u64))),
        1..8_u8,
        0..8_u8,
        any::<bool>(),
        prop::option::of(prop_oneof![0..5_000_u64, any::<u64>()]),
    )
        .prop_map(|(owner, host, state, datagram, bytes)| Pick {
            owner,
            host,
            state,
            datagram,
            bytes,
        })
}

fn step() -> impl Strategy<Value = Step> {
    let sample = (
        prop_oneof![6 => 900..1_100_i64, 1 => -3_000..0_i64, 1 => 0..200_000_i64],
        prop_oneof![3 => Just(0_u64), 1 => 0..200_000_u64],
        prop_oneof![3 => Just(WALL), 1 => any::<u64>()],
        prop_oneof![3 => 1..3_u64, 1 => any::<u64>()],
        prop::bool::weighted(0.8),
        prop::collection::vec(pick(), 0..20),
    )
        .prop_map(
            |(elapsed, slept, wall, seq, complete, sockets)| Step::Sample {
                elapsed,
                slept,
                wall,
                seq,
                complete,
                sockets,
            },
        );
    prop_oneof![
        20 => sample,
        2 => (0..20_000_u64).prop_map(Step::HandsOff),
        1 => Just(Step::Reset),
        1 => Just(Step::NotCollecting),
        1 => Just(Step::Stalled),
        1 => Just(Step::Clear),
        1 => Just(Step::NoGeo),
    ]
}

fn socket(pick: &Pick) -> Socket {
    let (pid, start) = pick.owner.unwrap_or((1, None));
    let mut socket = to(pid, pick.host).started(start).state(match pick.state {
        0 => SocketState::Closed,
        1 => SocketState::Closing,
        2 => SocketState::Connecting,
        3 => SocketState::Listen,
        _ => SocketState::Established,
    });
    if pick.datagram {
        socket = socket.udp();
    }
    if let Some(bytes) = pick.bytes {
        socket = socket.bytes(bytes, bytes / 2);
    }
    if pick.owner.is_none() {
        socket = socket.ownerless();
    }
    socket
}

/// Apps and places are only ever added by deltas, so the interface may hold
/// more of them than the engine.
fn check_fold(folded: &Snapshot, actual: &Snapshot) {
    let comparable = |s: &Snapshot| Snapshot {
        apps: vec![],
        places: vec![],
        ..s.clone()
    };
    assert_eq!(comparable(folded), comparable(actual));
    for app in &actual.apps {
        assert!(folded.apps.contains(app));
    }
    for place in &actual.places {
        assert!(folded.places.contains(place));
    }
}

fn check(snapshot: &Snapshot, engine: &Engine, listed: usize) {
    let records = &snapshot.connections;
    assert!(records.len() <= LIMIT);
    assert!(records.is_sorted_by_key(|r| r.id));
    let apps: HashSet<_> = snapshot.apps.iter().map(|a| &a.id).collect();
    let places: HashSet<_> = snapshot.places.iter().map(|p| &p.id).collect();
    assert_eq!(apps, records.iter().map(|r| &r.app_id).collect());
    assert_eq!(
        places,
        records.iter().filter_map(|r| r.place_id.as_ref()).collect()
    );
    for record in records {
        assert!(record.first_seen <= snapshot.now);
        if let Some(ending) = record.ended {
            assert!(record.first_seen <= ending.last_seen);
            assert!(ending.last_seen <= ending.missing_at);
            assert!(ending.missing_at <= snapshot.now);
        }
    }
    let open: Vec<_> = records.iter().filter(|r| r.ended.is_none()).collect();
    let status = &snapshot.status;
    assert!(open.len() + engine.untracked_connections() as usize <= listed);
    assert_eq!(
        status.active_connections as usize,
        open.len() + engine.untracked_connections() as usize
    );
    let endpoints: HashSet<_> = open.iter().map(|r| &r.endpoint_id).collect();
    assert_eq!(status.active_endpoints as usize, endpoints.len());
    let owned = || open.iter().filter(|r| r.pid.is_some());
    let observed: HashSet<_> = owned().map(|r| &r.app_id).collect();
    assert_eq!(status.observed_apps as usize, observed.len());
    assert_eq!(status.attributed_connections as usize, owned().count());
    for pair in snapshot.gaps.windows(2) {
        assert!(pair[0].end <= pair[1].start);
    }
    for gap in &snapshot.gaps {
        assert!(gap.start < gap.end && gap.end <= snapshot.now);
    }
    assert!(snapshot.activity.len() <= MAX_BUCKETS);
    for pair in snapshot.activity.windows(2) {
        assert!(pair[0].start < pair[1].start);
    }
    for bucket in &snapshot.activity {
        assert_eq!(
            (bucket.duration_ms, bucket.start % BUCKET_MS),
            (BUCKET_MS, 0)
        );
        assert!(bucket.start <= snapshot.now);
        assert!(bucket.observed_ms <= bucket.duration_ms);
        for groups in [&bucket.apps, &bucket.countries] {
            let sum = |of: fn(&GroupActivity) -> u64| {
                groups.iter().map(|g| u128::from(of(g))).sum::<u128>()
            };
            assert!(sum(|g| g.bytes_in) <= bucket.bytes_in.into());
            assert!(sum(|g| g.bytes_out) <= bucket.bytes_out.into());
            assert!(sum(|g| g.new_connections.into()) <= bucket.new_connections.into());
            assert!(
                groups
                    .iter()
                    .all(|g| g.open_connections <= bucket.open_connections)
            );
            assert!(groups.iter().all(|g| g.endpoints <= bucket.endpoints));
        }
    }
    if let HandsOff::Complete { recap } = &snapshot.hands_off {
        let sum = recap
            .apps
            .iter()
            .map(|a| u128::from(a.bytes_in))
            .sum::<u128>();
        assert!(sum <= recap.bytes_in.into());
        assert!(recap.apps.iter().all(|a| a.countries <= recap.countries));
        assert!(recap.observed_ms <= recap.ended_at - recap.started_at);
        assert!(recap.new_endpoints <= recap.endpoints);
        assert!(recap.preexisting_endpoints <= recap.endpoints);
        for app in &recap.apps {
            assert!(app.endpoints <= recap.endpoints);
            assert!(app.new_endpoints + app.preexisting_endpoints <= app.endpoints);
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 400, failure_persistence: None, ..ProptestConfig::default() })]

    #[test]
    fn hold_for_any_history(steps in prop::collection::vec(step(), 1..60)) {
        let mut engine = engine_with(|c| {
            c.max_records = LIMIT;
            c.history_ms = 30_000;
        });
        let mut folded = engine.snapshot();
        let mut time = sample(0, &[]).time;
        let mut seq = 0_u64;
        // Sockets listed in the newest sample, plus those an incomplete one
        // may have left out.
        let mut listed = 0;
        for step in steps {
            match step {
                Step::Sample { elapsed, slept, wall, seq: jump, complete, sockets } => {
                    let forward = elapsed > 0;
                    time.continuous_ms = time.continuous_ms.saturating_add_signed(elapsed);
                    time.awake_ms = time.awake_ms.saturating_add_signed(elapsed - slept as i64);
                    // The first sample decides about engine time.
                    time.wall_ms = if engine.now() == 0 { WALL } else { wall };
                    seq = seq.wrapping_add(jump);
                    let observations: Vec<_> = sockets.iter().map(|p| socket(p).0).collect();
                    if forward || engine.now() == 0 {
                        listed = observations.len() + if complete { 0 } else { listed };
                    } else {
                        listed += observations.len();
                    }
                    let delta = engine.ingest(&RawSnapshot { seq, time, complete, observations });
                    prop_assert!(delta.connections.len() <= 2 * LIMIT + 20);
                    fold(&mut folded, &delta);
                    if !forward {
                        time.continuous_ms = time.continuous_ms.saturating_add_signed(-elapsed);
                    }
                }
                Step::HandsOff(duration) => {
                    let delta = engine.start_hands_off(duration);
                    fold(&mut folded, &delta);
                }
                Step::Reset => {
                    let delta = engine.reset_hands_off();
                    fold(&mut folded, &delta);
                }
                Step::NotCollecting => engine.note_not_collecting(),
                Step::Stalled => {
                    let delta = engine.set_phase(Phase::Stalled);
                    fold(&mut folded, &delta);
                }
                Step::Clear => {
                    engine.clear_history();
                    folded = engine.snapshot();
                }
                Step::NoGeo => {
                    engine.set_geo(std::sync::Arc::new(NoGeo));
                    folded = engine.snapshot();
                }
            }
            let actual = engine.snapshot();
            check(&actual, &engine, listed);
            check_fold(&folded, &actual);
        }
    }
}
