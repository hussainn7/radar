use radar_protocol::{App, AppKind, ProcessIdentity};

/// Groups helpers under the outermost application bundle.
pub fn app_for(process: Option<&ProcessIdentity>) -> App {
    let Some(process) = process else {
        return App {
            id: "unattributed".into(),
            name: "Unattributed".into(),
            kind: AppKind::Unattributed,
        };
    };
    let Some(path) = process.executable.as_deref() else {
        return App {
            id: format!("name:{}", process.name),
            name: process.name.clone(),
            kind: AppKind::CommandLine,
        };
    };
    if let Some(end) = path.find(".app/") {
        let bundle = &path[..end];
        let name = bundle.rsplit('/').next().unwrap_or(bundle);
        let kind = if path.starts_with("/System/") {
            AppKind::System
        } else {
            AppKind::App
        };
        return App {
            id: format!("app:{bundle}.app"),
            name: name.into(),
            kind,
        };
    }
    let system = ["/System/", "/usr/libexec/", "/usr/sbin/", "/sbin/"]
        .iter()
        .any(|prefix| path.starts_with(prefix));
    App {
        id: format!("exe:{path}"),
        name: path.rsplit('/').next().unwrap_or(path).into(),
        kind: if system {
            AppKind::System
        } else {
            AppKind::CommandLine
        },
    }
}
