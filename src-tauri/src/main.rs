//! The desktop shell: window, commands and files. Everything that can run
//! without a webview lives in the other crates.

#[cfg(feature = "bench")]
mod bench;
mod commands;
mod geo;
mod icon;
mod settings;
mod state;

use tauri::{Manager, RunEvent, WindowEvent};

use crate::state::AppState;

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::connect,
            commands::disconnect,
            commands::acknowledge,
            commands::resync,
            commands::set_mode,
            commands::start_hands_off,
            commands::reset_hands_off,
            commands::clear_history,
            commands::update_settings,
            commands::import_geo_database,
            commands::remove_geo_database,
            commands::app_icon,
            #[cfg(feature = "bench")]
            bench::bench_report,
        ])
        .setup(|app| {
            let state = AppState::new(app.handle())?;
            app.manage(state);
            #[cfg(feature = "bench")]
            bench::allow(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window ends observation at once, not when the
            // process happens to exit.
            if let WindowEvent::Destroyed = event {
                window.state::<AppState>().shutdown();
            }
        })
        .build(tauri::generate_context!())
        .expect("Radar could not start");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            handle.state::<AppState>().shutdown();
        }
    });
}
