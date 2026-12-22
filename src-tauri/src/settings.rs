use radar_protocol::{Origin, Settings};
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

/// The settings file. A missing or damaged file means defaults.
pub struct SettingsFile {
    path: PathBuf,
}

impl SettingsFile {
    pub fn new(directory: &Path) -> Self {
        Self {
            path: directory.join("settings.json"),
        }
    }

    pub fn load(&self) -> Settings {
        fs::read(&self.path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .map(sanitize)
            .unwrap_or_default()
    }

    pub fn save(&self, settings: &Settings) -> io::Result<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let temporary = self.path.with_extension("tmp");
        // The settings may name the place the user is at.
        let mut file = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&temporary)?;
        file.write_all(&serde_json::to_vec_pretty(settings)?)?;
        fs::rename(temporary, &self.path)
    }
}

/// Clamps values that arrive from the interface or from disk.
pub fn sanitize(mut settings: Settings) -> Settings {
    settings.retention_days = settings.retention_days.clamp(1, 30);
    if let Origin::Chosen { label, lat, lon } = &mut settings.origin {
        if !lat.is_finite() || !lon.is_finite() || lat.abs() > 90.0 || lon.abs() > 180.0 {
            settings.origin = Origin::Neutral;
        } else if label.chars().count() > 60 {
            *label = label.chars().take(60).collect();
        }
    }
    settings
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn impossible_origins_fall_back_to_neutral() {
        for (lat, lon) in [(91.0, 0.0), (0.0, 181.0), (f64::NAN, 0.0)] {
            let settings = sanitize(Settings {
                origin: Origin::Chosen {
                    label: "x".into(),
                    lat,
                    lon,
                },
                ..Settings::default()
            });
            assert_eq!(settings.origin, Origin::Neutral);
        }
    }

    #[test]
    fn saved_settings_are_private_and_come_back() {
        let directory = std::env::temp_dir().join(format!("radar-settings-{}", std::process::id()));
        let file = SettingsFile::new(&directory);
        let settings = Settings {
            origin: Origin::Chosen {
                label: "Home".into(),
                lat: 1.0,
                lon: 2.0,
            },
            ..Settings::default()
        };
        file.save(&settings).unwrap();
        let mode = fs::metadata(&file.path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert_eq!(file.load().origin, settings.origin);
        fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn retention_is_clamped() {
        for (given, kept) in [(0, 1), (7, 7), (400, 30)] {
            let settings = sanitize(Settings {
                retention_days: given,
                ..Settings::default()
            });
            assert_eq!(settings.retention_days, kept);
        }
    }
}
