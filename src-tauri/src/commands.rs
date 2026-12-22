//! Commands the interface may call. None takes a path, a program or an address.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use radar_protocol::{CommandError, EngineMessage, Mode, PROTOCOL_VERSION, Settings};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::icon;
use crate::settings::sanitize;
use crate::state::AppState;

type Result<T> = std::result::Result<T, CommandError>;

fn error(code: &str, message: impl ToString) -> CommandError {
    CommandError {
        code: code.into(),
        message: message.to_string(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    protocol_version: u32,
    app_version: String,
    settings: Settings,
}

#[tauri::command]
pub fn connect(
    app: AppHandle,
    state: State<'_, AppState>,
    channel: Channel<EngineMessage>,
) -> Bootstrap {
    let handle = app.clone();
    state.session().connect(Box::new(move |message| {
        handle.state::<AppState>().note_apps(&message);
        channel.send(message).is_ok()
    }));
    Bootstrap {
        protocol_version: PROTOCOL_VERSION,
        app_version: app.package_info().version.to_string(),
        settings: state.settings.load(),
    }
}

#[tauri::command]
pub fn disconnect(state: State<'_, AppState>) {
    state.session().disconnect();
}

#[tauri::command]
pub fn acknowledge(state: State<'_, AppState>, seq: u64) {
    state.session().acknowledge(seq);
}

#[tauri::command]
pub fn resync(state: State<'_, AppState>) {
    state.session().resync();
}

#[tauri::command]
pub fn set_mode(state: State<'_, AppState>, mode: Mode) {
    state.session().set_mode(mode);
}

#[tauri::command]
pub fn start_hands_off(state: State<'_, AppState>) {
    state.session().start_hands_off();
}

#[tauri::command]
pub fn reset_hands_off(state: State<'_, AppState>) {
    state.session().reset_hands_off();
}

#[tauri::command]
pub fn clear_history(state: State<'_, AppState>) {
    state.session().clear_history();
}

#[tauri::command]
pub fn update_settings(state: State<'_, AppState>, settings: Settings) -> Result<Settings> {
    let settings = sanitize(settings);
    state
        .settings
        .save(&settings)
        .map_err(|e| error("settings", e))?;
    state.apply(&settings);
    Ok(settings)
}

/// The file is chosen in a native dialog on this side, so the interface never
/// learns or supplies a path.
#[tauri::command]
pub async fn import_geo_database(app: AppHandle) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .set_title("Choose a MaxMind DB file")
            .add_filter("MaxMind DB", &["mmdb"])
            .blocking_pick_file()
        else {
            return Ok(false);
        };
        let path = file.into_path().map_err(|e| error("path", e))?;
        let state = app.state::<AppState>();
        state.geo.import(&path).map_err(|e| error("geo", e))?;
        state.session().set_geo(state.geo.open());
        Ok(true)
    })
    .await
    .map_err(|e| error("geo", e))?
}

#[tauri::command]
pub fn remove_geo_database(state: State<'_, AppState>) -> Result<()> {
    state.geo.remove_import().map_err(|e| error("geo", e))?;
    state.session().set_geo(state.geo.open());
    Ok(())
}

/// The icon of an app the engine has reported, as a `data:` URL. `None` for
/// anything else, so this cannot be used to look at files.
#[tauri::command]
pub async fn app_icon(app: AppHandle, app_id: String) -> Option<String> {
    if !app.state::<AppState>().has_reported(&app_id) {
        return None;
    }
    let source = icon::source_of(&app_id)?;
    // AppKit is only touched on the main thread.
    let (reply, icon) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let _ = reply.send(icon::png_of(&source));
    })
    .ok()?;
    let png = tauri::async_runtime::spawn_blocking(move || icon.recv().ok().flatten())
        .await
        .ok()??;
    Some(format!("data:image/png;base64,{}", BASE64.encode(png)))
}
