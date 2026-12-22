use objc2::rc::autoreleasepool;
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSWorkspace};
use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSSize, NSString, ns_string};
use std::path::{Path, PathBuf};

/// Pixels. Shown at up to 40 points on a Retina display.
const SIZE: f64 = 96.0;

/// Where the icon of an app comes from. Tools and system services have none.
#[derive(Debug, PartialEq, Eq)]
pub enum Source {
    Bundle(PathBuf),
    /// Stands for what runs in it, too. macOS knows where it is installed.
    Simulator,
}

pub fn source_of(app_id: &str) -> Option<Source> {
    let path = app_id.strip_prefix("app:")?;
    if path == "simulator" || path.starts_with("simulator/") {
        return Some(Source::Simulator);
    }
    let path = Path::new(path);
    (path.is_absolute() && path.extension()? == "app" && path.is_dir())
        .then(|| Source::Bundle(path.to_owned()))
}

/// Must run on the main thread.
pub fn png_of(source: &Source) -> Option<Vec<u8>> {
    autoreleasepool(|_| {
        let path = match source {
            Source::Bundle(bundle) => NSString::from_str(bundle.to_str()?),
            Source::Simulator => NSWorkspace::sharedWorkspace()
                .URLForApplicationWithBundleIdentifier(ns_string!("com.apple.iphonesimulator"))?
                .path()?,
        };
        let image = NSWorkspace::sharedWorkspace().iconForFile(&path);
        let mut area = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(SIZE, SIZE));
        // SAFETY: `area` outlives the call, and no context or hints are given.
        let picture = unsafe { image.CGImageForProposedRect_context_hints(&mut area, None, None) }?;
        let bitmap = NSBitmapImageRep::initWithCGImage(objc2::AllocAnyThread::alloc(), &picture);
        // SAFETY: an empty dictionary is valid for every file type.
        let png = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }?;
        Some(png.to_vec())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_absolute_bundles_have_icons() {
        for id in [
            "exe:/bin/ls",
            "app:relative/Some.app",
            "app:/etc/passwd",
            "app:/nowhere/Missing.app",
            "unattributed",
        ] {
            assert_eq!(source_of(id), None, "{id}");
        }
    }

    #[test]
    fn a_system_app_has_a_png_icon() {
        let source = source_of("app:/System/Applications/Calculator.app").expect("bundle exists");
        let png = png_of(&source).expect("icon");
        assert!(png.starts_with(b"\x89PNG"));
        assert!(png.len() < 100_000, "{} bytes", png.len());
    }

    #[test]
    fn what_runs_in_the_simulator_shares_its_icon() {
        for id in ["app:simulator", "app:simulator/Harbor.app"] {
            assert_eq!(source_of(id), Some(Source::Simulator), "{id}");
        }
        // Only there with Xcode.
        if let Some(png) = png_of(&Source::Simulator) {
            assert!(png.starts_with(b"\x89PNG"));
        }
    }
}
