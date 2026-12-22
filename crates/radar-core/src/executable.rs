//! Names executables whose file name says nothing, such as `2.1.341` or `main`,
//! after a folder above them.

/// File names that do not tell programs apart. They say no more as a folder.
const GENERIC: &[&str] = &[
    "a.out",
    "app",
    "bin",
    "cli",
    "current",
    "default",
    "exec",
    "executable",
    "latest",
    "launcher",
    "main",
    "program",
    "run",
    "server",
    "stable",
    "start",
];

/// Folders that say where something lies or how it was built, not what it is.
const STRUCTURE: &[&str] = &[
    "aarch64",
    "apple",
    "application support",
    "arm64",
    "build",
    "cache",
    "caches",
    "cellar",
    "cmd",
    "code",
    "config",
    "contents",
    "darwin",
    "debug",
    "desktop",
    "developer",
    "dist",
    "documents",
    "downloads",
    "exe",
    "extensions",
    "frameworks",
    "helpers",
    "homebrew",
    "lib",
    "libexec",
    "library",
    "local",
    "macos",
    "macosx",
    "node_modules",
    "opt",
    "out",
    "packages",
    "private",
    "projects",
    "release",
    "releases",
    "repos",
    "resources",
    "root",
    "sbin",
    "share",
    "src",
    "target",
    "tools",
    "universal",
    "usr",
    "var",
    "vendor",
    "version",
    "versions",
    "x64",
    "x86_64",
];

/// Folders for temporary files, whose names are mostly random.
const TEMPORARY: &[&str] = &[
    "/private/tmp/",
    "/private/var/folders/",
    "/private/var/tmp/",
    "/tmp/",
    "/var/folders/",
    "/var/tmp/",
];

/// The path without versions, so that an update does not look like another
/// program, and the nearest folder name that says something. `None` if the file
/// name is good enough, or if no folder has a better one.
pub fn named_after_folder(path: &str) -> Option<(String, &str)> {
    let (folders, file) = path.rsplit_once('/')?;
    let versioned = is_version(file);
    if !versioned && !is_one_of(GENERIC, file) {
        return None;
    }
    if TEMPORARY.iter().any(|folder| path.starts_with(folder)) {
        return None;
    }

    // The name of a person or a disk is not that of a program.
    let mut parts = folders.split('/').filter(|part| !part.is_empty());
    let mut stable = String::new();
    if path.starts_with("/Users/") || path.starts_with("/Volumes/") {
        for part in parts.by_ref().take(2) {
            stable.push('/');
            stable.push_str(part);
        }
    }

    let mut name = None;
    for part in parts {
        let part = without_version(part);
        if part.is_empty() {
            continue;
        }
        stable.push('/');
        stable.push_str(part);
        let shown = part.trim_start_matches('.');
        if says_something(shown) {
            name = Some(shown);
        }
    }
    if !versioned {
        stable.push('/');
        stable.push_str(file);
    }
    Some((stable, name?))
}

fn says_something(folder: &str) -> bool {
    let structural = folder
        .split('-')
        .all(|word| is_one_of(STRUCTURE, word) || is_one_of(GENERIC, word));
    folder.chars().count() > 1 && !structural && !is_version(folder) && !is_random(folder)
}

fn is_one_of(list: &[&str], name: &str) -> bool {
    list.iter().any(|entry| entry.eq_ignore_ascii_case(name))
}

/// "2.1.341", "v20.11.0", "1.4.0-beta.2", "341". Something after the number
/// makes a version only if the number has a dot, so "7-zip" is none.
fn is_version(name: &str) -> bool {
    let number = name.strip_prefix(['v', 'V']).unwrap_or(name);
    let (number, suffix) = match number.find(['-', '+']) {
        Some(at) => number.split_at(at),
        None => (number, ""),
    };
    number
        .split('.')
        .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
        && (suffix.is_empty() || number.contains('.'))
}

/// "quill" for "quill-1.2.3" and "quill@2", nothing for "1.2.3". A number
/// without a dot can be a year or part of the name, so it stays.
fn without_version(folder: &str) -> &str {
    let dotted = |text: &str| text.contains('.') && is_version(text);
    if dotted(folder) {
        return "";
    }
    folder
        .match_indices(['-', '_', '@'])
        .find(|&(at, separator)| {
            let rest = &folder[at + separator.len()..];
            at > 0 && (dotted(rest) || (separator == "@" && is_version(rest)))
        })
        .map_or(folder, |(at, _)| &folder[..at])
}

/// Hashes, UUIDs and the short folders that caches are split into.
fn is_random(name: &str) -> bool {
    let hexadecimal = name
        .bytes()
        .all(|byte| byte.is_ascii_hexdigit() || byte == b'-');
    let digits = name.bytes().any(|byte| byte.is_ascii_digit());
    hexadecimal && (name.len() <= 2 || (name.len() >= 8 && digits))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(path: &str, id: &str, name: &str) {
        assert_eq!(
            named_after_folder(path),
            Some((id.to_owned(), name)),
            "{path}"
        );
    }

    #[test]
    fn a_version_is_named_after_its_program() {
        for version in ["2.1.341", "2.1.342", "v3", "341", "3.0.0-beta.1+a7"] {
            check(
                &format!("/Users/someone/.local/share/quill/versions/{version}"),
                "/Users/someone/.local/share/quill/versions",
                "quill",
            );
        }
    }

    #[test]
    fn a_generic_name_gives_way_to_the_folder() {
        for (path, id, name) in [
            (
                "/opt/homebrew/Cellar/quill/1.2.3/bin/main",
                "/opt/homebrew/Cellar/quill/bin/main",
                "quill",
            ),
            (
                "/Users/someone/.editor/extensions/acme.quill-1.2.3-darwin-arm64/bin/launcher",
                "/Users/someone/.editor/extensions/acme.quill/bin/launcher",
                "acme.quill",
            ),
            (
                "/Users/someone/Projects/harbor/target/aarch64-apple-darwin/debug/main",
                "/Users/someone/Projects/harbor/target/aarch64-apple-darwin/debug/main",
                "harbor",
            ),
            (
                "/Users/someone/Library/Application Support/Harbor/Current",
                "/Users/someone/Library/Application Support/Harbor/Current",
                "Harbor",
            ),
            (
                "/Users/someone/.harbor/0f3c9a7e-5b1d-4c2a-9e8f-7a6b5c4d3e2f/server",
                "/Users/someone/.harbor/0f3c9a7e-5b1d-4c2a-9e8f-7a6b5c4d3e2f/server",
                "harbor",
            ),
            (
                "/Volumes/Backup/harbor@2/run",
                "/Volumes/Backup/harbor/run",
                "harbor",
            ),
        ] {
            check(path, id, name);
        }
    }

    #[test]
    fn names_that_say_something_stay() {
        for path in [
            "/opt/homebrew/Cellar/node/22.1.0/bin/node",
            "/usr/local/bin/python3.12",
            "/Library/Java/JavaVirtualMachines/jdk-21.0.2/Contents/Home/bin/java",
            "/opt/homebrew/bin/7z",
            "/Users/someone/tools/7-zip",
            "/Users/someone/tools/version",
            "main",
            "",
        ] {
            assert_eq!(named_after_folder(path), None, "{path}");
        }
    }

    /// A person, a disk or a random folder would be a wrong name.
    #[test]
    fn without_a_good_folder_the_file_name_stays() {
        for path in [
            "/Users/someone/main",
            "/Users/someone/bin/main",
            "/Users/someone/.local/bin/2.1.341",
            "/Volumes/Backup/main",
            "/usr/local/bin/main",
            "/private/var/folders/x1/abc/T/quill-build/exe/main",
            "/tmp/quill/main",
            "/main",
        ] {
            assert_eq!(named_after_folder(path), None, "{path}");
        }
    }

    #[test]
    fn a_year_is_not_a_version_of_the_folder() {
        check(
            "/Users/someone/2024/harbor/main",
            "/Users/someone/2024/harbor/main",
            "harbor",
        );
    }

    #[test]
    fn odd_folders_are_handled() {
        for path in [
            "//main",
            "/Users/main",
            "/Users//main",
            "/-/main",
            "/@/main",
            "/./../main",
            "/é/main",
        ] {
            assert_eq!(named_after_folder(path), None, "{path}");
        }
        check("/日本-1.2/main", "/日本/main", "日本");
    }
}
