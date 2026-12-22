use radar_core::{Engine, HistoryStore};
use radar_protocol::{Delta, HistoryStatus, Millis};
use std::io;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

/// Where history is kept and for how long.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct History {
    pub directory: PathBuf,
    /// `None` keeps nothing on disk and removes what is there.
    pub retention_days: Option<u16>,
}

/// The optional history on disk. Any failure turns it off and is reported,
/// so nobody relies on a history that is not being written.
#[derive(Default)]
pub struct Archive {
    store: Option<HistoryStore>,
    failure: Option<String>,
}

impl Archive {
    pub fn status(&self) -> HistoryStatus {
        match (&self.failure, &self.store) {
            (Some(reason), _) => HistoryStatus::Failed {
                reason: reason.clone(),
            },
            (None, Some(_)) => HistoryStatus::Saving,
            (None, None) => HistoryStatus::MemoryOnly,
        }
    }

    /// Applies the setting. What an earlier launch saved comes back only if
    /// the engine has not seen a sample yet.
    pub fn configure(&mut self, history: &History, engine: &mut Engine, max_records: usize) {
        let result = self.reopen(history, engine, max_records);
        self.settle(result);
    }

    pub fn append(&mut self, delta: &Delta, engine: &Engine) {
        if let Some(store) = &mut self.store {
            let result = store.append(delta, engine);
            self.settle(result);
        }
    }

    pub fn finish(&mut self, engine: &Engine) {
        if let Some(store) = &mut self.store {
            let result = store.finish(engine);
            self.settle(result);
        }
    }

    pub fn clear(&mut self) {
        if let Some(store) = &mut self.store {
            let result = store.clear();
            self.settle(result);
        }
    }

    fn reopen(
        &mut self,
        history: &History,
        engine: &mut Engine,
        max_records: usize,
    ) -> io::Result<()> {
        self.finish(engine);
        self.store = None;
        self.failure = None;
        let Some(days) = history.retention_days else {
            if history.directory.exists() {
                HistoryStore::open(&history.directory, 1)?.clear()?;
            }
            return Ok(());
        };
        let store = HistoryStore::open(&history.directory, days)?;
        if let Some(saved) = store.load(wall_clock(), max_records)? {
            engine.restore(saved);
        }
        self.store = Some(store);
        Ok(())
    }

    fn settle(&mut self, result: io::Result<()>) {
        if let Err(error) = result {
            self.store = None;
            self.failure = Some(error.to_string());
        }
    }
}

fn wall_clock() -> Millis {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as Millis
}
