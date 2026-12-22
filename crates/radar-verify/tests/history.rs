//! Clearing, pausing, changing the location database, and history on disk.

use radar_core::{Engine, EngineConfig, HistoryStore};
use radar_protocol::{
    Ending, Gap, GapReason, GeoLookup, GeoStatus, HandsOff, Mode, NoGeo, Observation, Place,
    PlacePrecision, RawSnapshot, SampleTime,
};
use radar_verify::{Proc, Rig, T0};
use std::fs;
use std::net::IpAddr;
use std::os::unix::fs::PermissionsExt;
use std::sync::Arc;

const DAY: u64 = 86_400_000;

struct OnePlace(&'static str);

impl GeoLookup for OnePlace {
    fn lookup(&self, _: IpAddr) -> Option<Place> {
        Some(Place {
            id: self.0.into(),
            label: self.0.into(),
            country_code: None,
            lat: 1.0,
            lon: 2.0,
            precision: PlacePrecision::Country,
        })
    }

    fn status(&self) -> GeoStatus {
        GeoStatus::Missing
    }
}

fn sample(seq: u64, wall_ms: u64, observations: Vec<Observation>) -> RawSnapshot {
    RawSnapshot {
        seq,
        time: SampleTime {
            wall_ms,
            continuous_ms: 50_000 + seq * 1_000,
            awake_ms: 40_000 + seq * 1_000,
        },
        complete: true,
        observations,
    }
}

fn engine() -> Engine {
    Engine::new(EngineConfig::new(Mode::Live), Arc::new(NoGeo))
}

/// Plays samples a second apart, starting at `start`, and saves them.
fn session(store: &mut HistoryStore, start: u64, samples: Vec<Vec<Observation>>) {
    let mut engine = engine();
    for (seq, observations) in (0u64..).zip(samples) {
        let delta = engine.ingest(&sample(seq, start + seq * 1_000, observations));
        store.append(&delta, &engine).expect("writable");
    }
    store.finish(&engine).expect("writable");
}

#[test]
fn clearing_keeps_only_what_is_open() {
    let app = Proc::app("Alpha", 101);
    let gone = app.tcp("198.51.100.1", 1, 50_001).get();
    let stays = app.tcp("198.51.100.2", 2, 50_002).get();
    let mut rig = Rig::live();
    rig.tick(&[gone, stays.clone()]);
    rig.after_sleep(60_000, std::slice::from_ref(&stays));
    rig.start_hands_off();
    rig.engine.clear_history();

    let snapshot = rig.engine.snapshot();
    assert_eq!(snapshot.connections.len(), 1);
    assert_eq!(snapshot.connections[0].remote_port, Some(2));
    assert_eq!(snapshot.gaps, []);
    assert_eq!(snapshot.hands_off, HandsOff::Idle);
    assert_eq!(snapshot.history_start, snapshot.now);
}

#[test]
fn not_collecting_is_a_gap_even_if_it_was_short() {
    let app = Proc::app("Alpha", 101);
    let gone = app.tcp("198.51.100.1", 1, 50_001).get();
    let found = app.tcp("198.51.100.1", 2, 50_002).get();
    let mut rig = Rig::live();
    rig.tick(&[gone]);
    rig.engine.note_not_collecting();
    let delta = rig.tick(&[found]);
    assert_eq!(
        delta.gaps,
        [Gap {
            start: T0,
            end: T0 + 1_000,
            reason: GapReason::NotCollecting
        }]
    );
    assert!(rig.by_remote_port(2).preexisting);
    assert_eq!(
        rig.by_remote_port(1).ended,
        Some(Ending {
            last_seen: T0,
            missing_at: T0 + 1_000
        })
    );
}

#[test]
fn another_location_database_applies_to_the_whole_history() {
    let app = Proc::app("Alpha", 101);
    let ended = app.tcp("192.175.48.1", 1, 50_001).get();
    let open = app.tcp("192.175.48.2", 2, 50_002).get();
    let private = app.tcp("192.168.77.9", 3, 50_003).get();
    let mut rig = Rig::with(EngineConfig::new(Mode::Live), Arc::new(OnePlace("old")));
    rig.tick(&[ended, open.clone(), private.clone()]);
    rig.tick(&[open, private]);
    rig.engine.set_geo(Arc::new(OnePlace("new")));

    let places = |rig: &Rig| (1..=3).map(|n| rig.by_remote_port(n).place_id).collect();
    let after: Vec<Option<String>> = places(&rig);
    assert_eq!(after, [Some("new".into()), Some("new".into()), None]);
    rig.engine.set_geo(Arc::new(NoGeo));
    let without: Vec<Option<String>> = places(&rig);
    assert_eq!(without, [None, None, None]);
}

#[test]
fn a_saved_session_returns_with_honest_bounds() {
    let directory = tempfile::tempdir().expect("a directory");
    let app = Proc::app("Alpha", 101);
    let ended = app.tcp("198.51.100.1", 1, 50_001).get();
    let open = app.tcp("198.51.100.2", 2, 50_002).get();
    let mut store = HistoryStore::open(directory.path(), 7).expect("writable");
    let start = 20_000 * DAY;
    session(
        &mut store,
        start,
        vec![
            vec![open.clone()],
            vec![ended.clone(), open.clone()],
            vec![open.clone()],
        ],
    );

    // Radar starts again a minute later, and the open connection is gone.
    let again = start + 62_000;
    let saved = store.load(again, 100).expect("readable").expect("saved");
    let mut engine = engine();
    assert!(engine.restore(saved));
    engine.ingest(&sample(0, again, vec![]));
    let snapshot = engine.snapshot();
    let find = |port| {
        snapshot
            .connections
            .iter()
            .find(|c| c.remote_port == Some(port))
            .expect("restored")
    };
    assert_eq!(find(1).first_seen, start + 1_000);
    assert_eq!(
        find(1).ended,
        Some(Ending {
            last_seen: start + 1_000,
            missing_at: start + 2_000
        })
    );
    assert_eq!(
        find(2).ended,
        Some(Ending {
            last_seen: start + 2_000,
            missing_at: again
        })
    );
    assert_eq!(
        snapshot.gaps,
        [Gap {
            start: start + 2_000,
            end: again,
            reason: GapReason::NotCollecting
        }]
    );
}

#[test]
fn saved_history_is_private_limited_and_can_be_deleted() {
    let parent = tempfile::tempdir().expect("a directory");
    let directory = parent.path().join("history");
    let app = Proc::app("Alpha", 101);
    let one = |port| {
        vec![
            vec![],
            vec![app.tcp("198.51.100.1", port, 50_000).get()],
            vec![],
        ]
    };
    let mut store = HistoryStore::open(&directory, 3).expect("writable");
    let today = 20_000 * DAY + DAY / 2;
    session(&mut store, today - 5 * DAY, one(5));
    session(&mut store, today - 2 * DAY, one(2));
    session(&mut store, today, one(1));

    let mode =
        |path: &std::path::Path| fs::metadata(path).expect("exists").permissions().mode() & 0o777;
    assert_eq!(mode(&directory), 0o700);
    let files = || -> Vec<_> {
        fs::read_dir(&directory)
            .expect("readable")
            .map(|entry| entry.expect("readable").path())
            .collect()
    };
    assert!(!files().is_empty());
    assert!(files().iter().all(|file| mode(file) == 0o600));

    // Three days are kept, so five days ago is over.
    let saved = store.load(today + 10_000, 100).expect("readable");
    let ports: Vec<_> = saved
        .expect("saved")
        .connections
        .iter()
        .filter_map(|(record, _)| record.remote_port)
        .collect();
    assert_eq!(ports, [2, 1]);
    let text: String = files()
        .iter()
        .map(|file| fs::read_to_string(file).expect("text"))
        .collect();
    assert!(!text.contains("\"remotePort\":5"), "still on the disk");

    store.clear().expect("deletable");
    assert_eq!(files(), Vec::<std::path::PathBuf>::new());
}

#[test]
fn a_damaged_history_is_not_fatal() {
    let directory = tempfile::tempdir().expect("a directory");
    let app = Proc::app("Alpha", 101);
    let mut store = HistoryStore::open(directory.path(), 7).expect("writable");
    let start = 20_000 * DAY;
    let socket = app.tcp("198.51.100.1", 1, 50_001).get();
    session(&mut store, start, vec![vec![], vec![socket], vec![]]);
    let file = fs::read_dir(directory.path())
        .expect("readable")
        .next()
        .expect("one file")
        .expect("readable")
        .path();
    let good = fs::read(&file).expect("readable");
    // Cut anywhere, as after a power failure, and with rubbish at the end.
    for length in (0..=good.len()).step_by(7) {
        let mut damaged = good[..length].to_vec();
        damaged.extend_from_slice(b"\xff\x00{\"type\":");
        fs::write(&file, damaged).expect("writable");
        let saved = store.load(start + 5_000, 100).expect("no error");
        if let Some(saved) = saved {
            assert!(engine().restore(saved));
        }
    }
}
