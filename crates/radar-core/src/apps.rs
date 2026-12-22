//! Groups processes the way a person thinks of them.

use crate::{executable, services::plain_name};
use radar_protocol::{App, AppKind, ProcessIdentity};

/// `launchd` accepts connections for services it starts on demand.
pub const LAUNCHD: u32 = 1;
const KERNEL: u32 = 0;
/// The system cuts process names at 15 or 16 bytes, depending on the source.
const NAME_LIMIT: usize = 15;

/// In order:
///
/// 1. the iOS, watchOS, tvOS or visionOS Simulator, whose copies of system
///    services would otherwise look like those of the Mac;
/// 2. the outermost `.app` bundle, so helpers and XPC services inside an app
///    count as that app;
/// 3. the outermost `.xpc` bundle, for services of system frameworks;
/// 4. the executable;
/// 5. the bare name, if the system did not give a path.
pub fn app_for(process: Option<&ProcessIdentity>) -> App {
    let Some(process) = process else {
        return App {
            id: "unattributed".into(),
            name: "Unattributed".into(),
            alias: None,
            kind: AppKind::Unattributed,
        };
    };
    match process
        .executable
        .as_deref()
        .filter(|path| !path.is_empty())
    {
        Some(path) => from_path(path),
        None => from_name(process),
    }
}

fn from_path(path: &str) -> App {
    // The data volume is also mounted here; the short path is the usual one.
    let path = path
        .strip_prefix("/System/Volumes/Data")
        .filter(|rest| rest.starts_with('/'))
        .unwrap_or(path);
    if let Some(app) = simulated(path) {
        return app;
    }
    if let Some((bundle, name)) = outermost_bundle(path, ".app") {
        // macOS runs a quarantined app from a random folder on each launch.
        let id = if path.contains("/AppTranslocation/") {
            format!("app:translocated/{name}.app")
        } else {
            format!("app:{bundle}")
        };
        return named(id, name, name, kind_of(path, AppKind::App));
    }
    if let Some((bundle, name)) = outermost_bundle(path, ".xpc") {
        let short = name.strip_prefix("com.apple.").unwrap_or(name);
        let kind = kind_of(path, AppKind::CommandLine);
        return named(format!("xpc:{bundle}"), name, short, kind);
    }
    let kind = kind_of(path, AppKind::CommandLine);
    if let Some((stable_path, name)) = executable::named_after_folder(path) {
        return named(format!("exe:{stable_path}"), name, name, kind);
    }
    let name = path
        .rsplit('/')
        .find(|part| !part.is_empty())
        .unwrap_or(path);
    named(format!("exe:{path}"), name, name, kind)
}

/// Uses the plain name if this is a known service of macOS, else `otherwise`.
fn named(id: String, technical: &str, otherwise: &str, kind: AppKind) -> App {
    let plain = match kind {
        AppKind::System => plain_name(technical),
        _ => None,
    };
    App {
        id,
        name: plain.unwrap_or(otherwise).into(),
        alias: plain.map(|_| technical.into()),
        kind,
    }
}

/// The parts of a simulated system are one app. An app installed in a simulated
/// device is its own, whatever device it runs in: the folders above it get new
/// random names with each installation.
fn simulated(path: &str) -> Option<App> {
    let (_, developer) = path.split_once("/Library/Developer/")?;
    let (id, name) = if let Some((_, installed)) =
        developer.split_once("/data/Containers/Bundle/Application/")
    {
        let (_, name) = outermost_bundle(installed, ".app")?;
        (
            format!("app:simulator/{name}.app"),
            format!("{name} (Simulator)"),
        )
    } else if developer.starts_with("CoreSimulator/Volumes/")
        || developer.starts_with("CoreSimulator/Profiles/Runtimes/")
    {
        ("app:simulator".into(), "Simulator".into())
    } else {
        return None;
    };
    Some(App {
        id,
        name,
        alias: None,
        kind: AppKind::App,
    })
}

fn from_name(process: &ProcessIdentity) -> App {
    let name = process.name.trim();
    if name.is_empty() {
        return App {
            id: format!("pid:{}", process.pid),
            name: format!("Process {}", process.pid),
            alias: None,
            kind: AppKind::CommandLine,
        };
    }
    // No other process can have these PIDs, so the name can be trusted.
    if matches!(process.pid, KERNEL | LAUNCHD) {
        return named(format!("system:{name}"), name, name, AppKind::System);
    }
    // Which app a cut name belongs to would be a guess, so it stays by itself
    // and shows that it was cut.
    let cut = name.len() >= NAME_LIMIT;
    App {
        id: format!("name:{name}"),
        name: format!("{name}{}", if cut { "…" } else { "" }),
        alias: None,
        kind: AppKind::CommandLine,
    }
}

/// Only folders that macOS itself protects from changes.
fn kind_of(path: &str, otherwise: AppKind) -> AppKind {
    let protected = [
        "/System/",
        "/usr/libexec/",
        "/usr/sbin/",
        "/sbin/",
        "/Library/Apple/",
    ]
    .iter()
    .any(|prefix| path.starts_with(prefix));
    // Other volumes are mounted here too. This one holds Safari and WebKit.
    let other_volume =
        path.starts_with("/System/Volumes/") && !path.starts_with("/System/Volumes/Preboot/");
    if protected && !other_volume {
        AppKind::System
    } else {
        otherwise
    }
}

/// Path and name of the first folder with this extension that contains the
/// executable. The name must not be empty, or a folder called `.app` would do.
fn outermost_bundle<'a>(path: &'a str, extension: &str) -> Option<(&'a str, &'a str)> {
    let mut start = 0;
    for part in path.split_inclusive('/') {
        let end = start + part.len();
        if let Some(folder) = part.strip_suffix('/')
            && let Some(split) = folder.len().checked_sub(extension.len())
            && split > 0
            && folder.is_char_boundary(split)
            && folder[split..].eq_ignore_ascii_case(extension)
        {
            return Some((&path[..end - 1], &folder[..split]));
        }
        start = end;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(path: &str) -> (String, String, AppKind) {
        let app = app_for(Some(&ProcessIdentity {
            pid: 500,
            start_time_ms: None,
            name: "ignored".into(),
            executable: Some(path.into()),
        }));
        (app.id, app.name, app.kind)
    }

    fn without_path(pid: u32, name: &str) -> (String, String, AppKind) {
        let app = app_for(Some(&ProcessIdentity {
            pid,
            start_time_ms: None,
            name: name.into(),
            executable: None,
        }));
        (app.id, app.name, app.kind)
    }

    fn expect(id: &str, name: &str, kind: AppKind) -> (String, String, AppKind) {
        (id.into(), name.into(), kind)
    }

    #[test]
    fn helpers_and_services_belong_to_the_outermost_app() {
        let harbor = expect("app:/Applications/Harbor.app", "Harbor", AppKind::App);
        for path in [
            "/Applications/Harbor.app/Contents/MacOS/Harbor",
            "/Applications/Harbor.app/Contents/Frameworks/Harbor Helper.app/Contents/MacOS/Harbor Helper",
            "/Applications/Harbor.app/Contents/XPCServices/net.xpc/Contents/MacOS/net",
            "/System/Volumes/Data/Applications/Harbor.app/Contents/MacOS/Harbor",
        ] {
            assert_eq!(app(path), harbor, "{path}");
        }
    }

    #[test]
    fn a_translocated_app_keeps_one_identity() {
        let path = |id: &str| {
            format!(
                "/private/var/folders/a/T/AppTranslocation/{id}/d/Quill.app/Contents/MacOS/Quill"
            )
        };
        assert_eq!(app(&path("1")), app(&path("2")));
    }

    #[test]
    fn system_parts_are_recognised() {
        assert_eq!(
            app("/System/Applications/Mail.app/Contents/MacOS/Mail"),
            expect("app:/System/Applications/Mail.app", "Mail", AppKind::System)
        );
        assert_eq!(
            app(
                "/System/Library/Frameworks/WebKit.framework/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking"
            ),
            expect(
                "xpc:/System/Library/Frameworks/WebKit.framework/XPCServices/com.apple.WebKit.Networking.xpc",
                "Web content in apps",
                AppKind::System
            )
        );
        assert_eq!(app("/usr/libexec/almanacd").2, AppKind::System);
        assert_eq!(
            app("/System/Volumes/Preboot/Cryptexes/App/usr/libexec/almanacd").2,
            AppKind::System
        );
        assert_eq!(
            app("/System/Volumes/Backup/usr/libexec/almanacd").2,
            AppKind::CommandLine
        );
    }

    fn name_and_alias(path: &str) -> (String, Option<String>) {
        let app = app_for(Some(&ProcessIdentity {
            pid: 500,
            start_time_ms: None,
            name: "ignored".into(),
            executable: Some(path.into()),
        }));
        (app.name, app.alias)
    }

    #[test]
    fn services_of_macos_get_a_plain_name_and_keep_the_technical_one() {
        for (path, name, alias) in [
            (
                "/System/Library/PrivateFrameworks/ApplePushService.framework/apsd",
                "Push notifications",
                Some("apsd"),
            ),
            (
                "/System/Library/CoreServices/ControlCenter.app/Contents/MacOS/ControlCenter",
                "Control Center",
                Some("ControlCenter"),
            ),
            (
                "/System/Library/PrivateFrameworks/GeoServices.framework/XPCServices/com.apple.geod.xpc/Contents/MacOS/com.apple.geod",
                "Maps data",
                Some("com.apple.geod"),
            ),
            (
                "/System/Library/Frameworks/Almanac.framework/XPCServices/com.apple.Almanac.xpc/Contents/MacOS/com.apple.Almanac",
                "Almanac",
                None,
            ),
            ("/usr/libexec/almanacd", "almanacd", None),
        ] {
            let expected = (name.to_owned(), alias.map(str::to_owned));
            assert_eq!(name_and_alias(path), expected, "{path}");
        }
    }

    #[test]
    fn nobody_can_borrow_the_name_of_a_service() {
        for (path, name) in [
            ("/Users/someone/bin/apsd", "apsd"),
            ("/usr/local/libexec/apsd", "apsd"),
            ("/Users/someone/System/Library/apsd", "apsd"),
            ("/System/Volumes/Data/Users/someone/apsd", "apsd"),
            ("/System/Volumes/Backup/usr/libexec/apsd", "apsd"),
            (
                "/Users/someone/com.apple.geod.xpc/Contents/MacOS/geod",
                "geod",
            ),
            (
                "/Applications/ControlCenter.app/Contents/MacOS/ControlCenter",
                "ControlCenter",
            ),
        ] {
            assert_eq!(name_and_alias(path), (name.to_owned(), None), "{path}");
        }
        assert_eq!(
            without_path(9, "kernel_task"),
            expect("name:kernel_task", "kernel_task", AppKind::CommandLine)
        );
        assert_eq!(
            without_path(0, "kernel_task"),
            expect("system:kernel_task", "macOS kernel", AppKind::System)
        );
    }

    #[test]
    fn an_update_keeps_the_app() {
        let quill = expect(
            "exe:/Users/someone/.local/share/quill/versions",
            "quill",
            AppKind::CommandLine,
        );
        for version in ["2.1.341", "2.1.342"] {
            let path = format!("/Users/someone/.local/share/quill/versions/{version}");
            assert_eq!(app(&path), quill);
            assert_eq!(name_and_alias(&path).1, None);
        }
    }

    #[test]
    fn a_simulated_system_is_one_app() {
        let runtime = "Library/Developer/CoreSimulator/Profiles/Runtimes/iOS 26.3.simruntime/Contents/Resources/RuntimeRoot";
        for path in [
            format!("/Library/Developer/CoreSimulator/Volumes/iOS_1/{runtime}/usr/libexec/apsd"),
            format!("/{runtime}/Applications/Maps.app/Maps"),
            format!("/Users/someone/{runtime}/usr/libexec/apsd"),
            format!(
                "/Applications/Xcode.app/Contents/Developer/Platforms/iPhoneOS.platform/{runtime}/usr/libexec/apsd"
            ),
        ] {
            let simulator = expect("app:simulator", "Simulator", AppKind::App);
            assert_eq!(app(&path), simulator, "{path}");
            assert_eq!(name_and_alias(&path).1, None);
        }
    }

    #[test]
    fn an_app_in_a_simulated_device_stays_its_own() {
        for devices in ["CoreSimulator/Devices", "XCTestDevices"] {
            for (device, installation) in [("D1", "I1"), ("D1", "I2"), ("D2", "I3")] {
                let path = format!(
                    "/Users/someone/Library/Developer/{devices}/{device}/data/Containers/Bundle/Application/{installation}/Harbor.app/PlugIns/Widget.appex/Widget"
                );
                assert_eq!(
                    app(&path),
                    expect(
                        "app:simulator/Harbor.app",
                        "Harbor (Simulator)",
                        AppKind::App
                    )
                );
            }
        }
    }

    #[test]
    fn tools_for_the_simulator_are_not_the_simulator() {
        let service = "/Library/Developer/PrivateFrameworks/CoreSimulator.framework/XPCServices/com.apple.CoreSimulator.CoreSimulatorService.xpc/Contents/MacOS/x";
        assert_eq!(app(service).1, "CoreSimulator.CoreSimulatorService");
        let built = "/Users/someone/Library/Developer/Xcode/DerivedData/Harbor-abc/Build/Products/Debug/Harbor.app/Contents/MacOS/Harbor";
        assert_eq!(app(built).1, "Harbor");
    }

    #[test]
    fn tools_are_named_after_their_executable() {
        assert_eq!(
            app("/usr/bin/curl"),
            expect("exe:/usr/bin/curl", "curl", AppKind::CommandLine)
        );
    }

    #[test]
    fn odd_paths_are_handled() {
        for (path, name) in [
            ("/Users/x/.app/bin/tool", "tool"),
            ("/Users/x/tool.app", "tool.app"),
            ("/Users/x/Größe.APP/Contents/MacOS/x", "Größe"),
            ("/Users/x/日本.app/日本", "日本"),
            ("/Users/x/é.ap/p", "p"),
            ("relative.app/x", "relative"),
            ("/", "/"),
            ("//", "//"),
            ("/a/", "a"),
        ] {
            assert_eq!(app(path).1, name, "{path}");
        }
    }

    #[test]
    fn names_without_a_path_stay_by_themselves() {
        assert_eq!(
            without_path(9, "fetchctl"),
            expect("name:fetchctl", "fetchctl", AppKind::CommandLine)
        );
        assert_eq!(without_path(9, "Harbor Helper (").1, "Harbor Helper (…");
        assert_eq!(without_path(9, "Harbor Helper (").0, "name:Harbor Helper (");
        assert_eq!(without_path(9, " ").1, "Process 9");
        assert_eq!(app_for(None).kind, AppKind::Unattributed);
    }
}
