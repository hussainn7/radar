use radar_protocol::{GeoLookup, GeoStatus, Place};
use std::net::IpAddr;
use std::path::Path;

use super::format::{About, File};
use super::{GeoError, place};
use crate::address::routed;

/// Larger than any file the build tool writes.
const MAX_FILE: u64 = 64 * 1024 * 1024;

/// The database shipped with Radar: countries and first-level regions.
pub struct Bundled {
    file: File,
    /// Same order as `file.places`.
    places: Vec<Option<Place>>,
}

impl Bundled {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, GeoError> {
        let path = path.as_ref();
        if std::fs::metadata(path)?.len() > MAX_FILE {
            return Err(GeoError::damaged("it is too large"));
        }
        Self::from_bytes(std::fs::read(path)?)
    }

    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, GeoError> {
        let mut file = File::parse(bytes)?;
        let places = std::mem::take(&mut file.places)
            .iter()
            .map(|p| {
                place(
                    &p.country,
                    None,
                    Some(&p.region),
                    None,
                    Some((p.lat, p.lon)),
                )
            })
            .collect();
        Ok(Self { file, places })
    }

    pub fn about(&self) -> &About {
        &self.file.about
    }
}

impl GeoLookup for Bundled {
    fn lookup(&self, ip: IpAddr) -> Option<Place> {
        self.places.get(self.file.find(routed(ip))?)?.clone()
    }

    fn status(&self) -> GeoStatus {
        let about = self.about();
        GeoStatus::Ready {
            name: about.name.clone(),
            built: Some(about.built.clone()),
            attribution: Some(about.attribution.clone()),
            imported: false,
        }
    }
}
