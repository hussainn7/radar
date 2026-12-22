use radar_collector::SystemCollector;
use radar_fixture::DemoGeo;
#[cfg(not(feature = "bench"))]
use radar_fixture::{DemoCollector, Scenario};
use radar_protocol::{EngineMessage, Settings};
use radar_session::{History, Session, SessionConfig, Sources};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use tauri::{AppHandle, Manager};

use crate::geo::GeoFiles;
use crate::settings::SettingsFile;

#[cfg(not(feature = "bench"))]
/// Seconds of synthetic past in demo mode, so the timeline is not empty.
const DEMO_BACKFILL: u64 = 180;

pub struct AppState {
    session: Mutex<Session>,
    pub geo: GeoFiles,
    pub settings: SettingsFile,
    history: PathBuf,
    /// Apps the engine has reported. Only their icons may be asked for.
    reported: Mutex<HashSet<String>>,
}

impl AppState {
    pub fn new(app: &AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        let paths = app.path();
        let data = paths.app_data_dir()?;
        let geo = GeoFiles::new(paths.resource_dir().ok().as_deref(), &data);
        let settings = SettingsFile::new(&paths.app_config_dir()?);
        let history = data.join("history");
        let session = Session::spawn(
            Sources {
                live: Arc::new(SystemCollector::new()),
                #[cfg(not(feature = "bench"))]
                demo: Arc::new(DemoCollector::new(Scenario::default(), DEMO_BACKFILL)),
                #[cfg(feature = "bench")]
                demo: Arc::new(crate::bench::LoadCollector::from_env()),
                demo_geo: Arc::new(DemoGeo),
            },
            geo.open(),
            SessionConfig::default(),
        )?;
        let state = Self {
            session: Mutex::new(session),
            geo,
            settings,
            history,
            reported: Mutex::default(),
        };
        state.apply(&state.settings.load());
        Ok(state)
    }

    pub fn session(&self) -> MutexGuard<'_, Session> {
        // The session has no invariant a panicking command could break.
        self.session.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn apply(&self, settings: &Settings) {
        self.session().set_history(History {
            directory: self.history.clone(),
            retention_days: settings.keep_history.then_some(settings.retention_days),
        });
    }

    pub fn note_apps(&self, message: &EngineMessage) {
        let apps = match message {
            EngineMessage::Snapshot(snapshot) => &snapshot.apps,
            EngineMessage::Delta(delta) => &delta.apps,
        };
        if !apps.is_empty() {
            let mut reported = self.reported.lock().unwrap_or_else(PoisonError::into_inner);
            reported.extend(apps.iter().map(|app| app.id.clone()));
        }
    }

    pub fn has_reported(&self, app_id: &str) -> bool {
        self.reported
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .contains(app_id)
    }

    pub fn shutdown(&self) {
        self.session().shutdown();
    }
}
