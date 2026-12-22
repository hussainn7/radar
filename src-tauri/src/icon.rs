use objc2::rc::autoreleasepool;
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSWorkspace};
use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSSize, NSString};
use std::path::{Path, PathBuf};

/// Pixels. Shown at up to 40 points on a Retina display.
const SIZE: f64 = 96.0;

/// The application bundle an app id stands for. Tools and system services have
/// no icon of their own.
pub fn bundle_of(app_id: &str) -> Option<PathBuf> {
    let path = Path::new(app_id.strip_prefix("app:")?);
    (path.is_absolute() && path.extension()? == "app" && path.is_dir()).then(|| path.to_owned())
}

/// Must run on the main thread.
pub fn png_of(bundle: &Path) -> Option<Vec<u8>> {
    autoreleasepool(|_| {
        let path = NSString::from_str(bundle.to_str()?);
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
            assert_eq!(bundle_of(id), None, "{id}");
        }
    }

    #[test]
    fn a_system_app_has_a_png_icon() {
        let bundle = bundle_of("app:/System/Applications/Calculator.app").expect("bundle exists");
        let png = png_of(&bundle).expect("icon");
        assert!(png.starts_with(b"\x89PNG"));
        assert!(png.len() < 100_000, "{} bytes", png.len());
    }
}
