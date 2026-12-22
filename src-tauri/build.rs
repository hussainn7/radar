const COMMANDS: &[&str] = &[
    "connect",
    "disconnect",
    "acknowledge",
    "resync",
    "set_mode",
    "start_hands_off",
    "reset_hands_off",
    "clear_history",
    "update_settings",
    "import_geo_database",
    "remove_geo_database",
    "app_icon",
];

fn main() {
    // Declaring the commands makes each one need an explicit permission in
    // `capabilities/main.json`.
    let mut commands = COMMANDS.to_vec();
    if std::env::var_os("CARGO_FEATURE_BENCH").is_some() {
        commands.push("bench_report");
    }
    // The build script ends after this, so leaking the list costs nothing.
    let manifest = tauri_build::AppManifest::new().commands(commands.leak());
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("Tauri build configuration is valid");
}
