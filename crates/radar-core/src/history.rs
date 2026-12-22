//! Optional history on disk. The engine does no I/O: the caller hands each
//! delta to a [`HistoryStore`] and a loaded history to `Engine::restore`.
//!
//! One JSON object per line, in files named `2026-12-22-0001.jsonl`. A new file
//! starts with each session, each UTC day and every 8 MB, so files are only
//! ever appended to by the process that created them. Each begins with a
//! `session` line and repeats the apps it names, so any older file can go.

use radar_protocol::{App, ConnectionRecord, Delta, Ending, Gap, GapReason, Millis};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{DirBuilder, File, OpenOptions, Permissions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

use crate::calendar::{DAY_MS, Day};
use crate::engine::Engine;

const VERSION: u32 = 1;
/// A real line has a few hundred bytes.
const MAX_LINE: u64 = 64 * 1024;

#[derive(Debug, Clone, Copy)]
struct Limits {
    file_bytes: u64,
    total_bytes: u64,
}

const LIMITS: Limits = Limits {
    file_bytes: 8 * 1024 * 1024,
    total_bytes: 64 * 1024 * 1024,
};

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Line {
    /// First line of a file. Files with the same id continue each other.
    Session {
        version: u32,
        id: Millis,
        from: Millis,
    },
    App(App),
    Gap(Gap),
    /// Ended, or still open when the session stopped.
    Connection(ConnectionRecord),
    Stop {
        at: Millis,
    },
}

/// What was read back, oldest ending first. Connections that were open when
/// the last session stopped have no ending and come last.
#[derive(Debug, Clone, PartialEq)]
pub struct SavedHistory {
    /// Oldest time covered.
    pub start: Millis,
    /// Time up to which the last session is known to have observed.
    pub end: Millis,
    pub connections: Vec<(ConnectionRecord, App)>,
    pub gaps: Vec<Gap>,
}

pub struct HistoryStore {
    directory: PathBuf,
    retention_ms: u64,
    limits: Limits,
    /// Engine time at which the current session began to be written.
    session: Option<Millis>,
    current: Option<Part>,
}

/// The file being written.
struct Part {
    file: File,
    day: Day,
    size: u64,
    apps: HashSet<String>,
}

type PartName = (Day, u32);

impl HistoryStore {
    /// Creates the directory if needed and makes it private to the user.
    pub fn open(directory: impl Into<PathBuf>, retention_days: u16) -> io::Result<Self> {
        let directory = directory.into();
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&directory)?;
        std::fs::set_permissions(&directory, Permissions::from_mode(0o700))?;
        Ok(Self {
            directory,
            retention_ms: u64::from(retention_days.max(1)) * DAY_MS,
            limits: LIMITS,
            session: None,
            current: None,
        })
    }

    /// Writes what a delta finalised: ended connections and gaps. Must be
    /// called right after the engine returned it.
    ///
    /// The first delta only marks where the session begins, because everything
    /// that ended in it did so before. After an error the store can still be
    /// used; what the failed call was to write is lost.
    pub fn append(&mut self, delta: &Delta, engine: &Engine) -> io::Result<()> {
        if self.session.is_none() {
            return self.start_part(delta.now);
        }
        let ended = delta.connections.iter().filter(|r| r.ended.is_some());
        let mut ended = ended.peekable();
        if ended.peek().is_none() && delta.gaps.is_empty() {
            return Ok(());
        }
        let full =
            |part: &Part| part.day != Day::of(delta.now) || part.size >= self.limits.file_bytes;
        if self.current.as_ref().is_none_or(full) {
            self.start_part(delta.now)?;
        }
        let mut lines = Vec::new();
        for gap in &delta.gaps {
            push(&mut lines, &Line::Gap(*gap))?;
        }
        for record in ended {
            self.push_connection(&mut lines, record, engine)?;
        }
        self.write(&lines)
    }

    /// Ends the session. Notes which connections were still open.
    pub fn finish(&mut self, engine: &Engine) -> io::Result<()> {
        if self.session.is_none() {
            return Ok(());
        }
        if self.current.is_none() {
            self.start_part(engine.now())?;
        }
        let mut lines = Vec::new();
        for record in engine.records().filter(|r| r.ended.is_none()) {
            self.push_connection(&mut lines, record, engine)?;
        }
        push(&mut lines, &Line::Stop { at: engine.now() })?;
        let result = self.write(&lines);
        self.session = None;
        self.current = None;
        result
    }

    /// Deletes every history file.
    pub fn clear(&mut self) -> io::Result<()> {
        self.session = None;
        self.current = None;
        for name in self.parts()? {
            std::fs::remove_file(self.path(name))?;
        }
        Ok(())
    }

    /// Reads at most the newest `max_records` connections within the retention
    /// before `now`, the current wall clock. Damaged lines are skipped. `None`
    /// if nothing is saved.
    pub fn load(&self, now: Millis, max_records: usize) -> io::Result<Option<SavedHistory>> {
        self.prune(now)?;
        let mut reader = Loader::new(max_records);
        for name in self.parts()? {
            reader.read(&self.path(name))?;
        }
        Ok(reader.finish(now.saturating_sub(self.retention_ms)))
    }

    fn start_part(&mut self, now: Millis) -> io::Result<()> {
        self.current = None;
        self.prune(now)?;
        let day = Day::of(now);
        let last = self.parts()?.into_iter().filter(|(d, _)| *d == day).max();
        let name = (day, last.map_or(1, |(_, n)| n.saturating_add(1)));
        let file = OpenOptions::new()
            .append(true)
            .create_new(true)
            .mode(0o600)
            .open(self.path(name))?;
        self.current = Some(Part {
            file,
            day,
            size: 0,
            apps: HashSet::new(),
        });
        let id = *self.session.get_or_insert(now);
        let mut line = Vec::new();
        push(
            &mut line,
            &Line::Session {
                version: VERSION,
                id,
                from: now,
            },
        )?;
        self.write(&line)
    }

    fn push_connection(
        &mut self,
        lines: &mut Vec<u8>,
        record: &ConnectionRecord,
        engine: &Engine,
    ) -> io::Result<()> {
        // Without its app a record cannot be shown. That only happens if the
        // record was evicted in the sample in which it ended.
        let (Some(part), Some(app)) = (&mut self.current, engine.app(&record.app_id)) else {
            return Ok(());
        };
        if part.apps.insert(app.id.clone()) {
            push(lines, &Line::App(app.clone()))?;
        }
        push(lines, &Line::Connection(record.clone()))
    }

    fn write(&mut self, lines: &[u8]) -> io::Result<()> {
        let Some(part) = &mut self.current else {
            return Ok(());
        };
        let result = part.file.write_all(lines);
        part.size += lines.len() as u64;
        if result.is_err() {
            // The file may end in half a line. Go on in a new one.
            self.current = None;
        }
        result
    }

    /// Removes files outside the retention, then the oldest ones until the rest
    /// leaves room for one more file.
    fn prune(&self, now: Millis) -> io::Result<()> {
        let mut parts = VecDeque::new();
        let mut total = 0;
        for name in self.parts()? {
            let path = self.path(name);
            if name.0.end().saturating_add(self.retention_ms) <= now {
                std::fs::remove_file(path)?;
                continue;
            }
            let size = std::fs::metadata(&path)?.len();
            total += size;
            parts.push_back((path, size));
        }
        while total + self.limits.file_bytes > self.limits.total_bytes
            && let Some((path, size)) = parts.pop_front()
        {
            std::fs::remove_file(path)?;
            total -= size;
        }
        Ok(())
    }

    /// History files, oldest first. Other files are left alone.
    fn parts(&self) -> io::Result<Vec<PartName>> {
        let mut names = Vec::new();
        for entry in std::fs::read_dir(&self.directory)? {
            let name = entry?.file_name();
            names.extend(name.to_str().and_then(parse_name));
        }
        names.sort_unstable();
        Ok(names)
    }

    fn path(&self, (day, number): PartName) -> PathBuf {
        self.directory.join(format!("{day}-{number:04}.jsonl"))
    }
}

fn parse_name(name: &str) -> Option<PartName> {
    let (day, number) = name.strip_suffix(".jsonl")?.rsplit_once('-')?;
    let parsed = (day.parse().ok()?, number.parse().ok()?);
    (format!("{}-{:04}.jsonl", parsed.0, parsed.1) == name).then_some(parsed)
}

fn push(out: &mut Vec<u8>, line: &Line) -> io::Result<()> {
    serde_json::to_writer(&mut *out, line)?;
    out.push(b'\n');
    Ok(())
}

struct Loader {
    max_records: usize,
    start: Option<Millis>,
    /// Newest time any line speaks of.
    end: Millis,
    session: Option<Millis>,
    apps: HashMap<String, App>,
    ended: VecDeque<(ConnectionRecord, App)>,
    open: Vec<(ConnectionRecord, App)>,
    gaps: Vec<Gap>,
}

impl Loader {
    fn new(max_records: usize) -> Self {
        Self {
            max_records,
            start: None,
            end: 0,
            session: None,
            apps: HashMap::new(),
            ended: VecDeque::new(),
            open: Vec::new(),
            gaps: Vec::new(),
        }
    }

    fn read(&mut self, path: &Path) -> io::Result<()> {
        let mut file = BufReader::new(File::open(path)?);
        let mut bytes = Vec::new();
        self.apps.clear();
        let mut known = false;
        loop {
            bytes.clear();
            if (&mut file).take(MAX_LINE).read_until(b'\n', &mut bytes)? == 0 {
                return Ok(());
            }
            // The rest of an overlong line fails to parse as well.
            let Ok(line) = serde_json::from_slice(&bytes) else {
                continue;
            };
            if let Line::Session { version, .. } = &line {
                known = *version == VERSION;
            }
            if known {
                self.apply(line);
            }
        }
    }

    fn apply(&mut self, line: Line) {
        match line {
            Line::Session { id, from, .. } => {
                if self.session != Some(id) {
                    self.finish_open(from);
                    if self.start.is_some() && self.end < from {
                        self.gaps.push(Gap {
                            start: self.end,
                            end: from,
                            reason: GapReason::NotCollecting,
                        });
                    }
                    self.session = Some(id);
                }
                self.start.get_or_insert(from);
                self.end = self.end.max(from);
            }
            Line::App(app) => {
                self.apps.insert(app.id.clone(), app);
            }
            Line::Gap(gap) if gap.start < gap.end => {
                self.end = self.end.max(gap.end);
                self.gaps.push(gap);
            }
            Line::Connection(record) => {
                let Some(app) = self.apps.get(&record.app_id).cloned() else {
                    return;
                };
                match record.ended {
                    None => self.open.push((record, app)),
                    Some(e) if record.first_seen <= e.last_seen && e.last_seen <= e.missing_at => {
                        self.end = self.end.max(e.missing_at);
                        self.push_ended(record, app, e);
                    }
                    Some(_) => {}
                }
            }
            Line::Stop { at } => self.end = self.end.max(at),
            Line::Gap(_) => {}
        }
    }

    /// What was open at the end of one session ended before the next.
    fn finish_open(&mut self, missing_at: Millis) {
        for (mut record, app) in std::mem::take(&mut self.open) {
            if record.first_seen <= self.end && self.end <= missing_at {
                let ending = Ending {
                    last_seen: self.end,
                    missing_at,
                };
                record.ended = Some(ending);
                self.push_ended(record, app, ending);
            }
        }
    }

    fn push_ended(&mut self, record: ConnectionRecord, app: App, ending: Ending) {
        if self.max_records == 0 {
            return;
        }
        if self.ended.len() == self.max_records
            && let Some((dropped, _)) = self.ended.pop_front()
        {
            let missing_at = dropped.ended.map_or(ending.missing_at, |e| e.missing_at);
            self.start = self.start.max(Some(missing_at));
        }
        self.ended.push_back((record, app));
    }

    fn finish(mut self, oldest: Millis) -> Option<SavedHistory> {
        let start = self.start?.max(oldest);
        let end = self.end;
        if end <= start {
            return None;
        }
        let mut connections = Vec::from(self.ended);
        connections.retain(|(r, _)| r.ended.is_some_and(|e| e.missing_at >= start));
        connections.sort_by_key(|(r, _)| r.ended.map(|e| e.missing_at));
        self.open.retain(|(r, _)| r.first_seen <= end);
        connections.append(&mut self.open);
        self.gaps.retain(|gap| gap.end >= start);
        Some(SavedHistory {
            start,
            end,
            connections,
            gaps: self.gaps,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::EngineConfig;
    use radar_fixture::{DemoGeo, Scenario};
    use radar_protocol::{Mode, SampleTime};
    use std::sync::Arc;
    use tempfile::TempDir;

    const START: Millis = 1_767_225_600_000;

    fn engine() -> Engine {
        let mut config = EngineConfig::new(Mode::Demo);
        config.history_ms = 40 * DAY_MS;
        Engine::new(config, Arc::new(DemoGeo))
    }

    fn sample(scenario_tick: u64, wall_ms: Millis) -> radar_protocol::RawSnapshot {
        let mut sample = Scenario::default().snapshot(
            0,
            SampleTime {
                wall_ms,
                continuous_ms: wall_ms - START + 1,
                awake_ms: wall_ms - START + 1,
            },
        );
        sample.observations = Scenario::default().observations(scenario_tick);
        sample
    }

    /// Runs a session from `from` for `seconds` and writes it.
    fn session(store: &mut HistoryStore, engine: &mut Engine, from: Millis, seconds: u64) {
        for second in 0..seconds {
            let delta = engine.ingest(&sample(second, from + second * 1_000));
            store.append(&delta, engine).expect("written");
        }
    }

    fn store(directory: &TempDir) -> HistoryStore {
        HistoryStore::open(directory.path().join("history"), 7).expect("opened")
    }

    fn files(store: &HistoryStore) -> Vec<String> {
        let parts = store.parts().expect("listed");
        parts
            .into_iter()
            .map(|name| {
                store
                    .path(name)
                    .file_name()
                    .unwrap()
                    .to_str()
                    .unwrap()
                    .into()
            })
            .collect()
    }

    fn ended(engine: &Engine) -> Vec<ConnectionRecord> {
        let mut records: Vec<_> = engine
            .records()
            .filter(|r| r.ended.is_some())
            .cloned()
            .collect();
        records.sort_by_key(|r| r.ended.map(|e| e.missing_at));
        records
    }

    #[test]
    fn a_session_comes_back_as_it_was() {
        let directory = TempDir::new().unwrap();
        let mut store = store(&directory);
        let mut first = engine();
        session(&mut store, &mut first, START, 120);
        store.finish(&first).unwrap();
        let saved = store.load(START + 200_000, 20_000).unwrap().unwrap();
        assert_eq!((saved.start, saved.end), (START, START + 119_000));
        let open = saved.connections.iter().filter(|(r, _)| r.ended.is_none());
        assert_eq!(
            open.count(),
            first.records().filter(|r| r.ended.is_none()).count()
        );

        let mut second = engine();
        assert!(second.restore(saved.clone()));
        assert!(!second.restore(saved), "only once");
        assert_eq!(second.now(), START + 119_000);
        assert_eq!(second.snapshot().status.active_connections, 0);
        let without_ids = |records: Vec<ConnectionRecord>| {
            let ids = records.into_iter().map(|r| ConnectionRecord { id: 0, ..r });
            ids.collect::<Vec<_>>()
        };
        assert_eq!(without_ids(ended(&second)), without_ids(ended(&first)));

        let delta = second.ingest(&sample(500, START + 200_000));
        let gap = Gap {
            start: START + 119_000,
            end: START + 200_000,
            reason: GapReason::NotCollecting,
        };
        assert_eq!(delta.gaps, [gap]);
        for record in second.records() {
            match record.ended {
                None => assert!(record.preexisting && record.first_seen == gap.end),
                Some(e) if e.missing_at == gap.end => assert_eq!(e.last_seen, gap.start),
                Some(e) => assert!(e.missing_at <= gap.start),
            }
        }
        assert!(second.snapshot().status.active_connections > 0);
    }

    #[test]
    fn an_app_saved_under_another_name_is_corrected() {
        let directory = TempDir::new().unwrap();
        let mut store = store(&directory);
        let mut first = engine();
        session(&mut store, &mut first, START, 5);
        store.finish(&first).unwrap();
        let mut saved = store.load(START + 10_000, 20_000).unwrap().unwrap();
        for (_, app) in &mut saved.connections {
            app.name = "Old name".into();
        }

        let mut second = engine();
        second.restore(saved);
        let restored = second.snapshot().apps;
        assert!(restored.iter().all(|app| app.name == "Old name"));

        let delta = second.ingest(&sample(4, START + 10_000));
        assert!(!delta.apps.is_empty());
        for app in &delta.apps {
            assert_ne!(app.name, "Old name");
            assert!(second.snapshot().apps.contains(app));
        }
        let again = second.ingest(&sample(4, START + 11_000));
        assert_eq!(again.apps, []);
    }

    #[test]
    fn sessions_are_joined_by_gaps() {
        let directory = TempDir::new().unwrap();
        let mut store = store(&directory);
        for n in 0..3 {
            let mut engine = engine();
            if let Some(saved) = store.load(START + n * 1_000_000, 20_000).unwrap() {
                engine.restore(saved);
            }
            session(&mut store, &mut engine, START + n * 1_000_000, 100);
            store.finish(&engine).unwrap();
        }
        let saved = store.load(START + 3_000_000, 20_000).unwrap().unwrap();
        let gaps: Vec<_> = saved.gaps.iter().map(|g| (g.start, g.end)).collect();
        assert_eq!(
            gaps,
            [
                (START + 99_000, START + 1_000_000),
                (START + 1_099_000, START + 2_000_000)
            ]
        );
        // What was open at a stop is saved once, with the honest bounds.
        let across: Vec<_> = saved
            .connections
            .iter()
            .filter_map(|(r, _)| r.ended)
            .filter(|e| e.last_seen == START + 99_000)
            .collect();
        assert!(!across.is_empty());
        assert!(across.iter().all(|e| e.missing_at == START + 1_000_000));
        let mut keys: Vec<_> = saved
            .connections
            .iter()
            .map(|(r, _)| (r.first_seen, r.pid, r.local_port, r.remote_ip.clone()))
            .collect();
        let count = keys.len();
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), count, "nothing is there twice");
    }

    #[test]
    fn a_crash_loses_no_more_than_the_open_connections() {
        let directory = TempDir::new().unwrap();
        let mut store = store(&directory);
        let mut engine = engine();
        session(&mut store, &mut engine, START, 100);
        let path = store.path(store.parts().unwrap()[0]);
        let mut bytes = std::fs::read(&path).unwrap();
        let whole = store.load(START + 100_000, 20_000).unwrap().unwrap();
        assert_eq!(whole.connections.len(), ended(&engine).len());
        // Half a line, a foreign line, and one of absurd length.
        bytes.truncate(bytes.len() - 40);
        bytes.extend(b"\n{\"type\":\"surprise\"}\n\xff\xfe\n");
        bytes.extend(vec![b'['; MAX_LINE as usize * 2]);
        std::fs::write(&path, bytes).unwrap();
        let rest = store.load(START + 100_000, 20_000).unwrap().unwrap();
        assert_eq!(
            rest.connections,
            whole.connections[..whole.connections.len() - 1]
        );
    }

    #[test]
    fn only_the_user_may_read_it() {
        let directory = TempDir::new().unwrap();
        let path = directory.path().join("history");
        std::fs::create_dir(&path).unwrap();
        std::fs::set_permissions(&path, Permissions::from_mode(0o755)).unwrap();
        let mut store = store(&directory);
        session(&mut store, &mut engine(), START, 10);
        let mode = |path: &Path| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&path), 0o700);
        assert_eq!(mode(&store.path(store.parts().unwrap()[0])), 0o600);
    }

    #[test]
    fn days_get_their_own_files_and_old_ones_go() {
        let directory = TempDir::new().unwrap();
        let mut store = store(&directory);
        let mut engine = engine();
        session(&mut store, &mut engine, START + DAY_MS - 60_000, 120);
        assert_eq!(
            files(&store),
            ["2026-01-01-0001.jsonl", "2026-01-02-0001.jsonl"]
        );
        let saved = store
            .load(START + DAY_MS + 60_000, 20_000)
            .unwrap()
            .unwrap();
        assert_eq!(saved.gaps, [], "one session");
        assert_eq!(saved.connections.len(), ended(&engine).len());
        // The first day ended 7 days ago: its file goes, the second stays.
        let saved = store.load(START + 8 * DAY_MS, 20_000).unwrap().unwrap();
        assert_eq!(files(&store), ["2026-01-02-0001.jsonl"]);
        assert!(saved.start >= START + DAY_MS);
        assert!(store.load(START + 9 * DAY_MS, 20_000).unwrap().is_none());
        assert_eq!(files(&store).len(), 0);
    }

    #[test]
    fn the_size_is_limited() {
        let directory = TempDir::new().unwrap();
        let mut store = store(&directory);
        store.limits = Limits {
            file_bytes: 10_000,
            total_bytes: 40_000,
        };
        let mut engine = engine();
        session(&mut store, &mut engine, START, 600);
        let sizes: Vec<_> = store
            .parts()
            .unwrap()
            .into_iter()
            .map(|name| std::fs::metadata(store.path(name)).unwrap().len())
            .collect();
        assert!(sizes.len() > 2 && sizes.iter().sum::<u64>() < 45_000);
        let saved = store.load(START + 600_000, 20_000).unwrap().unwrap();
        assert!(saved.start > START, "the beginning is gone");
        assert_eq!(saved.gaps, []);
        for (record, _) in &saved.connections {
            assert!(record.ended.unwrap().missing_at >= saved.start);
        }
    }

    #[test]
    fn only_the_newest_connections_are_loaded() {
        let directory = TempDir::new().unwrap();
        let mut store = store(&directory);
        let mut first = engine();
        session(&mut store, &mut first, START, 300);
        let saved = store.load(START + 300_000, 10).unwrap().unwrap();
        let newest = ended(&first).split_off(ended(&first).len() - 10);
        let loaded: Vec<_> = saved.connections.iter().map(|(r, _)| r.id).collect();
        assert_eq!(loaded, newest.iter().map(|r| r.id).collect::<Vec<_>>());
        assert!(saved.start > START);
        // An engine with less room keeps the newest of those.
        let mut small = EngineConfig::new(Mode::Demo);
        small.max_records = 4;
        let mut small = Engine::new(small, Arc::new(DemoGeo));
        small.restore(saved);
        assert_eq!(small.records().count(), 4);
        assert_eq!(
            small.records().last().and_then(|r| r.ended),
            newest[9].ended
        );
    }

    #[test]
    fn clearing_removes_only_history_files() {
        let directory = TempDir::new().unwrap();
        let mut store = store(&directory);
        let mut engine = engine();
        session(&mut store, &mut engine, START, 50);
        let other = directory.path().join("history/notes.txt");
        std::fs::write(&other, "mine").unwrap();
        store.clear().unwrap();
        assert_eq!(files(&store).len(), 0);
        assert!(other.exists());
        // Writing goes on with what happens from now on.
        session(&mut store, &mut engine, START + 50_000, 50);
        let saved = store.load(START + 100_000, 20_000).unwrap().unwrap();
        assert_eq!(saved.start, START + 50_000);
    }

    #[test]
    fn a_clock_set_back_does_not_bring_a_future() {
        let directory = TempDir::new().unwrap();
        let mut store = store(&directory);
        let mut first = engine();
        session(&mut store, &mut first, START, 100);
        store.finish(&first).unwrap();
        let mut second = engine();
        second.restore(store.load(START + 100_000, 20_000).unwrap().unwrap());
        let before = second.records().count();
        let delta = second.ingest(&sample(500, START + 50_500));
        assert_eq!(second.now(), START + 50_500);
        assert_eq!(
            before + delta.connections.len() - delta.evicted.len(),
            second.records().count()
        );
        assert!(ended(&second).iter().all(|r| {
            r.ended.unwrap().missing_at <= START + 50_000 && r.first_seen < START + 50_000
        }));
        assert_eq!(delta.gaps.len(), 1);
        assert!(delta.gaps[0].start <= START + 50_000);
        assert_eq!(delta.gaps[0].end, START + 50_500);
        // Everything in the future: as if there were no history.
        let mut third = engine();
        third.restore(store.load(START + 100_000, 20_000).unwrap().unwrap());
        let delta = third.ingest(&sample(500, START + 1));
        assert_eq!(delta.now, START + 1);
    }
}
